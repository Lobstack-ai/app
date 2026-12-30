/**
 * Bots that learn on the daemon, phase 1: keep every run's outcome and every
 * bot's scorecard equal to what the rows say (docs/specs/bots-that-learn.md).
 *
 * It measures; it changes nothing a bot does. The rules are in
 * core/src/outcomes.ts and the counting in store/src/repos/scores.ts; this
 * decides WHEN to work them out again:
 *
 *   a run ends                 its outcome, and its day
 *   feedback arrives           the run it is about, and the day it was given
 *   a person answers an approval   the day it was answered
 *   a person writes in a thread    any run there that was waiting on them
 *   every quarter of an hour   runs that asked a question a day ago and were
 *                              never answered become abandoned
 *
 * Everything stays on this computer. Nothing here is sent anywhere.
 */

import { localDay, nowIso, type EventName, type EventPayloads, type Id } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { log } from './logger.js';

const SWEEP_MS = 15 * 60_000;

export class LearningService {
  #timer: ReturnType<typeof setInterval> | null = null;
  #detach: (() => void) | null = null;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly opts: { sweepMs?: number; now?: () => string } = {},
  ) {}

  start(): void {
    if (this.#detach) return;
    this.#detach = this.bus.onAny((event, data) => this.on(event, data));
    this.sweep();
    this.#timer = setInterval(() => this.sweep(), this.opts.sweepMs ?? SWEEP_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    this.#detach?.();
    this.#detach = null;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Runs waiting on an answer: answered since, or abandoned. */
  sweep(threadId: Id | null = null): void {
    this.safely(() => {
      for (const botId of this.store.scores.settlePending(this.now(), threadId)) this.changed(botId);
    });
  }

  private now(): string {
    return this.opts.now?.() ?? nowIso();
  }

  private changed(botId: Id): void {
    this.bus.emit('score.updated', { botId });
  }

  /** A scorecard is never worth a broken event loop: log and carry on. */
  private safely(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      log().warn('learning', 'could not update a scorecard', { err });
    }
  }

  private on(event: EventName, data: unknown): void {
    if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
    switch (event) {
      case 'run.updated': {
        const { run } = data as EventPayloads['run.updated'];
        if (!run.endedAt) return;
        this.safely(() => {
          const s = this.store.scores.settle(run.id, this.now());
          if (s) this.changed(s.botId);
        });
        return;
      }
      case 'feedback.recorded': {
        const { event: e } = data as EventPayloads['feedback.recorded'];
        this.safely(() => {
          const s = e.runId ? this.store.scores.settle(e.runId, this.now()) : undefined;
          const botId = e.botId ?? s?.botId;
          if (!botId) return;
          this.store.scores.rollDay(botId, localDay(e.createdAt));
          this.changed(botId);
        });
        return;
      }
      case 'approval.resolved': {
        const { approval } = data as EventPayloads['approval.resolved'];
        if (approval.decidedBy !== 'person' || !approval.decidedAt) return;
        this.safely(() => {
          this.store.scores.rollDay(approval.botId, localDay(approval.decidedAt!));
          this.changed(approval.botId);
        });
        return;
      }
      case 'message.created': {
        const { message } = data as EventPayloads['message.created'];
        if (message.authorKind === 'human') this.sweep(message.threadId);
        return;
      }
      default:
        return;
    }
  }
}
