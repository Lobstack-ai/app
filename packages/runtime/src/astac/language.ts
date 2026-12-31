/**
 * The Astac language itself: its checker and interpreter, built to WebAssembly
 * from github.com/Lobstack-ai/astac and carried in this package (wasm.ts), so
 * a program is checked and run by the same code everywhere.
 *
 * Nothing in here can touch the outside. A running program (program.ts) says
 * the one thing it wants next and waits where it is. The engine does it,
 * through the app's own tools and approvals, and hands back what came of it.
 */

import { gunzipSync } from 'node:zlib';
import type { CameFrom } from '@harness/core';
import type { DeclaredApp } from './apps.js';
import { ASTAC_WASM } from './wasm.js';

export interface Act {
  /** "mail.send" */
  do: string;
  args: unknown[];
  /** For a connected app: the same, by the app's own names. */
  with?: Record<string, unknown>;
}

/** Which part of an act the program took from something it read, and what that was. */
export type { CameFrom } from '@harness/core';

/** One thing that happened: what a program is told, and what it is started over from. */
export type Entry =
  | (Act & { ok: true; value: unknown })
  | (Act & { ok: false; error: string; rule?: string; /** False when the app closed in the middle, so nobody knows whether it happened. */ known?: false })
  | (Act & { denied: true; /** What the person said with it. Not for the program: only its question's own no is. */ why?: string })
  /** `rule`: the workspace's rule that answered, instead of a person. */
  | { ask: string; yes: boolean; rule?: string; /** What a yes would have done, when the answer was no. */ about?: string[]; /** What the person said with a no. The program gets it as text. */ why?: string }
  /** A list, answered on one card: all of it, in order. */
  | { asks: Array<Extract<Entry, { ask: string }>> }
  /** A list the app can't put on one card: they come one by one. */
  | { each: true };

export type StateFile = [path: string, text: string];

export interface Problem {
  msg: string;
  /** `astac/text` and the like when it is in something that comes with the language. */
  file?: string;
  line?: number;
  help?: string | null;
}

interface Ran {
  ok: true;
  out: string[];
  receipts: Array<{ who: string; action: string; detail: string; status: string }>;
  /** The program's own notes and records, as they stand now. */
  files: StateFile[];
}

export type Step =
  | (Ran & { state: 'do'; want: Act; words: string; permanent: boolean; agent: string | null; from: CameFrom[] })
  | (Ran & {
      state: 'ask';
      ask: string;
      /** False when the question is the language's own: an address with something private in it. */
      own: boolean;
      agent: string | null;
      /** What a yes lets it do, in words: "send money". */
      allows: string[];
      /** Exactly what a yes would do, worked out without doing it. */
      acts: Array<{ act: Act; words: string; from: CameFrom[] }>;
      /** Whether `acts` is all of it. */
      all: boolean;
      /** The limit that would stop it even after a yes. */
      stops: string | null;
    })
  | (Ran & {
      state: 'asks';
      agent: string | null;
      asks: Array<{ ask: string; allows: string[]; acts: Array<{ act: Act; words: string; from: CameFrom[] }>; all: boolean; stops: string | null }>;
    })
  | (Ran & { state: 'done'; gave: string | null })
  | (Ran & { state: 'stopped'; problem: Problem })
  | { ok: false; problems: Problem[] };

export interface AgentPowers {
  name: string;
  uses: string[];
  can: string[];
  /** Connected apps that hear what it read somewhere else. `install` puts them with `can`. */
  lookups?: string[];
  asksFirst: string[];
  sites: string[];
  /** Agents outside the program it may give a job to, by name. */
  helpers: string[];
  limit: string | null;
  team: string[];
  /** Everybody on a team and what each can do alone, the one people talk to first. Empty without a team. */
  members: Array<{ name: string; can: string[]; asksFirst: string[] }>;
  /** It reads what the person said no to, once they let it. */
  declined: boolean;
  /** Its schedule as written: "every Friday at 16:00". */
  runs: string | null;
  /** The same as five cron fields, when it is a time. */
  cron: string | null;
  tests: number;
  /** What it has to be given to start: the names its `main` takes. */
  needs: string[];
  /** What starts it, when that isn't a time. `of`: the folder, the table or the page. */
  on: { kind: 'mail' | 'file' | 'row' | 'page'; of: string } | null;
  apps: DeclaredApp[];
  /** The shared parts it's made with, "dates@1.1.0", and what each may touch. */
  packages: Array<{ name: string; uses: string[]; asksFirst: string[] }>;
}

export type Install =
  | { ok: true; agent: AgentPowers; more: string[]; /** What the version before checked first and this one doesn't. */ dropped: string[]; /** Those of them a workspace rule could keep. */ keep: Array<{ check: string; name: string; code: string }>; /** What came of trying to fool it, already said in `question`. `reach` is what a stranger gets a new agent to ask for. */ fooled: { times: number; worse: string[]; reach: string[]; cut: boolean }; new: boolean; question: string; /** The program with its packages inside it: what was checked, and what is kept. */ source: string; files: StateFile[] }
  | { ok: false; problems: Problem[] };

interface Exports {
  memory: { buffer: ArrayBuffer };
  lob_alloc(n: number): number;
  lob_free(p: number, n: number): void;
  lob_call(p: number, n: number): number;
  lob_out_len(): number;
}

/* Node has it; this package's TypeScript settings leave the browser's types, and so this one's, out. */
const { WebAssembly } = globalThis as unknown as {
  WebAssembly: { Module: new (bytes: Uint8Array) => object; Instance: new (module: object, imports: object) => { exports: unknown } };
};

let module: object | null = null;
let live: Exports | null = null;

/** The compiled language, shared with the threads programs run on. */
export function compiled(): object {
  return (module ??= new WebAssembly.Module(gunzipSync(Buffer.from(ASTAC_WASM, 'base64'))));
}

/** Only a running program asks the outside for anything, and those have their own thread. */
const NO_OUTSIDE = {
  astac: {
    outside: () => {
      throw new Error('Nothing runs for real here.');
    },
  },
};

function call(input: string): unknown {
  live ??= new WebAssembly.Instance(compiled(), NO_OUTSIDE).exports as Exports;
  const x = live;
  try {
    const bytes = Buffer.from(input, 'utf8');
    const p = x.lob_alloc(bytes.length);
    new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
    const at = x.lob_call(p, bytes.length);
    const text = Buffer.from(new Uint8Array(x.memory.buffer, at, x.lob_out_len())).toString('utf8');
    x.lob_free(p, bytes.length);
    return JSON.parse(text) as unknown;
  } catch (err) {
    // A crash leaves that copy's memory in an unknown state: the next call starts a fresh one.
    live = null;
    throw new Error(`Astac hit a problem inside itself: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Check a program, run its tests, and say what installing it would allow; with
 * `install`, the files it would be kept as. `kept`: it is an installed agent's
 * own program looked at again, so the packages it carries were let in already.
 */
export function install(input: { source: string; files: readonly StateFile[]; by: string; why: string; day: string; install?: boolean; kept?: boolean; /** How many things the person said no to `by` read first. */ read?: number }): Install {
  const r = call(`install\x01${JSON.stringify(input)}`) as Install;
  // Said wherever what it can do is said.
  return r.ok ? { ...r, agent: { ...r.agent, can: [...r.agent.can, ...(r.agent.lookups ?? [])] } } : r;
}

/** What the checker, a try-out and a program's own tests say. */
export interface Looked {
  ok: boolean;
  problems?: Array<Problem & { col?: number; end?: number }>;
  agents?: AgentPowers[];
  tests?: Array<{ name: string; ok: boolean; problem: string | { msg: string } | null }>;
  who?: string;
  out?: string[];
  receipts?: Array<{ time: string; who: string; action: string; detail: string; status: string }>;
  /** The question it stopped at, when the answers ran out. */
  waiting?: string | null;
  asker?: string | null;
  acts?: string[];
  allActs?: boolean;
  allows?: string[];
  stops?: string | null;
  stopped?: { msg: string; line?: number } | null;
  /** With `debug`: every line it went through, the functions it was in there, and what each name held. */
  trace?: { steps: Array<{ line: number; stack: string[]; vars: Array<[string, string]>; out: number; receipts: number }>; full: boolean };
}
/** Check a program, run its tests, or try it on files held in memory: nothing it does leaves here. */
export function look(mode: 'check' | 'run' | 'debug' | 'test', source: string, on: { answers?: string; day?: string; time?: string; files?: readonly StateFile[] } = {}): Looked {
  return call([mode, source, on.answers ?? '', on.day ?? '', on.time ?? '', '', ...(on.files ?? []).map(([p, t]) => `${p}\x02${t}`)].join('\x01')) as Looked;
}

/** The language in one page, written for a model, and how to use the packages among `files`. Or how to write a workspace's rules. */
export function guide(of: 'language' | 'rules' = 'language', files: readonly StateFile[] = []): string {
  return (call(['guide', of === 'rules' ? 'rules' : '', '', '', '', '', ...files.filter(([p]) => p.startsWith(PACKAGES)).map(([p, t]) => `${p}\x02${t}`)].join('\x01')) as { guide: string }).guide;
}

/** Where a workspace keeps the packages its agents can use. */
export const PACKAGES = '.astac/packages/';
/** Whether a file is something a program imports by name: a part that comes with Astac, or a package. Its lines aren't the program's lines. */
export const byName = (file: string | undefined): boolean => file !== undefined && (file.startsWith('astac/') || /@\d+\.\d+\.\d+$/.test(file));

/** One of a workspace's rules, as the language reads it. */
export interface RuleWords {
  name: string;
  /** "send email" */
  about: string;
  /** "mail", or an app's name when `app`. */
  cap: string;
  app: boolean;
  action: string | null;
  /** When it refuses and when it has the person asked, in the rule's own words. "always" for always. */
  refuse: string[];
  ask: string[];
  /** The rule as written. */
  code: string;
  /** Each line in plain words, worked out from the code. Null when they can't say it exactly. */
  lines: Array<{ refuse: boolean; words: string | null; code: string }>;
}
/** Something an agent did or is about to do, by whom and when. */
export type JudgedAct = Act & { who: string; day: string; time: string };
export type RuleSaid = { say: 'fine' } | { say: 'ask'; rule: string } | { say: 'refuse'; rule: string; broken: boolean; why: string };

/** Read a workspace's rules, and say what they make of each of these. */
export function readRules(source: string, acts: readonly JudgedAct[] = []): { ok: true; rules: RuleWords[]; said: RuleSaid[] } | { ok: false; problems: Problem[] } {
  return call(`rules\x01${JSON.stringify({ source, acts })}`) as ReturnType<typeof readRules>;
}

/** Problems as a person or a model reads them. */
export function problemText(problems: readonly Problem[]): string {
  return problems.map((p) => `${p.line ? (byName(p.file) ? `In ${p.file}, line ${p.line}: ` : `Line ${p.line}: `) : ''}${p.msg}${p.help ? ` ${p.help}` : ''}`).join('\n');
}
