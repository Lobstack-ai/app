/*
 * The canvas opens on an agent's browser when the agent starts browsing
 * (Brandon, 2026-10-30: "it should be using the Canvas").
 *
 * The browser has no window on the computer (browser/src/session.ts), so the
 * canvas is the one place to see it -- and a person should not have to find
 * "Watch the Browser" to learn that it is there. Once per run, for a run in
 * the conversation on screen, and never by taking the keyboard: a person
 * typing a reply keeps typing. A tab they closed stays closed for that run.
 * On a narrow window the canvas is a sheet over the conversation, so it is
 * only brought forward there when it was already open; the run's "Watch the
 * Browser" is the way in otherwise.
 */

/** A step that means the agent is using its browser: one of the browser tools, as the run's steps name them. */
export function isBrowserStep(summary: string): boolean {
  return summary.startsWith('browser/browser_') && !summary.startsWith('browser/browser_signin_required');
}

export interface AutoOpenState {
  /** This run already opened the canvas once (or the person was already watching it). */
  seen: boolean;
  /** The run is live and in the conversation on screen. */
  onScreen: boolean;
  /** The canvas is open now. */
  open: boolean;
  /** The canvas is a pane beside the conversation, not a sheet over it. */
  wide: boolean;
}

export function shouldOpenBrowser(s: AutoOpenState): boolean {
  if (s.seen || !s.onScreen) return false;
  return s.open || s.wide;
}

/**
 * Remembers which runs have had their turn. A bounded set: a long-lived
 * window sees thousands of runs, and only the recent ones can still browse.
 */
export class OpenedRuns {
  readonly #ids: string[] = [];
  constructor(private readonly max = 200) {}

  has(runId: string): boolean {
    return this.#ids.includes(runId);
  }

  add(runId: string): void {
    if (this.has(runId)) return;
    this.#ids.push(runId);
    if (this.#ids.length > this.max) this.#ids.shift();
  }
}
