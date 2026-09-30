import { TRIGGER_CAPS, type Id, type Trigger } from '@harness/core';
import type { Store } from '@harness/store';

/**
 * The per-minute and per-day caps, shared by every source.
 *
 * One of these per workspace, handed to both the GitHub ingress and the
 * engine for every other source, so "ten a minute per bot" means ten across
 * all of a bot's triggers whatever woke them -- five triggers each under its
 * own limit is the width problem the bot cap exists for.
 *
 * The minute windows live in memory (a restart is also a minute of silence);
 * the day's count lives on the row (an in-memory daily ceiling is one a crash
 * loop removes). The same split `events.ts` argued for in M3.
 */
const WINDOW_MS = 60_000;
const SWEEP_ABOVE = 64;

export class TriggerLimiter {
  readonly #triggerHits = new Map<Id, number[]>();
  readonly #botHits = new Map<Id, number[]>();

  constructor(private readonly clock: () => number = () => Date.now()) {}

  /** Take one slot of the trigger's own minute. */
  takeTrigger(trigger: Pick<Trigger, 'id' | 'maxPerMinute'>): boolean {
    const limit = Math.min(trigger.maxPerMinute || TRIGGER_CAPS.perMinute, TRIGGER_CAPS.perMinute);
    return take(this.#triggerHits, trigger.id, limit, this.clock());
  }

  /** Take one slot of the bot's minute, across all of its triggers. */
  takeBot(botId: Id): boolean {
    return take(this.#botHits, botId, TRIGGER_CAPS.perBotPerMinute, this.clock());
  }

  /**
   * The day's ceiling, on the row. Read-modify-write, because the date rolls
   * in the same step: yesterday's hundred must not count against today.
   */
  takeDay(store: Store, trigger: Trigger, now = new Date(this.clock())): boolean {
    const today = now.toISOString().slice(0, 10);
    const fresh = store.triggers.get(trigger.id) ?? trigger;
    const count = fresh.runsTodayDate === today ? fresh.runsToday : 0;
    const limit = Math.min(fresh.maxPerDay || TRIGGER_CAPS.perDay, TRIGGER_CAPS.perDay);
    if (count >= limit) return false;
    store.triggers.update(trigger.id, { runsToday: count + 1, runsTodayDate: today });
    return true;
  }
}

function take(hits: Map<Id, number[]>, key: Id, limit: number, now: number): boolean {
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
