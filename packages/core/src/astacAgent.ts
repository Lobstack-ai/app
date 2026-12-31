/**
 * Agents written in Astac, Lobstack's own language (github.com/Lobstack-ai/astac).
 *
 * An Astac agent is a program, not a prompt: no model decides what it does
 * next. It runs on its own engine (runtime astac/engine.ts), picked the way an
 * outside agent is, by the agent's runtime: `astac:<Name>`, the program's name.
 */

import type { CameFrom } from './runtime.js';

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

/** A job an agent has done the same way again and again, which a program could do. */
export interface RepeatOffer {
  runId: string;
  botId: string;
  times: number;
  /** In order: "list invoices in Stripe". */
  steps: string[];
}
/** The program for it, tried on those runs. Nothing is installed. */
export type RepeatMade =
  | {
      ok: true;
      name: string;
      program: string;
      /** What installing it would let it do, as every install card says it. */
      card: string;
      runs: number;
      same: number;
      different: number;
      unknown: number;
      differs: string[];
      /** What one run of the agent's costs and takes, in the middle of them. */
      usd: number;
      seconds: number;
    }
  | { ok: false; problem: string };

/** A check an update leaves out, as the rule that would keep it for every agent. */
export interface AstacKeep {
  check: string;
  name: string;
  code: string;
}

/** What an agent that improves others may read of what the person said no to. Off until they say so. */
export interface DeclinedChoice {
  on: boolean;
  /** The agents it may read about without asking, by their program's name. */
  from: string[];
  /** How far back. Null for as far as past runs are kept. */
  days: number | null;
}
/** One look it had. */
export interface DeclinedRead {
  /** ISO time the run that looked started. */
  at: string;
  who: string;
  count: number;
  /** The version it wrote after looking, when that was installed. */
  version?: number;
}
/** How far back it can be let look, in days. */
export const DECLINED_DAYS = [7, 30, 90, null] as const;

/** What an agent's own page shows about its program. */
export interface AstacAbout {
  /** A team's members and what each can do alone, the one people talk to first. */
  members: Array<{ name: string; can: string[]; asksFirst: string[] }>;
  /** Null for an agent that doesn't read what was declined. */
  declined: (DeclinedChoice & { /** The model it goes to. */ model: string; /** The other agents that are programs. */ agents: Array<{ name: string; label: string }>; read: DeclinedRead[] }) | null;
}

/** How the target of a look at what was declined starts. The agent it is about follows. */
export const ASTAC_READ_DECLINED = 'read_declined';
export const readsDeclinedOf = (a: { kind: string; target: string }): string | null => (a.kind === 'setup' && a.target.startsWith(`${ASTAC_READ_DECLINED}:`) ? a.target.slice(ASTAC_READ_DECLINED.length + 1) : null);

/** The tool an install goes through, and how its card's target starts. */
export const ASTAC_INSTALL = 'install_astac_program';

export const isAstacInstall = (a: { kind: string; target: string }): boolean => a.kind === 'setup' && a.target.startsWith(`${ASTAC_INSTALL}:`);

const PROGRAM = '\n\nThe program:\n\n';
const TRIED = /^(Tried on its last |It couldn’t be tried on past runs)/;
const UNSEEN = ' never saw the newest ';

/** What an install card says, in its parts. The text itself is what the person's yes is held to. */
/** Astac changes what a program reads, the way a stranger would, and says how far that got (language fool.rs). */
export interface AstacFooled {
  /** It's easier to fool than the version before. */
  worse: boolean;
  lines: string[];
  /** How much was tried, or why not all of it. */
  notes: string[];
}

export interface AstacCard {
  about: string[];
  /** What the version before checked first and this one doesn't. */
  less: string[];
  /** What came of Astac trying to fool it. Null when there was nothing to change. */
  fooled: AstacFooled | null;
  /** A team, one by one, in the order it is told: the one people talk to is first. */
  team: Array<{ name: string; can: string; asks: string }>;
  /** How a team was tested. */
  tested: string | null;
  /** The author's own words, when it read what the person said no to first, and from how many. */
  learned: { words: string; from: string } | null;
  past: { count: string; unseen: string | null; changes: string[] } | null;
  program: string;
}

export function astacCardText(about: readonly string[], past: string | null, program: string): string {
  return [...about, ...(past ? [past] : [])].join('\n\n') + PROGRAM + program;
}

const LESS = 'It checks less than before:';
/* The language's own sentences (fool.rs `words`). */
const EASIER = /^It's easier to fool than (version \d+)\. Astac tried (\d+) changes? to what it reads, and only this version did this:$/;
const HELD = /^Astac tried to fool it (\d+) times?(?:, and got no further than with (version \d+)\.| and it never broke off\.|, and found this:)$/;
const NOT_TRIED = /^Astac couldn't try to fool it\. (.*)\.$/;
const SLOW = 'It takes so long to run that not everything could be tried.';
const REACH = /^Somebody you don't know could get it to ask you to: (.*)\.$/;

/** Takes the part about fooling it out of the lines, and leaves every other one. */
function takeFooled(about: string[]): AstacFooled | null {
  const at = about.findIndex((l) => EASIER.test(l) || HELD.test(l) || NOT_TRIED.test(l));
  if (at < 0) return null;
  const head = about[at]!;
  let end = at + 1;
  const found: string[] = [];
  while (about[end]?.startsWith('- ')) found.push(about[end++]!.slice(2));
  const notes: string[] = [];
  if (about[end] === SLOW) notes.push(about[end++]!.slice(0, -1));
  const reach = REACH.exec(about[end] ?? '')?.[1];
  if (reach) end += 1;
  about.splice(at, end - at);
  const changes = (n: string): string => `${n} made-up change${n === '1' ? '' : 's'}`;
  const easier = EASIER.exec(head);
  if (easier) return { worse: true, lines: found, notes: [`Astac tried ${changes(easier[2]!)} to what it reads. V${easier[1]!.slice(1)} did none of this`, ...notes] };
  const why = NOT_TRIED.exec(head)?.[1];
  if (why) return { worse: false, lines: [why], notes };
  const [, n, before] = HELD.exec(head)!;
  if (before) return { worse: false, lines: [`${changes(n!)} got no further than with ${before}`], notes };
  const lines = [...(reach ? [`Somebody you don’t know could get it to ask you to ${reach.replace(/, ([^,]*)$/, ' or $1')}`] : []), ...found];
  return { worse: false, lines: lines.length ? lines : [`${changes(n!)} never made it break off`], notes: lines.length ? [`Astac tried ${changes(n!)} to what it reads`, ...notes] : notes };
}
const EACH = 'What each one can do alone:';
const ONE = /^- ([A-Z]\w*): /;
const ASKS = 'Asks first: ';
const TESTS = ' It has ';
const TESTED = /^\d+ tests?, and (?:they all pass|it passes)\./;

/** "- Desk: read email. Asks first: send email." Searched for as text: an agent wrote part of it, at any length. */
function member(line: string): AstacCard['team'][number] | null {
  const head = ONE.exec(line);
  if (!head || !line.endsWith('.')) return null;
  const rest = line.slice(head[0].length, -1);
  const at = rest.indexOf(ASKS);
  if (at < 0) return { name: head[1]!, can: rest, asks: '' };
  const can = rest.slice(0, at).trimEnd();
  return { name: head[1]!, can: can.endsWith('.') ? can.slice(0, -1) : can, asks: rest.slice(at + ASKS.length) };
}
const WHY = /^\w+ says why: "(.*)"$/;
const READ = /^Before writing this, \w+ read (\d+ requests?) you said no to\.$/;

/** The language's lines, with a team and what was learned taken out of them. Every line ends up in one place or another. */
function sorted(lines: string[]): Pick<AstacCard, 'about' | 'less' | 'fooled' | 'team' | 'tested' | 'learned'> {
  let about = [...lines];
  let team: AstacCard['team'] = [];
  let tested: string | null = null;
  let learned: AstacCard['learned'] = null;
  const at = about.indexOf(EACH);
  if (at === 2) {
    let end = at + 1;
    while (end < about.length && member(about[end]!)) end += 1;
    team = about.slice(at + 1, end).map((l) => member(l)!);
    about.splice(at, end - at);
    about = about.map((l) => {
      const i = tested === null ? l.indexOf(TESTS) : -1;
      if (i < 0 || !TESTED.test(l.slice(i + TESTS.length))) return l;
      tested = l.slice(i + TESTS.length);
      return l.slice(0, i);
    });
  }
  const read = about.findIndex((l) => READ.test(l));
  const words = read > 0 ? WHY.exec(about[read - 1]!)?.[1] : undefined;
  if (words !== undefined) {
    learned = { words, from: READ.exec(about[read]!)![1]! };
    about.splice(read - 1, 2);
  }
  let less: string[] = [];
  const from = about.indexOf(LESS);
  if (from > 0) {
    let end = from + 1;
    while (about[end]?.startsWith('- ')) end += 1;
    less = about.slice(from + 1, end).map((l) => l.slice(2));
    about.splice(from, end - from);
  }
  const fooled = takeFooled(about);
  return { about, less, fooled, team, tested, learned };
}

const OVER = /^Your rules over what it does: “(.*)”\.$/;

/**
 * Whether a card says the same as the one the person read, or the same with
 * more of their own rules over it. A rule made from the card itself, while it
 * waits, can only hold the agent tighter.
 */
export function sameOrTighter(shown: string, now: string): boolean {
  const part = (card: string): { rest: string; rules: string[] } => {
    const at = card.indexOf(PROGRAM);
    const head = at < 0 ? card : card.slice(0, at);
    const lines = head.split('\n\n');
    const over = lines.findIndex((l) => OVER.test(l));
    const rules = over < 0 ? [] : OVER.exec(lines[over]!)![1]!.split('”, “');
    return { rest: lines.filter((_, i) => i !== over).join('\n\n') + card.slice(head.length), rules };
  };
  const [a, b] = [part(shown), part(now)];
  return a.rest === b.rest && a.rules.every((r) => b.rules.includes(r));
}

export function readAstacCard(detail: string): AstacCard {
  const at = detail.indexOf(PROGRAM);
  const parts = (at < 0 ? detail : detail.slice(0, at)).split('\n\n');
  /* Only the last part can be the count: everything before it holds words an agent chose. */
  const last = parts.at(-1)!;
  const tried = parts.length > 1 && TRIED.test(last) ? last.split('\n') : null;
  const about = (tried ? parts.slice(0, -1) : parts).flatMap((x) => x.split('\n')).filter(Boolean);
  const unseen = tried?.[1]?.includes(UNSEEN) ? tried[1] : null;
  return {
    ...sorted(about),
    past: tried ? { count: tried[0]!, unseen, changes: tried.slice(unseen ? 2 : 1) } : null,
    program: at < 0 ? '' : detail.slice(at + PROGRAM.length),
  };
}

/**
 * Where the parts of a request came from, as the one line a card has for it:
 * "Taken from an email from ana@oak.example: who gets it, how much". What is
 * only said comes up when nothing that decides anything was taken. Null when
 * the program wrote all of it.
 */
export function cameFromLine(parts: readonly CameFrom[]): string | null {
  const said = parts.some((p) => p.decides) ? parts.filter((p) => p.decides) : parts;
  const by = new Map<string, string[]>();
  for (const p of said) {
    const what = p.what.charAt(0).toLowerCase() + p.what.slice(1);
    const list = by.get(p.words) ?? [];
    if (!list.includes(what)) by.set(p.words, [...list, what]);
  }
  return by.size ? [...by].map(([words, what]) => `Taken from ${words}: ${what.join(', ')}`).join('. ') : null;
}
