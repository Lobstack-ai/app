import type { Run, RunStatus } from '@harness/core';

/*
 * The working row under a reply (UX 5): what the agent is doing, in plain
 * words, how long it has been at it, and a Stop that works from the keyboard.
 */

/** The clock shows once a run has taken this long; a quick answer needs none. */
export const TIMER_AFTER_MS = 3000;

/** Statuses a person can stop. */
export const STOPPABLE: RunStatus[] = ['queued', 'running', 'awaiting_approval'];

/** 0:07, 1:12, 1:02:09 -- a stopwatch, not a duration sentence. */
export function formatStopwatch(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * The words on the working row. `step` is the run's latest step in plain
 * words (lib/toolNames.ts `stepLabel`), or null before the first one; a step
 * with no plain name ("Used request login") reads as machinery and is left
 * out, so the row says "Working".
 */
export function workingLine(step: string | null, elapsedMs: number): { what: string; clock: string | null } {
  const plain = step && !step.startsWith('Used ') ? `${step.replace(/[.…]+$/, '')}…` : 'Working';
  return { what: plain, clock: elapsedMs >= TIMER_AFTER_MS ? formatStopwatch(elapsedMs) : null };
}

/** The run Esc stops from the composer: the newest one in this conversation still going. */
export function runToStop(runs: readonly Run[]): Run | null {
  let best: Run | null = null;
  for (const r of runs) {
    if (!STOPPABLE.includes(r.status)) continue;
    if (!best || Date.parse(r.startedAt) >= Date.parse(best.startedAt)) best = r;
  }
  return best;
}
