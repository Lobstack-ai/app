/**
 * Running and debugging what is in a project (Lobstack Code's Run and Debug).
 *
 * It runs as the person, in the project's own folder, in a real terminal: what
 * it asks for can be typed, and what it prints looks the way it always does.
 * Several can run beside each other, as a server and a script do. Starting one
 * again stops the one before, and clears away those that have ended.
 */

import { join } from 'node:path';
import { ErrorCodes, ProtocolError, type CodeDebugState, type CodePlace, type CodeStepKind, type CodeStop, type CodeVar, type CodeWay, type TerminalInfo } from '@harness/core';
import { placeOf } from './codeService.js';
import { waysIn } from './codeWays.js';
import { freePort, NodeDebug, within, type Debuggee, type Told } from './debugNode.js';
import { PythonDebug } from './debugPython.js';
import type { ChangesDeps } from './changes.js';
import type { TerminalHub } from './terminal.js';

const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const clash = (m: string): ProtocolError => new ProtocolError(ErrorCodes.CONFLICT, m);
const MAX_STOPS = 500;
/** What Node says about being debugged. It isn't the program talking. */
const NODE_SAYS = /(?:Debugger listening on ws:\/\/\S+|For help, see: https:\/\/nodejs\.org\/\S+|Debugger attached\.|Waiting for the debugger to disconnect\.\.\.)(?:\x1b\[K)?\r?\n/g;

export interface RunDeps {
  changes: ChangesDeps;
  terminal: TerminalHub;
  /** Where the Python helper is kept. */
  dir: string;
  tell: (s: CodeDebugState) => void;
}
interface Running {
  /** Which project, and what runs there. */
  place: string;
  what: string;
  debug: Debuggee | null;
}
/** By run. The terminals themselves are the hub's, and end with it. */
const runs = new Map<string, Running>();

const stopsOf = (list: unknown): CodeStop[] => (Array.isArray(list) ? (list as CodeStop[]) : []).filter((s) => typeof s?.path === 'string' && Number.isInteger(s.line) && s.line > 0 && !/(^|[\\/])\.\.([\\/]|$)/.test(s.path)).slice(0, MAX_STOPS).map((s) => ({ path: s.path, line: s.line }));

export async function waysOf(deps: ChangesDeps, p: CodePlace & { path?: string }): Promise<{ ways: CodeWay[] }> {
  const { root } = placeOf(deps, p);
  return { ways: (await waysIn(root, p.path)).launches.map((l) => l.way) };
}

export async function runIn(deps: RunDeps, p: CodePlace & { way: string; path?: string; debug?: boolean; stops?: CodeStop[]; cols?: number; rows?: number }): Promise<{ run: TerminalInfo }> {
  const { terminal } = deps;
  if (!terminal.available()) throw clash('This build can’t run programs: its terminal did not load.');
  const { root } = placeOf(deps.changes, p);
  const { launches, env } = await waysIn(root, p.path);
  const it = launches.find((l) => l.way.id === p.way);
  if (!it) throw bad('There is nothing here to run that way any more.');
  if (it.way.missing || !it.exec) throw clash(it.way.missing ?? 'That can’t run here.');
  if (p.debug && !it.debug) throw clash('Debug works for Astac, JavaScript, TypeScript and Python files.');

  const place = `${p.repoId}:${p.threadId ?? ''}`;
  const what = `${it.way.id}:${it.way.kind === 'file' ? p.path : ''}`;
  const live = new Set(terminal.list().filter((t) => !t.exited).map((t) => t.terminalId));
  for (const [id, r] of runs) {
    if (r.place !== place || (r.what !== what && live.has(id))) continue;
    runs.delete(id);
    r.debug?.end();
    await terminal.close(id);
  }

  let program = it.exec;
  let joins: ((alive: () => boolean, tell: (s: Told) => void) => Promise<Debuggee>) | null = null;
  const stops = stopsOf(p.stops);
  if (p.debug && it.debug?.kind === 'node') {
    const port = await freePort();
    // The address stays off the screen: the program's own output is what is there to read.
    program = { file: it.debug.file, args: [`--inspect-brk=127.0.0.1:${port}`, '--inspect-publish-uid=http', ...it.debug.before, it.debug.program], cwd: it.debug.cwd };
    joins = (alive, tell) => NodeDebug.join(port, root, stops, tell, alive);
  } else if (p.debug && it.debug) {
    const python = await PythonDebug.open(join(deps.dir, 'debug'));
    program = { file: it.debug.file, args: python.args(root, it.debug.program), cwd: it.debug.cwd };
    joins = (alive, tell) => python.join(stops, tell, (full) => within(root, full), alive);
  }

  let run: TerminalInfo;
  try {
    run = terminal.open({
      cwd: program.cwd,
      title: it.way.label,
      threadId: p.threadId ?? null,
      ...(p.cols !== undefined ? { cols: p.cols } : {}),
      ...(p.rows !== undefined ? { rows: p.rows } : {}),
      program: { file: program.file, args: program.args, env, run: { repoId: p.repoId, way: it.way.id, label: it.way.label, path: it.way.kind === 'file' ? (p.path ?? null) : null, debug: joins !== null }, ...(it.debug?.kind === 'node' && joins ? { hide: NODE_SAYS } : {}) },
    });
  } catch (err) {
    throw clash(err instanceof Error ? err.message : String(err));
  }
  const runId = run.terminalId;
  const me: Running = { place, what, debug: null };
  runs.set(runId, me);
  if (joins) {
    const tell = (s: Told): void => deps.tell({ runId, ...s } as CodeDebugState);
    try {
      me.debug = await joins(() => !run.exited, tell);
    } catch (err) {
      await terminal.stop(runId);
      // It printed why: that is worth more than anything this could say.
      if (!run.exited) throw clash(err instanceof Error ? err.message : String(err));
      tell({ state: 'ended' });
    }
  }
  return { run };
}

const debuggee = (runId: string): Debuggee => {
  const d = runs.get(runId)?.debug;
  if (!d) throw clash('That program isn’t being debugged any more.');
  return d;
};
const ok = { ok: true } as const;
const plainly = (err: unknown): never => {
  throw err instanceof ProtocolError ? err : clash(err instanceof Error ? err.message : String(err));
};

export async function stopRun(deps: RunDeps, p: { runId: string }): Promise<typeof ok> {
  const r = runs.get(p.runId);
  if (r) {
    r.debug?.end();
    r.debug = null;
    await deps.terminal.stop(p.runId);
  }
  return ok;
}
export async function stepRun(p: { runId: string; do: CodeStepKind }): Promise<typeof ok> {
  if (!['go', 'over', 'into', 'out', 'pause'].includes(p.do)) throw bad('That isn’t a step.');
  await debuggee(p.runId).step(p.do).catch(plainly);
  return ok;
}
export async function stopsRun(p: { runId: string; stops: CodeStop[] }): Promise<typeof ok> {
  await debuggee(p.runId).stops(stopsOf(p.stops)).catch(plainly);
  return ok;
}
export const varsRun = async (p: { runId: string; frame: string; ref?: string }): Promise<{ vars: CodeVar[] }> => ({ vars: await debuggee(p.runId).vars(String(p.frame), p.ref === undefined ? undefined : String(p.ref)).catch(plainly) });
export async function sayRun(p: { runId: string; frame: string; text: string }): Promise<{ value: string; ref: string | null; bad: boolean }> {
  if (typeof p.text !== 'string' || !p.text.trim() || p.text.length > 4_000) throw bad('Write something to work out.');
  return debuggee(p.runId).say(String(p.frame), p.text).catch(plainly);
}
