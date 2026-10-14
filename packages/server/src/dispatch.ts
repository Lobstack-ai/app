import {
  type Effort,
  ProtocolError,
  type DispatchRefusal,
  type DispatchedRun,
  type Id,
  type Message,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { MAX_TRIGGER_DEPTH, type Orchestrator } from './orchestrator.js';
import { log } from './logger.js';
import { redact } from './vault.js';

/**
 * Who answers, and when the answering has to stop.
 *
 * This is the piece the product is named for and did not have. Before it,
 * nothing turned a message into a run except `message.send` and the scheduler:
 * a bot could write a hundred messages and invoke nobody. The orchestrator
 * still does not listen to its own bus, and that is on purpose — see
 * "NOTHING SUBSCRIBES TO message.created" below.
 *
 * Two entry points, and the difference between them is the whole design:
 *
 *   `fromHuman`  a person's message dispatches on @mentions, several at once.
 *                A person addressing two bots is exactly the thing a channel is
 *                for, and a person is the one participant whose intent to spend
 *                money we can take at face value.
 *
 *   `fromBot`    a bot addresses a colleague only through the `ask_teammate`
 *                tool. Prose does not dispatch, whatever names are in it.
 *
 * NOTHING SUBSCRIBES TO message.created, AND THAT IS THE POINT
 *
 * The obvious build is a bus subscriber that scans every new message for
 * mentions. It is also the one that cannot be made safe: a bot writing "as Ana
 * said earlier, we should ask Ben" would invoke two bots, each of whose replies
 * would mention somebody, and the bill arrives before anyone can read the
 * thread. Accidental invocation out of prose is the easiest way to burn money
 * here and the hardest thing to debug afterwards, because the trigger is a
 * sentence rather than a call.
 *
 * So dispatch is never inferred from a message body except when a PERSON wrote
 * it. A bot reaches a colleague by calling a tool, which is a decision it made
 * on purpose, appears in the step trace, and goes through approval policy like
 * any other write.
 *
 * FAILING SOFT
 *
 * Nothing in here throws at a bot. A dispatch that cannot start comes back as a
 * refusal the caller can report and, for every refusal a person should know
 * about, a `system` message in the thread. The one exception is `fromHuman`
 * when NOTHING could be started: a person pressing send and getting silence has
 * to see the reason, so the first error is re-thrown for the RPC to render.
 */

/** The narrow view of this class that the orchestrator needs. Breaks the cycle. */
export interface TeammateDispatcher {
  fromBot(input: {
    message: Message;
    fromBotId: Id;
    toBotId: Id;
    unattended: boolean;
    /** The handoff depth of the run making the call. Inherited, never reset. */
    handoffDepth: number;
    /** The person whose task this is. Inherited, like the depth. */
    startedBy?: string | null;
    /** The asking run's client: the colleague's answer is billed to it (#83). */
    client?: string | null;
    /** Consume one of that run's fan-out slots. */
    takeRunSlot: () => boolean;
  }): Promise<DispatchOutcome>;

  /**
   * May this run hand work to another bot?
   *
   * Synchronous and separate from `fromBot`, because a handoff is not a message
   * in a conversation: the orchestrator builds its own private thread and posts
   * its own message. What it needs from here is only the policy -- the depth, the
   * rate and the fan-out -- measured against the conversation it is LEAVING
   * rather than the empty thread it is about to create.
   */
  admitHandoff(input: {
    fromThreadId: Id;
    fromMessageId: Id;
    fromBotId: Id;
    toBotId: Id;
    messageDepth: number;
    takeRunSlot: () => boolean;
  }): DispatchAdmission;
}

export type DispatchAdmission =
  | { ok: true }
  | { ok: false; reason: DispatchRefusal; detail: string };

export interface DispatchOutcome {
  botId: Id;
  /** The run that started, or null when the dispatch was refused. */
  runId: Id | null;
  /** The bot message the run will stream into. Null when refused. */
  messageId: Id | null;
  reason: DispatchRefusal | null;
  /** One sentence, already suitable for a person to read. */
  detail: string | null;
}

/**
 * How many bot-to-bot turns one thread may take in a rolling window.
 *
 * Depth alone is not enough, and this is the failure it does not cover: two
 * bots at depth 1, each answering a person's message, can address each other
 * back and forth forever without any single chain ever getting deep. Every
 * individual exchange is legal; the thread is still a runaway.
 *
 * So the thread also has a rate. Six bot-started turns a minute is more than a
 * real conversation produces -- a bot turn is seconds of model time, not
 * milliseconds -- and it stops a ping-pong within a few seconds of it starting,
 * long before a monthly budget would notice.
 *
 * In memory, and deliberately: a restart is also a minute of silence, so losing
 * the window loses nothing. Depth is the half that MUST survive a restart, and
 * that half is in the database.
 */
const DEFAULT_MAX_BOT_TURNS = 6;
const DEFAULT_WINDOW_MS = 60_000;

/** Threads tracked before `sweep` bothers to look for expired ones. */
const SWEEP_ABOVE = 64;

export interface DispatcherOptions {
  maxBotTurnsPerWindow?: number;
  windowMs?: number;
}

export class Dispatcher implements TeammateDispatcher {
  /** threadId -> timestamps of bot-started turns, pruned on read. */
  private botTurns = new Map<Id, number[]>();
  private readonly maxBotTurns: number;
  private readonly windowMs: number;

  constructor(
    private store: Store,
    private bus: EventBus,
    private orchestrator: Orchestrator,
    opts: DispatcherOptions = {},
  ) {
    this.maxBotTurns = opts.maxBotTurnsPerWindow ?? DEFAULT_MAX_BOT_TURNS;
    this.windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
  }

  /* ================================================================ */
  /* A person speaks                                                   */
  /* ================================================================ */

  /**
   * Start a run for each bot a person's message addresses.
   *
   * `botIds` is already resolved and de-duplicated by `resolveMentions`, or is
   * the single fallback bot for a thread nobody was named in.
   *
   * Throws only when nothing at all could be started, so that a person who
   * presses send and gets silence is told why -- a budget cap, an archived bot.
   * With two bots addressed and one refusing, the other still answers and the
   * refusal is a notice rather than an error, because the message did work.
   */
  async fromHuman(
    message: Message,
    botIds: Id[],
    opts: { startedBy?: string | null; effort?: Effort; promptForModel?: string } = {},
  ): Promise<DispatchedRun[]> {
    // A person speaking is consent for the conversation to continue, so the
    // thread's bot-turn window starts again. Without this, one busy exchange
    // would leave the channel rate-limited against the very person who was
    // watching it and asked for more.
    this.botTurns.delete(message.threadId);

    const started: DispatchedRun[] = [];
    const failed: Array<{ botId: Id; detail: string }> = [];
    let firstError: unknown = null;

    for (const botId of botIds) {
      try {
        const { runId, messageId } = await this.orchestrator.startRun({
          threadId: message.threadId,
          botId,
          prompt: message.bodyMd,
          /* The router's addition ("make it with post_slides"), when it chose create. */
          ...(opts.promptForModel ? { promptForModel: opts.promptForModel } : {}),
          trigger: { messageId: message.id, depth: message.triggerDepth },
          startedBy: opts.startedBy ?? null,
          ...(opts.effort ? { effort: opts.effort } : {}),
        });
        started.push({ botId, runId, messageId });
      } catch (err) {
        firstError ??= err;
        failed.push({ botId, detail: errorText(err) });
        log().warn('dispatch', 'a mentioned bot could not be started', {
          botId,
          err,
        });
      }
    }

    // Nothing started, so the caller gets the reason and renders it. No message
    // is posted here: the RPC rejects, the client shows the error, and a system
    // message as well would be the same sentence twice.
    if (started.length === 0 && firstError) throw firstError;

    // Something did start, so the failures are NOT reported by the RPC — and
    // used to be a toast and nothing else, which is gone on the next reload.
    // `@Ana @Ben` where Ben is out of budget left a thread in which Ben had
    // apparently never been asked. Every refusal has to leave a mark; this is
    // the same reasoning `refuse` is built on.
    for (const f of failed) {
      this.refuse(message, f.botId, 'unavailable', f.detail);
    }

    return started;
  }

  /* ================================================================ */
  /* A bot addresses a colleague                                       */
  /* ================================================================ */

  /**
   * Start a run for the bot that `message` addresses, or refuse and say so.
   *
   * `message` has already been posted into the thread by `ask_teammate`, so it
   * is visible whatever happens next -- including when the answer is no. That
   * ordering is deliberate: a refusal with nothing on screen to refuse is
   * indistinguishable from a bot that ignored the question.
   */
  async fromBot(input: {
    message: Message;
    fromBotId: Id;
    toBotId: Id;
    unattended: boolean;
    handoffDepth: number;
    /** The person whose task this is; the colleague's run is still theirs to approve. */
    startedBy?: string | null;
    /** The asking run's client. Absent: the colleague's own (only for callers that have no run). */
    client?: string | null;
    takeRunSlot: () => boolean;
  }): Promise<DispatchOutcome> {
    const { message, fromBotId, toBotId } = input;

    // 1. Self-dispatch. Prevents: a bot answering its own message, forever,
    //    which is a loop with one participant and no second opinion in it.
    if (toBotId === fromBotId) {
      return this.refuse(message, toBotId, 'self', 'An agent cannot address itself.');
    }

    // 2. Nobody is watching. The orchestrator does not even offer the tool in an
    //    unattended run, so reaching this means something else called it; kept
    //    because this is the check that does not depend on how the tool list was
    //    built, and it is the one that closes the `auto` approval-policy hole
    //    (a bot on `auto` is never asked before a write, so approval policy
    //    could never have gated this).
    if (input.unattended) {
      return this.refuse(
        message,
        toBotId,
        'unattended',
        'Nobody is watching this conversation, so there is no one to read a ' +
          'discussion between agents. Do the work or report what is blocking you.',
      );
    }

    // 3. Depth. Prevents: A -> B -> A -> B, every hop legal, running until a
    //    monthly budget stops it -- which is money already spent. Counted on the
    //    message rather than in memory so a daemon restart mid-exchange does not
    //    hand it a fresh allowance.
    if (message.triggerDepth >= MAX_TRIGGER_DEPTH) {
      return this.refuse(
        message,
        toBotId,
        'depth',
        `This exchange has already been through ${message.triggerDepth} agent replies ` +
          `without anyone joining in. Say something to carry it on.`,
      );
    }

    // 4. Fan-out. Prevents what depth does not: one turn setting off three
    //    colleagues, each of which sets off three, which is a tree rather than a
    //    conversation. See MAX_DISPATCHES_PER_RUN.
    if (!input.takeRunSlot()) {
      return this.refuse(
        message,
        toBotId,
        'fanout',
        'You have already brought as many agents into this turn as the workspace ' +
          'allows. Finish what you have rather than asking another one.',
      );
    }

    // 5. Rate. Prevents the failure depth does not: two bots at low depth
    //    volleying at each other indefinitely, each chain short, the thread
    //    still runaway. See DEFAULT_MAX_BOT_TURNS.
    //
    //    The turn is taken BEFORE the run is attempted, so an attempt that then
    //    fails still spends one. Deliberately conservative: a bot retrying a
    //    colleague that keeps refusing is itself a loop, and the alternative
    //    leaves that loop unbounded.
    if (!this.takeTurn(message.threadId)) {
      return this.refuse(
        message,
        toBotId,
        'cooldown',
        `The agents in this conversation have taken ${this.maxBotTurns} turns between ` +
          `themselves in the last minute, so this one was stopped. Say something to ` +
          `carry it on.`,
      );
    }

    // 6. Everything else the orchestrator enforces -- the per-bot monthly
    //    budget, an archived bot, a run this bot already has in flight in this
    //    thread -- is checked inside `startRun` and arrives here as a throw.
    //    It is caught rather than propagated because the caller is a tool
    //    handler inside another bot's run, and that run must not die because a
    //    colleague was out of budget.
    try {
      const { runId, messageId } = await this.orchestrator.startRun({
        threadId: message.threadId,
        botId: toBotId,
        prompt: message.bodyMd,
        promptForModel:
          `**${this.nameOf(fromBotId)} asked you this, in front of everyone in this ` +
          `conversation:**\n\n${message.bodyMd}\n\n` +
          `Answer here. Everyone can see your reply.`,
        unattended: input.unattended,
        // A colleague asked, in the open. A person can see it and did not ask
        // for it — which is a third thing, distinct from both a person's own
        // message and a handoff into a thread nobody has open.
        initiator: 'dispatch',
        trigger: { messageId: message.id, depth: message.triggerDepth },
        // Inherited, never reset. Passing nothing here let `startRun` default it
        // to 0, so alternating `ask_teammate` and `handoff_to_bot` handed the
        // next bot a fresh MAX_HANDOFF_DEPTH allowance every other hop and the
        // handoff cap could never be reached.
        handoffDepth: input.handoffDepth,
        startedBy: input.startedBy ?? null,
        ...(input.client !== undefined ? { client: input.client } : {}),
      });
      return { botId: toBotId, runId, messageId, reason: null, detail: null };
    } catch (err) {
      return this.refuse(message, toBotId, 'unavailable', errorText(err));
    }
  }

  /* ================================================================ */
  /* A bot hands work away                                             */
  /* ================================================================ */

  /**
   * The same three limits `fromBot` applies, for `handoff_to_bot`.
   *
   * Only the depth cap is shared with `MAX_HANDOFF_DEPTH`, which the orchestrator
   * still checks on its own: that one counts hops of a task being carried from
   * bot to bot, and it is not what stops a WIDTH problem or a fast one.
   *
   * Note what is NOT here. There is no self check, because `handoff_to_bot`
   * already refuses a self target in the tool handler and a bot handing work to
   * itself in a new thread is not a loop with one participant, it is a no-op.
   * And there is no unattended check: delegating work at 3am is the documented,
   * intended behaviour of this tool, unlike discussing something in front of a
   * person who is not there.
   */
  admitHandoff(input: {
    fromThreadId: Id;
    fromMessageId: Id;
    fromBotId: Id;
    toBotId: Id;
    messageDepth: number;
    takeRunSlot: () => boolean;
  }): DispatchAdmission {
    const refuse = (reason: DispatchRefusal, detail: string): DispatchAdmission => {
      const message = this.store.messages.get(input.fromMessageId);
      // The originating run's own message, so the notice lands in the
      // conversation the person is watching rather than in the private thread
      // this handoff would have created. Missing it is not a reason to admit
      // the handoff -- it is only a reason not to be able to say so in the
      // thread.
      if (message) this.refuse(message, input.toBotId, reason, detail);
      else {
        log().warn('dispatch', 'refused a handoff with nowhere to say so', {
          reason,
          botId: input.toBotId,
        });
      }
      return { ok: false, reason, detail };
    };

    if (input.messageDepth >= MAX_TRIGGER_DEPTH) {
      return refuse(
        'depth',
        `This work has already passed through ${input.messageDepth} agents without ` +
          `anyone looking at it. Finish it yourself, or say what is blocking you.`,
      );
    }

    if (!input.takeRunSlot()) {
      return refuse(
        'fanout',
        'You have already set as many other agents going in this turn as the ' +
          'workspace allows. Finish what you have rather than handing over more.',
      );
    }

    // Against the ORIGINATING thread. A handoff creates a new thread, so
    // charging the window there would mean every hop arrives at an empty window
    // and the rate limit never applies to the one path that fans out fastest.
    if (!this.takeTurn(input.fromThreadId)) {
      return refuse(
        'cooldown',
        `This conversation has already set ${this.maxBotTurns} agents going in the ` +
          `last minute. Wait, or finish this yourself.`,
      );
    }

    return { ok: true };
  }

  /* ================================================================ */
  /* Helpers                                                           */
  /* ================================================================ */

  /**
   * Post the refusal where a person will see it, and tell the client.
   *
   * A cap that engages silently looks exactly like a broken bot: the question
   * is in the thread, nobody answered, and there is nothing anywhere saying
   * why. The system message is the fix, and it is a real message rather than a
   * toast so it survives a reload and sits at the point in the conversation
   * where the stop happened.
   *
   * THE BODY NO LONGER CARRIES THE HEADING, AND THE ROW NO LONGER CARRIES ONLY
   * ENGLISH
   *
   * This used to write `**<name> was not called in**\n\n<detail>` and leave it
   * at that, which was wrong twice over. The thread renders a system message
   * as plain text, so the person saw the asterisks and lost the paragraph
   * break — the one surface built so that a brake is not silent was showing
   * its own markup as noise. And the reason was English in a body: the
   * `DispatchRefusal` union reached the client on an event nothing listened to
   * and was then gone, so nobody could count how often a cap fires or tell
   * this line from any other system line.
   *
   * Now the body is the sentence alone and the row carries `refusal`, so the
   * heading is the client's to draw from the bot it names.
   */
  private refuse(
    message: Message,
    botId: Id,
    reason: DispatchRefusal,
    detail: string,
  ): DispatchOutcome {
    const notice = this.store.messages.create({
      threadId: message.threadId,
      authorKind: 'system',
      authorId: 'system',
      bodyMd: redact(detail),
      refusal: { reason, botId },
      parentId: message.id,
      // Same depth as the message it refuses, never higher: a notice is a dead
      // end and must not read as another hop that something could chain off.
      triggerDepth: message.triggerDepth,
    });
    this.bus.emit('message.created', { message: notice });
    this.bus.emit('dispatch.refused', {
      threadId: message.threadId,
      botId,
      triggerMessageId: message.id,
      noticeMessageId: notice.id,
      reason,
      detail,
    });
    log().warn('dispatch', 'refused to invoke a bot', {
      botId,
      reason,
      depth: message.triggerDepth,
    });
    return { botId, runId: null, messageId: null, reason, detail };
  }

  /** Record a bot-started turn on a thread, or report that the window is full. */
  private takeTurn(threadId: Id): boolean {
    const now = Date.now();
    const recent = (this.botTurns.get(threadId) ?? []).filter(
      (at) => now - at < this.windowMs,
    );
    if (recent.length >= this.maxBotTurns) {
      this.botTurns.set(threadId, recent);
      return false;
    }
    recent.push(now);
    this.botTurns.set(threadId, recent);
    this.sweep(now);
    return true;
  }

  /**
   * Drop threads whose window has emptied.
   *
   * The map is keyed by thread and nothing here ever deleted a key, while the
   * two things that spend the window -- handoffs and scheduled routines -- create
   * threads continuously. Left alone it grew for the life of the daemon holding
   * timestamps from last Tuesday.
   *
   * Only above a threshold, so the common case is one Map write rather than a
   * walk: a workspace with a handful of live threads never pays for this.
   */
  private sweep(now: number): void {
    if (this.botTurns.size <= SWEEP_ABOVE) return;
    for (const [threadId, times] of [...this.botTurns]) {
      if (times.every((at) => now - at >= this.windowMs)) this.botTurns.delete(threadId);
    }
  }

  private nameOf(botId: Id): string {
    return this.store.bots.get(botId)?.name ?? 'That agent';
  }
}

/* ------------------------------------------------------------------ */
/* Mentions                                                            */
/* ------------------------------------------------------------------ */

/**
 * Every bot a message addresses, in the order it addresses them.
 *
 * WHAT CHANGED, AND WHY THE SERVER IS NOW THE AUTHORITY
 *
 * This used to be `resolveMention`: one id, from `/^@([\w-]+)/`. Start-anchored,
 * so `@Ana @Ben what do you two think` reached Ana and never Ben — one message
 * could not address two bots, which is most of what a channel is for.
 *
 * It also disagreed with the client. `Composer.tsx` matches case-insensitively
 * and allows spaces inside a name, so a workspace with a bot called "Data Ops"
 * had a composer that routed to it and a server that did not — and the server's
 * answer was the one that ran. Both behaviours are now here, because the client
 * cannot be the authority on who a message is allowed to reach: it is the side
 * that does not know the channel's membership and cannot be trusted to enforce
 * it. The composer may still send an explicit `botId`; it is treated as one more
 * addressee and de-duplicated against these, so an older client that resolves
 * the leading mention itself still gets every other mention honoured.
 *
 * Multi-word names are resolved longest-first against the CHANNEL'S MEMBERS, so
 * `@Data Ops please look` prefers "Data Ops" over a bot called "Data" and falls
 * back to "Data" when there is no longer match. Anything that resolves to
 * nobody is left alone: it was prose with an `@` in it.
 *
 * An empty member list still means nobody. See the note this replaces: a channel
 * with no members is not a channel everyone is in.
 */
export function resolveMentions(store: Store, body: string, memberBotIds: Id[]): Id[] {
  const members = memberBotIds
    .map((id) => store.bots.get(id))
    .filter((b): b is NonNullable<typeof b> => Boolean(b) && !b!.archived);
  if (members.length === 0) return [];

  const byName = new Map(members.map((b) => [b.name.trim().toLowerCase(), b.id]));
  const longestName = Math.max(...members.map((b) => b.name.trim().split(/\s+/).length));

  /*
   * `@` is outside the character class, so one mention can never swallow the
   * next: `@Ana @Ben` matches twice however many words a name may hold.
   *
   * The leading group is a boundary, and it is load-bearing rather than tidy.
   * Matching a bare `@` anywhere meant an email address dispatched a bot:
   * `someone@gmail.com` invoked one called "gmail", and the same was true of an
   * npm scope, a Python decorator or a Twitter handle quoted in a message. A
   * person pasting an address should not be billed for a run.
   *
   * Start-of-string, whitespace, or an opening bracket -- which covers "(@Ana)"
   * and "[@Ana]". Deliberately NOT a backtick or a slash: `@types/node` inside
   * code is a package name, and a message about one is not an instruction.
   */
  const mention = /(?:^|[\s(\[{])@([A-Za-z0-9_-]+(?:[ \t]+[A-Za-z0-9_-]+)*)/g;

  const found: Id[] = [];
  for (const match of body.matchAll(mention)) {
    const words = (match[1] ?? '').split(/[ \t]+/).filter(Boolean);
    for (let take = Math.min(words.length, longestName); take >= 1; take -= 1) {
      const id = byName.get(words.slice(0, take).join(' ').toLowerCase());
      if (id === undefined) continue;
      if (!found.includes(id)) found.push(id);
      break;
    }
  }
  return found;
}

function errorText(err: unknown): string {
  if (err instanceof ProtocolError) return err.message;
  if (err instanceof Error) return err.message;
  return 'That agent could not be started.';
}
