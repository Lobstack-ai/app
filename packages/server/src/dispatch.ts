import {
  wrapTeammateMessage,
  type Effort,
  ErrorCodes,
  isAskHuman,
  ProtocolError,
  type DispatchRefusal,
  type DispatchedRun,
  type Id,
  type Message,
  type Relay,
  type Run,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { MAX_TRIGGER_DEPTH, type Orchestrator } from './orchestrator.js';
import { log } from './logger.js';
import { redact } from './vault.js';
import { readVerdict, relayPrompt, SENT_BACK_MAX, waitingStepFor, whatToFix } from './relay.js';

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
 *   `fromHuman`  a person's message dispatches on @mentions. One agent starts
 *                at once; several take turns (`startRelay`, relay.ts).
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
  /** threadId -> the person's messages whose relay is running there. */
  private liveRelays = new Map<Id, Set<Id>>();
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
  /* A person speaks to several: a relay                               */
  /* ================================================================ */

  /**
   * Run several agents in turn for one message (relay.ts says why).
   *
   * `relay` is already planned: the order and each agent's part. Only the
   * first agent starts here. Each later one starts when the one before it
   * ends, with its reply in the prompt (`relayPrompt`). A step that does not
   * finish holds the rest -- nothing is spent on work that would build on a
   * failure -- until the person carries on, retries or stops it.
   *
   * Same contract as `fromHuman` for the caller: what started, and a throw only
   * when nothing could. An agent that cannot start (budget, busy) is skipped
   * with a notice and the next one is tried, so `@Ana @Ben` with Ana out of
   * budget still reaches Ben.
   */
  async startRelay(message: Message, relay: Relay): Promise<DispatchedRun[]> {
    this.botTurns.delete(message.threadId);
    this.saveRelay(message.id, relay);
    this.track(message.threadId, message.id);

    let firstError: unknown = null;
    for (let i = 0; i < relay.steps.length; i += 1) {
      try {
        return [await this.startStep(message.id, i)];
      } catch (err) {
        firstError ??= err;
        this.markStep(message.id, i, { status: 'failed', error: errorText(err) });
        this.refuse(message, relay.steps[i]!.botId, 'unavailable', errorText(err));
      }
    }
    this.setRelayState(message.id, 'stopped');
    throw firstError ?? new ProtocolError(ErrorCodes.INTERNAL, 'The message reached nobody.');
  }

  /**
   * A held relay goes on: the next agent starts (handed whatever finished), or
   * with `retry` the step that did not finish runs again.
   */
  async continueRelay(messageId: Id, retry: boolean, skip = false): Promise<Message> {
    const message = this.requireRelayMessage(messageId);
    const relay = message.relay!;
    if (relay.state !== 'held') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'This relay is not waiting on you.');
    }
    if (relay.hold === 'yes') {
      const next = relay.steps.findIndex((s) => s.status === 'waiting');
      if (next >= 0) this.markStep(messageId, next, skip ? { status: 'skipped' } : { ask: false, yesAt: new Date().toISOString() });
    }
    /* "Allow More": the same amount again, from what it has already cost. */
    if (relay.hold === 'cap' && relay.capUsd) {
      this.patchRelay(messageId, { capUsd: (relay.spentUsd ?? 0) + relay.capUsd });
    }
    /* A check left it to the person: back to the one who did the work, or on as it is, with their yes on record. */
    if (relay.hold === 'back' || relay.hold === 'unsure') {
      const at = relay.steps.findLastIndex((s) => s.check === true && s.status === 'done');
      if (at >= 0 && retry) {
        this.setRelayState(messageId, 'running');
        this.track(message.threadId, messageId);
        this.sendBack(messageId, at, whatToFix(this.bodyOf(relay.steps[at]!.messageId)));
        await this.advance(messageId);
        return this.store.messages.get(messageId)!;
      }
      if (at >= 0) this.markStep(messageId, at, { yesAt: new Date().toISOString() });
    }
    const failed = relay.steps.findIndex((s) => s.status === 'failed');
    this.botTurns.delete(message.threadId);
    this.setRelayState(messageId, 'running');
    this.track(message.threadId, messageId);
    if (retry && failed >= 0) {
      this.markStep(messageId, failed, { status: 'waiting', error: null, runId: null, messageId: null });
    }
    await this.advance(messageId);
    return this.store.messages.get(messageId)!;
  }

  /** Several steps the person laid out themselves, on Home: the first starts now, or waits for its yes. */
  async startPlan(message: Message, relay: Relay): Promise<Message> {
    this.botTurns.delete(message.threadId);
    this.saveRelay(message.id, relay);
    this.track(message.threadId, message.id);
    await this.advance(message.id);
    return this.store.messages.get(message.id)!;
  }

  /** Hold a relay where it is. The step working now is stopped, and starts again when the relay goes on. */
  async pauseRelay(messageId: Id): Promise<Message> {
    const message = this.requireRelayMessage(messageId);
    const relay = message.relay!;
    if (relay.state !== 'running') return message;
    const working = relay.steps.find((s) => s.status === 'working');
    this.saveRelay(messageId, {
      ...relay,
      state: 'held',
      hold: 'paused',
      steps: relay.steps.map((s) => (s === working ? { ...s, status: 'waiting' as const, runId: null } : s)),
    });
    if (working?.runId) await this.orchestrator.interrupt(working.runId).catch(() => undefined);
    return this.store.messages.get(messageId)!;
  }

  /** Stop a relay: the step working now is interrupted, and nothing after it starts. */
  async stopRelay(messageId: Id): Promise<Message> {
    const message = this.requireRelayMessage(messageId);
    const relay = message.relay!;
    if (relay.state === 'done' || relay.state === 'stopped') return message;
    const working = relay.steps.find((s) => s.status === 'working');
    this.saveRelay(messageId, {
      ...relay,
      state: 'stopped',
      hold: null,
      endedAt: new Date().toISOString(),
      steps: relay.steps.map((s) => (s.status === 'waiting' ? { ...s, status: 'skipped' as const } : s)),
    });
    this.untrack(message.threadId, messageId);
    if (working?.runId) await this.orchestrator.interrupt(working.runId).catch(() => undefined);
    return this.store.messages.get(messageId)!;
  }

  /**
   * After a restart: a relay whose working step's run is gone cannot advance
   * on its own, because nothing is waiting on that run any more. It is held,
   * so the person sees where it got to and decides.
   */
  reconcileRelaysOnBoot(): void {
    for (const message of this.store.messages.listOpenRelays()) {
      const relay = message.relay;
      if (!relay) continue;
      if (relay.state === 'held') continue;
      const steps = relay.steps.map((s) => {
        if (s.status !== 'working') return s;
        const run = s.runId ? this.store.runs.get(s.runId) : undefined;
        /* A check that ended while nobody was reading it: it looks again, because what it said was never acted on. */
        if (run && run.status === 'done') return { ...s, status: s.check ? ('waiting' as const) : ('done' as const) };
        return { ...s, status: 'failed' as const, error: 'The workspace restarted while this agent was working.' };
      });
      // Something still to run: held, never resumed by itself -- the person
      // may not be there, and they should see where it got to first.
      const waiting = steps.some((s) => s.status === 'waiting');
      this.saveRelay(message.id, { ...relay, steps, state: waiting ? 'held' : 'done' });
    }
  }

  /** Start step `index` of the relay on `messageId`. Throws when its agent cannot start. */
  private async startStep(messageId: Id, index: number): Promise<DispatchedRun> {
    const message = this.requireRelayMessage(messageId);
    const relay = message.relay!;
    const step = relay.steps[index]!;
    const promptForModel = relayPrompt({
      store: this.store,
      message,
      relay,
      index,
      person: relay.startedBy?.trim() || 'The person',
    });
    const { runId, messageId: botMessageId } = await this.orchestrator.startRun({
      threadId: message.threadId,
      botId: step.botId,
      prompt: message.bodyMd,
      promptForModel,
      // Every step answers the PERSON's message, at the same depth: the person
      // asked each of these agents, so none of them is a bot-to-bot hop.
      trigger: { messageId: message.id, depth: message.triggerDepth },
      startedBy: relay.startedBy ?? null,
      ...(relay.effort ? { effort: relay.effort } : {}),
    });
    this.markStep(messageId, index, { status: 'working', runId, messageId: botMessageId, error: null });
    void this.orchestrator
      .waitFor(runId)
      .then((run) => this.stepEnded(messageId, index, run))
      .catch((err: unknown) => log().error('dispatch', 'a relay step could not be followed', { messageId, err }));
    return { botId: step.botId, runId, messageId: botMessageId };
  }

  /** A step's run ended: start the next one, or hold. */
  private async stepEnded(messageId: Id, index: number, run: Run): Promise<void> {
    const relay = this.store.messages.get(messageId)?.relay;
    if (!relay) return;
    const step = relay.steps[index];
    /* A retried or stopped step: this run is no longer the one that counts. */
    if (!step || step.runId !== run.id) return;
    this.patchRelay(messageId, { spentUsd: this.spentOn(messageId) });

    if (run.status === 'done') {
      /*
       * Done, but by asking the person something (`ask_human` ends the turn).
       * Starting the next agent now would build on a question nobody has
       * answered, so the relay waits; the person answers in the thread and
       * carries on from the strip.
       */
      if (this.store.toolCalls.listByRun(run.id).some((c) => isAskHuman(c.tool))) {
        this.markStep(messageId, index, { status: 'asked', error: null });
        const now = this.store.messages.get(messageId)?.relay;
        if (now?.state === 'running' && now.steps.some((s) => s.status === 'waiting')) {
          this.setRelayState(messageId, 'held');
        } else if (now?.state === 'running') {
          this.setRelayState(messageId, 'done');
          this.untrack(this.store.messages.get(messageId)!.threadId, messageId);
        }
        return;
      }
      if (step.check) return this.checked(messageId, index);
      this.markStep(messageId, index, { status: 'done', error: null, fix: null });
      if (relay.state === 'running') await this.advance(messageId);
      return;
    }
    const why =
      run.status === 'cancelled'
        ? 'Stopped before it finished.'
        : run.status === 'blocked'
          ? 'Stopped to wait on someone.'
          : run.error?.trim() || 'It did not finish.';
    this.markStep(messageId, index, { status: 'failed', error: clipText(why, 300) });
    const now = this.store.messages.get(messageId)?.relay;
    if (now && now.state === 'running') {
      const more = now.steps.some((s) => s.status === 'waiting');
      this.setRelayState(messageId, more ? 'held' : 'done');
      if (!more) this.untrack(this.store.messages.get(messageId)!.threadId, messageId);
    }
  }

  /**
   * A check ended. Passed: on to the next step. Sent back: the agent that did
   * the work gets what to fix and does it again, and the same check looks
   * again. After SENT_BACK_MAX times, or when the check never said which it
   * was, a person decides: two agents arguing is money spent on nobody's
   * judgement, and a missing verdict must never read as a pass.
   */
  private async checked(messageId: Id, index: number): Promise<void> {
    const step = this.store.messages.get(messageId)!.relay!.steps[index]!;
    const body = this.bodyOf(step.messageId);
    const verdict = readVerdict(body);
    this.markStep(messageId, index, { status: 'done', error: null, verdict });
    if (this.store.messages.get(messageId)!.relay!.state !== 'running') return;
    if (verdict === 'passed') return this.advance(messageId);
    if (verdict === null || (step.sentBack ?? 0) >= SENT_BACK_MAX) {
      this.patchRelay(messageId, { state: 'held', hold: verdict === null ? 'unsure' : 'back' });
      return;
    }
    this.sendBack(messageId, index, whatToFix(body));
    await this.advance(messageId);
  }

  /** The work goes back to the step that made it, and every check since then looks again. */
  private sendBack(messageId: Id, check: number, fix: string): void {
    const relay = this.store.messages.get(messageId)!.relay!;
    let made = check - 1;
    while (made >= 0 && relay.steps[made]!.check) made -= 1;
    if (made < 0) return;
    this.patchRelay(messageId, {
      steps: relay.steps.map((s, i) => {
        if (i === made) return { ...s, status: 'waiting' as const, runId: null, error: null, fix };
        if (i > made && i <= check) return { ...s, status: 'waiting' as const, runId: null, verdict: null, ...(i === check ? { sentBack: (s.sentBack ?? 0) + 1 } : {}) };
        return s;
      }),
    });
  }

  private bodyOf(id: Id | null | undefined): string {
    return id ? (this.store.messages.get(id)?.bodyMd ?? '') : '';
  }

  /** Every run in the job's conversation since it started: its steps, and the helpers they asked. */
  private spentOn(messageId: Id): number {
    const message = this.store.messages.get(messageId)!;
    const runs = this.store.runs.listByThread(message.threadId).filter((r) => r.startedAt >= message.createdAt);
    return runs.reduce((sum, r) => sum + (r.costUsd || 0), 0);
  }

  private patchRelay(messageId: Id, patch: Partial<Relay>): void {
    const relay = this.store.messages.get(messageId)?.relay;
    if (relay) this.saveRelay(messageId, { ...relay, ...patch });
  }

  /** Start the next waiting step; when none is left, the relay is done. */
  private async advance(messageId: Id): Promise<void> {
    for (;;) {
      const message = this.store.messages.get(messageId);
      const relay = message?.relay;
      if (!message || !relay || relay.state !== 'running') return;
      const next = relay.steps.findIndex((s) => s.status === 'waiting');
      if (next < 0) {
        this.setRelayState(messageId, 'done');
        this.untrack(message.threadId, messageId);
        return;
      }
      if (relay.capUsd && (relay.spentUsd ?? 0) >= relay.capUsd) {
        this.saveRelay(messageId, { ...relay, state: 'held', hold: 'cap' });
        return;
      }
      if (relay.steps[next]!.ask) {
        this.saveRelay(messageId, { ...relay, state: 'held', hold: 'yes' });
        return;
      }
      try {
        await this.startStep(messageId, next);
        return;
      } catch (err) {
        // This agent cannot start (budget, busy, archived): say so, and hold
        // rather than run the one after it without what it needed.
        this.markStep(messageId, next, { status: 'failed', error: errorText(err) });
        this.refuse(message, relay.steps[next]!.botId, 'unavailable', errorText(err));
        const more = this.store.messages.get(messageId)!.relay!.steps.some((s) => s.status === 'waiting');
        this.setRelayState(messageId, more ? 'held' : 'done');
        if (!more) this.untrack(message.threadId, messageId);
        return;
      }
    }
  }

  private requireRelayMessage(messageId: Id): Message {
    const message = this.store.messages.get(messageId);
    if (!message?.relay) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That message has no relay.');
    return message;
  }

  private markStep(messageId: Id, index: number, patch: Partial<Relay['steps'][number]>): void {
    const relay = this.store.messages.get(messageId)?.relay;
    if (!relay || !relay.steps[index]) return;
    const steps = relay.steps.map((s, i) => (i === index ? { ...s, ...patch } : s));
    this.saveRelay(messageId, { ...relay, steps });
  }

  private setRelayState(messageId: Id, state: Relay['state']): void {
    const relay = this.store.messages.get(messageId)?.relay;
    if (!relay || relay.state === state) return;
    const { hold: _, ...rest } = relay;
    this.saveRelay(messageId, { ...rest, state, ...(state === 'done' || state === 'stopped' ? { endedAt: new Date().toISOString() } : {}) });
  }

  private saveRelay(messageId: Id, relay: Relay): Message {
    const message = this.store.messages.setRelay(messageId, relay);
    this.bus.emit('message.updated', { message });
    return message;
  }

  private track(threadId: Id, messageId: Id): void {
    const set = this.liveRelays.get(threadId) ?? new Set<Id>();
    set.add(messageId);
    this.liveRelays.set(threadId, set);
  }

  private untrack(threadId: Id, messageId: Id): void {
    const set = this.liveRelays.get(threadId);
    if (!set) return;
    set.delete(messageId);
    if (set.size === 0) this.liveRelays.delete(threadId);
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

    // 1b. Next in a relay. Prevents: the first agent of a relay asking the
    //     second to start, so the second runs twice -- once asked, once handed
    //     the result -- and both are paid for. It starts on its own.
    for (const relayMessageId of this.liveRelays.get(message.threadId) ?? []) {
      if (waitingStepFor(this.store.messages.get(relayMessageId)?.relay, toBotId)) {
        return this.refuse(
          message,
          toBotId,
          'relay',
          `${this.nameOf(toBotId)} is next in this relay and starts on its own with your result ` +
            `when you finish. Post your result rather than asking.`,
        );
      }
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
        /*
         * A colleague's words, labelled as a peer's request (injection.ts
         * `wrapTeammateMessage`): never the person's, never an approval. The
         * run is marked as having read it (orchestrator `taint`), so whatever
         * it leads to asks as strictly as if this agent had chosen it.
         */
        promptForModel:
          `**${this.nameOf(fromBotId)} asked you this, in front of everyone in this ` +
          `conversation.** Their message:\n\n${wrapTeammateMessage(this.nameOf(fromBotId), message.bodyMd)}\n\n` +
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

function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function errorText(err: unknown): string {
  if (err instanceof ProtocolError) return err.message;
  if (err instanceof Error) return err.message;
  return 'That agent could not be started.';
}
