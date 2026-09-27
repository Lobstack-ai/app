import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  scanForInjection,
  triggerEntry,
  wrapEventFacts,
  type EventFacts,
  type Id,
  type Trigger,
  type TriggerRefusal,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import type { Orchestrator } from './orchestrator.js';
import { log } from './logger.js';

/**
 * Event ingress. M3.1-M3.4.
 *
 * Something outside the workspace wakes a bot. Until this existed a bot moved
 * only when a person messaged it, another bot asked it, or cron fired -- and
 * `tasks/todo.md` carried the line for weeks: "Nothing can deliver an event. A
 * bot cannot react to a failing CI run, a new issue, or a pushed commit."
 *
 * THE DEPTH A DELIVERY STARTS AT IS 1, NOT 0, and the reason is
 * `routines.ts:355-367` applied verbatim: a trigger mints a NEW thread per
 * firing, so the per-thread rate window is empty every time and cannot claw back
 * the extra free hop a human message buys. A webhook is even less a person
 * speaking than a cron tick is -- a stranger controls the clock.
 *
 * THE LIMITS ARE THIS MODULE'S OWN AND NOT THE DISPATCHER'S. `Dispatcher`'s
 * window is thread-keyed and is DELETED by a human message (`fromHuman`), which
 * is the right rule for what it means there: a person replying is consent for
 * that conversation to continue. It is not consent for a stranger's webhook to
 * keep firing. Sharing the map would mean answering one bot refilled an
 * attacker-triggered allowance, so this is a deliberate sibling and both comments
 * say so.
 *
 * WHAT NEVER REACHES THE SENDER. Every response body here goes into a third
 * party's delivery log, which every admin of that repository can read. So no
 * payload, no trigger name, no bot name, no workspace name, no instruction, no
 * extracted value, and above all no runId or threadId -- those identify a private
 * conversation and would sit in somebody else's database forever.
 */

/** Per trigger, per minute. In memory: a restart is also a minute of silence. */
const MAX_EVENT_RUNS_PER_TRIGGER = 6;
/**
 * Per bot, per minute, across all of its triggers.
 *
 * Five triggers on one bot, each comfortably under its own limit, is the width
 * problem `MAX_DISPATCHES_PER_RUN` exists for arriving through a different door.
 */
const MAX_EVENT_RUNS_PER_BOT = 10;
/**
 * Per trigger, per UTC day. On the row, not in memory.
 *
 * The same split `dispatch.ts` argues for: a minute window can be lost to a
 * restart because a restart is also a minute of silence, but a day outlives any
 * restart, and an in-memory daily ceiling is one a crash loop removes.
 */
const MAX_EVENT_RUNS_PER_TRIGGER_DAY = 100;
const WINDOW_MS = 60_000;
/** Sweep the windows above this many keys. Same idiom as `dispatch.ts`. */
const SWEEP_ABOVE = 64;

/** What a delivery did. `ran` or a reason it did not. */
export type IngressOutcome =
  | { kind: 'ran'; runId: Id; threadId: Id }
  | { kind: 'refused'; reason: TriggerRefusal };

/** A secret for a new trigger. Same shape as the daemon's own install token. */
export function mintTriggerSecret(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Does this signature match this body, under this secret?
 *
 * GitHub-compatible: `X-Hub-Signature-256: sha256=<hex>` over the RAW bytes.
 *
 * WHY AN HMAC AND NOT A BEARER TOKEN. A bearer is replayable from any proxy log,
 * any delivery record, any `curl -v` somebody pastes into an issue. An HMAC never
 * transmits the secret at all. It also removes a length oracle structurally: the
 * digest is always 32 bytes, so an attacker-chosen input cannot make the
 * comparison reveal how long the real value is.
 *
 * WHY NOT THE DAEMON'S INSTALL TOKEN, which already exists. That token authorises
 * EVERYTHING -- every workspace, every RPC method, acting as every bot, reading
 * every thread. Pasting it into a third party's webhook settings would hand full
 * control of somebody's local agent platform to every admin of that repository.
 * A per-trigger secret authorises one trigger, on one bot, with one allowlist,
 * that cannot shell. That is a capability rather than a key, and it revokes
 * without breaking the desktop app.
 *
 * `timingSafeEqual` and not `===`. The install token is compared on a loopback
 * socket against one local client that does not guess; this endpoint is designed
 * to be reached by strangers, unlimited times. What a behavioural test can prove
 * is that a wrong signature is refused; it CANNOT prove constant time. That
 * property is held by review and by the choice of function, and this comment is
 * where it is recorded rather than a test that would imply more than it checks.
 */
export function signatureMatches(body: Buffer, secret: string, header: unknown): boolean {
  if (typeof header !== 'string') return false;
  const presented = header.trim();
  if (!presented.toLowerCase().startsWith('sha256=')) return false;

  const expected = createHmac('sha256', secret).update(body).digest();
  let got: Buffer;
  try {
    got = Buffer.from(presented.slice('sha256='.length), 'hex');
  } catch {
    return false;
  }
  /* Length checked first, because `timingSafeEqual` throws on a mismatch rather
     than returning false. A wrong length gets the same answer as a wrong digest. */
  if (got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}

/** `YYYY-MM-DD`, UTC. The day `runsToday` counts. */
function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export interface EventIngressDeps {
  store: Store;
  bus: EventBus;
  orchestrator: Orchestrator;
  /** Reads the trigger's signing secret out of the vault. */
  secretFor: (trigger: Trigger) => string | null;
}

export class EventIngress {
  /** Per-trigger and per-bot minute windows, as timestamp lists. */
  readonly #triggerHits = new Map<Id, number[]>();
  readonly #botHits = new Map<Id, number[]>();
  /** One notice per trigger per window, not one per refused delivery. */
  readonly #noticed = new Map<Id, number>();

  constructor(private deps: EventIngressDeps) {}

  /**
   * Handle one delivery.
   *
   * ORDER IS A SECURITY PROPERTY HERE, NOT TIDINESS. Nothing touches the database
   * before the signature verifies, or an unauthenticated stranger can write rows
   * in somebody's workspace -- inflating counters and amplifying a few bytes of
   * request into unbounded disk writes. So: resolve, verify, and only then record
   * anything at all.
   */
  async deliver(input: {
    triggerId: Id;
    body: Buffer;
    signature: unknown;
    eventName: string;
    deliveryId: string;
  }): Promise<IngressOutcome | 'not_found' | 'bad_signature'> {
    const trigger = this.deps.store.triggers.get(input.triggerId);
    if (!trigger) return 'not_found';

    const secret = this.deps.secretFor(trigger);
    if (secret === null || !signatureMatches(input.body, secret, input.signature)) {
      /*
       * Nothing recorded. This is the one branch reachable by anybody who can
       * make a request, so it must not be able to write.
       */
      log().warn('events', 'a delivery failed its signature', { triggerId: trigger.id });
      return 'bad_signature';
    }

    /* Authenticated from here. Recording is now safe. */
    if (!trigger.enabled) return this.#refuse(trigger, input, 'disabled');

    if (this.deps.store.triggers.seenDelivery(trigger.id, input.deliveryId)) {
      /*
       * GitHub retries anything it did not get a 2xx for. A retry is the same
       * event, so it is recorded once and run once -- and this returns before the
       * `recordEvent` below, which would fail the UNIQUE index anyway.
       */
      return { kind: 'refused', reason: 'duplicate' };
    }

    const entry = triggerEntry(trigger.kind);
    if (!entry) return this.#refuse(trigger, input, 'unmatched');

    /*
     * The declared event name has to match before the payload is even parsed. A
     * repository sends every event type to every hook it has, so most deliveries
     * are legitimately not this trigger's business.
     */
    if (input.eventName !== entry.eventName) {
      return this.#refuse(trigger, input, 'unmatched');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(input.body.toString('utf8'));
    } catch {
      return this.#refuse(trigger, input, 'malformed');
    }

    const facts = entry.match(payload, {
      repoFilter: trigger.repoFilter,
      actorLogin: trigger.actorLogin,
    });
    if (facts === null) return this.#refuse(trigger, input, 'unmatched');

    /* Limits, in increasing cost of being wrong. */
    if (!this.#takeTrigger(trigger.id)) return this.#refuse(trigger, input, 'rate');
    if (!this.#takeBot(trigger.botId)) return this.#refuse(trigger, input, 'rate');
    if (!this.#takeDay(trigger)) return this.#refuse(trigger, input, 'daily');

    /*
     * Budget before any row is written.
     *
     * `startRun` already throws BUDGET_EXCEEDED and keeps doing so -- that is the
     * structural check and this does not replace it. But reaching it costs a
     * thread and a message per event, forever, under a storm.
     */
    const bot = this.deps.store.bots.get(trigger.botId);
    if (!bot || bot.archived) return this.#refuse(trigger, input, 'paused');
    const presence = this.deps.store.presence().find((p) => p.botId === trigger.botId);
    if (presence?.budgetPaused) return this.#refuse(trigger, input, 'paused');

    return this.#run(trigger, entry.eventName, facts, input);
  }

  /** Start the run, and record the delivery that caused it. */
  async #run(
    trigger: Trigger,
    source: string,
    facts: EventFacts,
    input: { eventName: string; deliveryId: string },
  ): Promise<IngressOutcome> {
    const store = this.deps.store;
    const bot = store.bots.require(trigger.botId);

    /*
     * A thread per firing, like a routine. The alternative -- one long thread per
     * trigger -- grows without bound and puts an unrelated event's context into
     * every later run's prompt.
     */
    const channel = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({
      channelId: channel.id,
      botId: bot.id,
      title: facts.summary.slice(0, 120),
    });

    const rendered = facts.fields.map((f) => `${f.name}: ${f.value}`).join('\n');
    const block = wrapEventFacts(`github/${source}`, rendered);
    const injection = scanForInjection(rendered);

    /*
     * The system message a person reads, and the prompt a model reads, are not the
     * same text. The person gets the facts plainly; the model gets them inside
     * `<event_facts>` so nothing in them can pass for an instruction.
     */
    const notice = store.messages.create({
      threadId: thread.id,
      authorKind: 'system',
      authorId: 'system',
      bodyMd: `**${trigger.name}** — ${facts.summary}\n\n${rendered
        .split('\n')
        .map((l) => `- ${l}`)
        .join('\n')}`,
      parentId: null,
      triggerDepth: EVENT_START_DEPTH,
    });
    this.deps.bus.emit('message.created', { message: notice });

    const started = await this.deps.orchestrator.startRun({
      threadId: thread.id,
      botId: bot.id,
      prompt: trigger.name,
      promptForModel: `${trigger.instructionMd}\n\n${block}`,
      unattended: true,
      initiator: 'event',
      toolAllowlist: trigger.toolAllowlist,
      startDepth: EVENT_START_DEPTH,
    });

    const now = new Date().toISOString();
    store.triggers.recordEvent({
      triggerId: trigger.id,
      deliveryId: input.deliveryId,
      eventName: input.eventName,
      outcome: 'ran',
      runId: started.runId,
      threadId: thread.id,
      injectionJson: injection.flagged ? JSON.stringify(injection.matches) : null,
    });
    const updated = store.triggers.update(trigger.id, { lastEventAt: now, lastRunAt: now });
    this.deps.bus.emit('trigger.updated', { trigger: updated });

    return { kind: 'ran', runId: started.runId, threadId: thread.id };
  }

  /**
   * Record a refusal, and tell the person at most once a window.
   *
   * `dispatch.ts` argues that a cap engaging silently looks exactly like a broken
   * product, and that holds here with one twist: there is no thread to put the
   * refusal in, because the whole point is that no run started. So it goes on the
   * row and into the delivery list, and a notice goes out once per trigger per
   * window -- a notice per refused delivery would be the storm arriving in the
   * toast rail.
   */
  #refuse(
    trigger: Trigger,
    input: { eventName: string; deliveryId: string },
    reason: TriggerRefusal,
  ): IngressOutcome {
    const now = new Date().toISOString();
    this.deps.store.triggers.recordEvent({
      triggerId: trigger.id,
      deliveryId: input.deliveryId,
      eventName: input.eventName,
      outcome: reason,
    });
    const updated = this.deps.store.triggers.update(trigger.id, {
      lastEventAt: now,
      lastRefusalAt: now,
      lastRefusal: reason,
    });
    this.deps.bus.emit('trigger.updated', { trigger: updated });

    if (reason === 'rate' || reason === 'daily' || reason === 'paused') {
      const last = this.#noticed.get(trigger.id) ?? 0;
      if (Date.now() - last > WINDOW_MS) {
        this.#noticed.set(trigger.id, Date.now());
        this.deps.bus.emit('notice', {
          level: 'warn',
          message:
            reason === 'daily'
              ? `${trigger.name} has hit its limit of ${MAX_EVENT_RUNS_PER_TRIGGER_DAY} events today. Later deliveries are being dropped.`
              : reason === 'paused'
                ? `${trigger.name} received an event but its bot cannot run.`
                : `${trigger.name} is receiving events faster than it can run them. Some are being dropped.`,
        });
      }
    }

    return { kind: 'refused', reason };
  }

  #takeTrigger(id: Id): boolean {
    return take(this.#triggerHits, id, MAX_EVENT_RUNS_PER_TRIGGER);
  }

  #takeBot(id: Id): boolean {
    return take(this.#botHits, id, MAX_EVENT_RUNS_PER_BOT);
  }

  /**
   * The daily ceiling, on the row.
   *
   * Read-modify-write rather than a counter increment, because the date has to be
   * rolled in the same step: a trigger that fired 100 times yesterday must start
   * today at zero, and a separate "reset at midnight" job is a thing that does not
   * run when the process is not running.
   */
  #takeDay(trigger: Trigger): boolean {
    const today = utcDay();
    const count = trigger.runsTodayDate === today ? trigger.runsToday : 0;
    if (count >= MAX_EVENT_RUNS_PER_TRIGGER_DAY) return false;
    this.deps.store.triggers.update(trigger.id, {
      runsToday: count + 1,
      runsTodayDate: today,
    });
    return true;
  }
}

/**
 * The depth an event's own messages start at.
 *
 * One, not zero, for the reason `routines.ts` gives about a cron tick and which
 * applies more strongly here: a trigger mints a new thread per firing, so the
 * thread's rate window is empty every time. Zero would hand every delivery the
 * extra free hop that exists for a person speaking, and a stranger decides how
 * often deliveries arrive.
 */
export const EVENT_START_DEPTH = 1;

function take(hits: Map<Id, number[]>, key: Id, limit: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);

  if (hits.size > SWEEP_ABOVE) {
    for (const [k, list] of hits) {
      const live = list.filter((t) => now - t < WINDOW_MS);
      if (live.length === 0) hits.delete(k);
      else hits.set(k, live);
    }
  }
  return true;
}
