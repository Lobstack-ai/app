import type { Id } from './domain.js';

/** One terminal tab: a shell the person opened, in a bot's working copy or at home. */
export interface TerminalInfo {
  terminalId: string;
  title: string;
  cwd: string;
  shell: string;
  botId: Id | null;
  threadId: Id | null;
  createdAt: string;
  exited: boolean;
  exitCode: number | null;
  /** Opened by Lobstack to run an agent program's sign-in: the window brings the panel up on it, so the person sees the login. */
  signIn?: boolean;
  /** A program Lobstack Code is running, not a shell: it is shown there and nowhere else. */
  run?: { repoId: Id; way: string; label: string; path: string | null; debug: boolean };
}

/** One `shell` command a bot ran, as the Bots tab shows it. */
export interface BotShellEntry {
  id: string;
  botId: Id;
  botName: string;
  threadId: Id;
  command: string;
  cwd: string;
  startedAt: string;
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  done: boolean;
}

/** The live feed of bots' commands: a start, its output as it prints, its end. */
export type BotShellEvent =
  | { kind: 'start'; entry: BotShellEntry }
  | { kind: 'data'; id: string; chunk: string }
  | { kind: 'end'; id: string; exitCode: number | null; timedOut: boolean };
