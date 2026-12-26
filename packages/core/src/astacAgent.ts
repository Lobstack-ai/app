/**
 * Agents written in Astac, Lobstack's own language (github.com/Lobstack-ai/astac).
 *
 * An Astac agent is a program, not a prompt: no model decides what it does
 * next. It runs on its own engine (runtime astac/engine.ts), picked the way an
 * outside agent is, by the agent's runtime: `astac:<Name>`, the program's name.
 */

export const ASTAC_PREFIX = 'astac:';

/** A program's name, as the language writes one: a capital, then letters, digits or `_`. */
const NAME = /^[A-Z][A-Za-z0-9_]{0,63}$/;

/** The program a runtime id names, or null when it isn't one of these. */
export function astacProgram(runtime: string | null | undefined): string | null {
  if (typeof runtime !== 'string' || !runtime.startsWith(ASTAC_PREFIX)) return null;
  const name = runtime.slice(ASTAC_PREFIX.length);
  return NAME.test(name) ? name : null;
}

/** The runtime id of a program. */
export function astacRuntime(name: string): string {
  return `${ASTAC_PREFIX}${name}`;
}

/** Where a workspace's Astac agents live, and the clock they go by (StartSessionSpec.astac). */
export interface AstacPlace {
  /** The workspace's own folder for them: programs, notes, each agent's files. */
  dir: string;
  /** The person's time zone, read per run. */
  timeZone: () => string;
  /** The model its questions go to (`model.answer`), read per question. */
  model: () => string;
  /**
   * What started the run in hand, kept with it so the daemon can start it again
   * after a restart (server astacRuns.ts). Opaque to the engine.
   */
  origin?: () => unknown;
  /** What happened, when an event started the run in hand: what `main` takes. */
  happened?: () => string | null;
  /** How long runs that ended are kept, in days: 0 for not at all, null until the person clears them. Read as each run ends. */
  keepDays?: () => number | null;
  /** The app is closing, so a stop now is not the person's: the run is kept to carry on from. */
  closing?: () => boolean;
}
