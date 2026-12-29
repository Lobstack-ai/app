/**
 * Lobstack Code's own reading and writing (server/src/codeService.ts). Owner
 * only: it changes files in the person's project folders and runs git there.
 */
import type { Bot } from './domain.js';

/** A project, or an agent's own working copy of it from one conversation. */
export interface CodePlace {
  repoId: string;
  threadId?: string;
}

export interface CodeRoot {
  /** The folder on this computer. */
  root: string;
  sep: string;
  name: string;
  /** Lobstack's own copy of a repository, not a folder of the person's. */
  copy: boolean;
  /** An agent's working copy: its branch stays as it is. */
  agent: boolean;
  /** Whether git keeps its history yet. */
  tracked: boolean;
}

export interface CodeEntry {
  name: string;
  /** From the project folder, with `/` between. */
  path: string;
  kind: 'folder' | 'file';
  /** Git leaves it out (.gitignore). */
  ignored: boolean;
}

export interface CodeText {
  path: string;
  /** Null when it can't be edited as text; `why` says so. */
  text: string | null;
  why: 'binary' | 'big' | 'encoding' | null;
  size: number;
  /** What was read. Handed back with a save, so a file somebody else changed is never written over. */
  hash: string;
  bom: boolean;
}

export interface CodeStamp {
  path: string;
  hash: string;
}

export type CodeSaved = { ok: true; hash: string } | { ok: false; why: 'changed' | 'gone' | 'there' };

export interface CodeQuery {
  text: string;
  regex?: boolean;
  matchCase?: boolean;
  word?: boolean;
  /** Only files whose path has this in it, or ends in it: `src/`, `.ts`. */
  within?: string;
}
export interface CodeHit {
  path: string;
  /** From 1. */
  line: number;
  /** From 0, in the line as shown. */
  at: number;
  length: number;
  text: string;
}
export interface CodeFound {
  hits: CodeHit[];
  files: number;
  truncated: boolean;
}

export type CodeMark = 'M' | 'A' | 'D' | 'R' | 'U' | '!';
export interface CodeChanged {
  path: string;
  /** Before it was renamed. */
  from: string | null;
  /** In the next commit. */
  staged: CodeMark | null;
  /** On disk and not in the next commit. `U` is new to git, `!` still has to be settled after a merge. */
  unstaged: CodeMark | null;
}
export interface CodeStatus {
  /** Null when the folder isn't on a branch. */
  branch: string | null;
  head: string | null;
  upstream: string | null;
  /** Commits here that the remote doesn't have, and the other way, as of the last check. */
  ahead: number;
  behind: number;
  /** Where Push sends it: "GitHub", "gitlab.com", or the folder it is in. Null with no remote. */
  remote: string | null;
  remotePath: string | null;
  merging: boolean;
  files: CodeChanged[];
  truncated: boolean;
  /** When this computer last asked the remote. */
  checkedAt: string | null;
  /** No git here yet: everything above is empty, and `code.track` starts it. */
  untracked?: true;
}
export interface CodeBranch {
  name: string;
  current: boolean;
  /** Only on the remote so far. */
  remote: boolean;
  /** An agent's, from a conversation. */
  threadId: string | null;
  date: string;
  subject: string;
  /** Changes left on it, put back when it is opened again. */
  waiting: boolean;
}
export interface CodeCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
  /** Not on the remote yet. */
  local: boolean;
  files: string[];
}
/** What a pull did. A clash changed nothing: it says which files, and waits to be told how. */
export type CodePulled = { did: 'nothing' } | { did: 'pulled'; commits: number } | { did: 'clash'; files: string[]; from: string; who: string; yours: string; theirs: string } | { did: 'settle'; files: string[] };

/** A project as the list to open one from shows it. */
export interface CodeProject {
  repoId: string;
  name: string;
  /** Where it is, short: `~/Code/garden`. */
  path: string;
  root: string;
  tracked: boolean;
  branch: string | null;
  /** On GitHub: `acme/garden`. */
  github: string | null;
  /** When it can't be opened: its folder went away. */
  problem: string | null;
}

/** The GitHub account connected to Lobstack, and what it can see. */
export interface CodeGitHub {
  login: string | null;
  repos: CodeGitHubRepo[];
}
export interface CodeGitHubRepo {
  /** `acme/garden` */
  name: string;
  about: string;
  private: boolean;
  updatedAt: string;
  url: string;
  /** Already on this computer. */
  repoId: string | null;
}

export interface CodePull {
  number: number;
  title: string;
  url: string;
  into: string;
  state: 'open' | 'merged' | 'closed';
  checks: 'none' | 'running' | 'passed' | 'failed';
}

/** One file a coding agent changed in its own copy, waiting for a yes to go into the project. */
export interface CodeProposal {
  path: string;
  /** Null: a new file. */
  before: string | null;
  /** Null: it deletes the file. */
  after: string | null;
  /** Not text: only that it changed can be shown. */
  binary: boolean;
  /** What a yes is for. Handed back with it, so a change made meanwhile isn't slipped in. */
  id: string;
}
/** A conversation with a coding agent about this project. */
export interface CodeSessionRow {
  threadId: string;
  botId: string;
  title: string;
  at: string;
  /** Lines you said yes to. */
  added: number;
  removed: number;
}

/* ---------------- Astac, tried without doing anything ---------------- */

export interface AstacProblem {
  line: number;
  col: number;
  end: number;
  msg: string;
  help: string | null;
}
export interface AstacAgentWords {
  name: string;
  uses: string[];
  can: string[];
  asksFirst: string[];
  builds: string[];
  sites: string[];
  limit: string | null;
  runs: string | null;
  cron: string | null;
  tests: number;
  needs: string[];
}
export interface AstacChecked {
  ok: boolean;
  problems: AstacProblem[];
  agents: AstacAgentWords[];
}
export interface AstacReceipt {
  time: string;
  who: string;
  action: string;
  detail: string;
  status: string;
}
/** A try-out on a copy of the project's files, held in memory. Nothing is paid, sent or saved. */
export interface AstacTried extends AstacChecked {
  who: string;
  out: string[];
  receipts: AstacReceipt[];
  /** What it stopped to ask, or null when it ran to its end. */
  ask: { question: string; who: string; acts: string[]; all: boolean; allows: string[]; stops: string | null } | null;
  stopped: { msg: string; line: number } | null;
  /** Only when it was tried with `trace`: every line, in order. `full`: it went on for longer than was kept. */
  trace?: { steps: AstacStep[]; full: boolean };
}

/* ------------------------ running and debugging ------------------------ */

/** A way to run something in a project: the file in front, or what the project itself says it does. */
export interface CodeWay {
  id: string;
  /** "Run total.py", "npm run dev". */
  label: string;
  /** What runs it, or the command behind it. */
  note: string;
  kind: 'file' | 'script' | 'test';
  /** Whether it can be stopped at a line and looked into. */
  debug: boolean;
  /** What this computer doesn't have that it needs, in words. */
  missing: string | null;
}
/** A line to stop at. `path` is from the project's folder. */
export interface CodeStop {
  path: string;
  line: number;
}
export interface CodeFrame {
  id: string;
  name: string;
  /** Null when it is in something that isn't part of the project. */
  path: string | null;
  line: number;
}
export interface CodeVar {
  name: string;
  value: string;
  /** What to ask for to see inside it. */
  ref: string | null;
  /** Where the name lives: here, around here, or the whole file. */
  group: 'here' | 'around' | 'file';
}
/** What a program being debugged is doing. `runId` is its terminal's. */
export type CodeDebugState =
  | { runId: string; state: 'running' | 'ended' }
  | { runId: string; state: 'paused'; why: 'start' | 'line' | 'step' | 'error' | 'asked'; text: string | null; frames: CodeFrame[] };
export type CodeStepKind = 'go' | 'over' | 'into' | 'out' | 'pause';
/** One line a try-out ran: where it was, the functions it was in (outermost first), and the values it had there. */
export interface AstacStep {
  line: number;
  stack: string[];
  vars: Array<[name: string, value: string]>;
  /** How much had been printed and done by then. */
  out: number;
  receipts: number;
}
export interface AstacTested {
  tests: Array<{ name: string; ok: boolean; problem: string | null }>;
  checked: AstacChecked;
}
/** What installing a program would allow, written by the language from the program itself. */
export interface AstacInstall {
  agent: AstacAgentWords;
  /** What it couldn't do in the version you have. */
  more: string[];
  fresh: boolean;
}

/** A premium package, looked at or installed. `locked`: what is missing before lobstack.ai hands it over. */
export interface PremiumLook {
  locked: 'login' | 'team' | null;
  says: string | null;
  install: AstacInstall | null;
  bot: Bot | null;
  /** Parts to use in your own programs, instead of an agent. */
  library: { file: string; text: string } | null;
}

/* ---------------- packages ---------------- */

export type CodeLang = 'TypeScript' | 'Python' | 'Rust' | 'Go';
export interface CodePackage {
  name: string;
  about: string;
  version: string;
  lang: CodeLang;
}
