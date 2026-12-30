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

/** A run that ended and is kept, so a new version of the agent can be tried on it. */
export interface PastRunView {
  /** ISO time it started. */
  at: string;
  /** `null` for one kept before this was. */
  end: 'done' | 'stopped' | null;
  /** How many things the person said no to in it. */
  declined: number;
  /** Its receipt, when the run is still in the ledger. */
  runId: string | null;
}

export interface PastRunsView {
  /** Runs kept: this agent's, or everyone's. */
  kept: number;
  bytes: number;
  /** Newest first. Empty unless an agent was asked about. */
  runs: PastRunView[];
}

/** One rule that holds every agent in a workspace, as Settings shows it. */
export interface AstacRule {
  name: string;
  /** "send email" */
  about: string;
  /** Each thing it says, in plain words worked out from its code. Null when they can't say it exactly, and then the code does. */
  lines: Array<{ refuse: boolean; words: string | null; code: string }>;
  code: string;
  /** The agents here it is about today, by name. */
  over: string[];
  /** The agents that can run commands, and so could do it in one without the rule seeing. */
  unseen: string[];
  /** Times it stopped something this month. */
  stopped: number;
}
export interface AstacRulesView {
  rules: AstacRule[];
  /** Why they can't be read. Nothing runs while they can't. */
  problem: string | null;
  /** Every agent they hold, by name. */
  holds: string[];
}
/** A rule nobody has turned on yet, or why there isn't one. */
export type AstacRuleDraft =
  | { ok: true; rule: AstacRule; runs: number; refused: number; asked: number; such: Array<{ who: string; what: string; day: string; time: string }> }
  /** `ask`: something it needs to know first. `code`: what was tried, for somebody who would rather fix it. */
  | { ok: false; ask: string | null; problem: string | null; code: string | null };

/** The tool an install goes through, and how its card's target starts. */
export const ASTAC_INSTALL = 'install_astac_program';

export const isAstacInstall = (a: { kind: string; target: string }): boolean => a.kind === 'setup' && a.target.startsWith(`${ASTAC_INSTALL}:`);

const PROGRAM = '\n\nThe program:\n\n';
const TRIED = /^(Tried on its last |It couldn’t be tried on past runs)/;
const UNSEEN = ' never saw the newest ';

/** What an install card says, in its parts. The text itself is what the person's yes is held to. */
export interface AstacCard {
  about: string[];
  past: { count: string; unseen: string | null; changes: string[] } | null;
  program: string;
}

export function astacCardText(about: readonly string[], past: string | null, program: string): string {
  return [...about, ...(past ? [past] : [])].join('\n\n') + PROGRAM + program;
}

export function readAstacCard(detail: string): AstacCard {
  const at = detail.indexOf(PROGRAM);
  const parts = (at < 0 ? detail : detail.slice(0, at)).split('\n\n');
  /* Only the last part can be the count: everything before it holds words an agent chose. */
  const last = parts.at(-1)!;
  const tried = parts.length > 1 && TRIED.test(last) ? last.split('\n') : null;
  const unseen = tried?.[1]?.includes(UNSEEN) ? tried[1] : null;
  return {
    about: (tried ? parts.slice(0, -1) : parts).flatMap((x) => x.split('\n')).filter(Boolean),
    past: tried ? { count: tried[0]!, unseen, changes: tried.slice(unseen ? 2 : 1) } : null,
    program: at < 0 ? '' : detail.slice(at + PROGRAM.length),
  };
}
