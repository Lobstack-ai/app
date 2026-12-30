/**
 * Stop a terminal's whole process tree: its shell and everything started in
 * it, however deep.
 *
 * WHY. A sign-in typed into a terminal (`claude auth login`, run by the
 * adapter's node.exe, which starts claude.exe) kept running after its
 * terminal was closed or replaced by a second Sign in press (PR #355's
 * Windows runs, in PowerShell 7 and 5.1). node-pty's own kill stops the shell
 * and, on Windows, whatever it can still list as attached to the console;
 * that list is read in a worker while the console is already being torn
 * down, so the login two levels below the shell was missed. A login left
 * running keeps its sign-in port and its browser wait, and the next press
 * starts a second one beside it.
 *
 * So the tree is stopped by the shell's own pid, before node-pty lets go of
 * the console:
 *
 *  - Windows: `taskkill /pid <shell> /T /F`, which walks the parent-child
 *    tree from that pid. (A job object would hold the tree from the start,
 *    but Node has no way to make one without a native module.)
 *  - macOS and Linux: node-pty starts the shell as a session leader, and a
 *    shell with job control puts each command it runs into a process group
 *    of its own. So every process group found under the shell is signalled,
 *    plus every process in the tree, in case one left its group: SIGHUP
 *    first, as a closing terminal does, then SIGKILL for whatever is still
 *    there a moment later.
 *
 * Never throws, and resolves once the tree is gone or the attempt is over.
 */

import { execFile, spawn } from 'node:child_process';

/** How long taskkill, or `ps`, is given before the attempt is called done. */
const TOOL_TIMEOUT_MS = 5_000;
/** Between the hang-up and the kill, on macOS and Linux. */
const HANGUP_GRACE_MS = 250;

export interface ProcessRow {
  pid: number;
  ppid: number;
  pgid: number;
}

/** `ps -A -o pid=,ppid=,pgid=` read into rows. */
export function parsePs(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split('\n')) {
    const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(pid) && Number.isInteger(ppid) && Number.isInteger(pgid) && pid! > 0) rows.push({ pid: pid!, ppid: ppid!, pgid: pgid! });
  }
  return rows;
}

/**
 * What to signal for the tree under `root`: every process in it, and every
 * process group any of them is in -- never this process's own group, nor
 * init's.
 */
export function treeTargets(rows: readonly ProcessRow[], root: number, self = process.pid): { pids: number[]; groups: number[] } {
  const children = new Map<number, number[]>();
  for (const r of rows) {
    const list = children.get(r.ppid);
    if (list) list.push(r.pid);
    else children.set(r.ppid, [r.pid]);
  }
  const inTree = new Set<number>([root]);
  const queue = [root];
  while (queue.length) {
    for (const c of children.get(queue.shift()!) ?? []) {
      if (inTree.has(c) || c === self) continue;
      inTree.add(c);
      queue.push(c);
    }
  }
  const ownGroup = rows.find((r) => r.pid === self)?.pgid;
  const groups = new Set<number>();
  for (const r of rows) if (inTree.has(r.pid) && r.pgid > 1 && r.pgid !== ownGroup) groups.add(r.pgid);
  // The shell leads its own session, so its group is its pid even if `ps` missed it.
  if (root > 1 && root !== ownGroup) groups.add(root);
  return { pids: [...inTree].filter((p) => p > 1 && p !== self), groups: [...groups] };
}

export interface TreeKillDeps {
  platform?: NodeJS.Platform;
  /** `ps -A -o pid=,ppid=,pgid=`; empty when it can't be read. */
  ps?: () => Promise<string>;
  /** Runs taskkill; resolves when it is done or given up on. */
  taskkill?: (pid: number) => Promise<void>;
  signal?: (target: number, sig: NodeJS.Signals | 0) => boolean;
  sleep?: (ms: number) => Promise<void>;
}

const readPs = (): Promise<string> =>
  new Promise((resolve) => {
    execFile('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8', timeout: TOOL_TIMEOUT_MS }, (err, out) => resolve(err ? '' : out));
  });

const runTaskkill = (pid: number): Promise<void> =>
  new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, TOOL_TIMEOUT_MS);
    try {
      const child = spawn('taskkill.exe', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      child.once('exit', finish);
      child.once('error', finish);
    } catch {
      finish();
    }
  });

/** process.kill that says whether the target was there instead of throwing. */
const sendSignal = (target: number, sig: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(target, sig);
    return true;
  } catch {
    return false;
  }
};

export async function killProcessTree(pid: number, deps: TreeKillDeps = {}): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
  const platform = deps.platform ?? process.platform;
  try {
    if (platform === 'win32') {
      await (deps.taskkill ?? runTaskkill)(pid);
      return;
    }
    const signal = deps.signal ?? sendSignal;
    const { pids, groups } = treeTargets(parsePs(await (deps.ps ?? readPs)()), pid);
    const hit = (sig: NodeJS.Signals): void => {
      for (const g of groups) signal(-g, sig);
      for (const p of pids) signal(p, sig);
    };
    hit('SIGHUP');
    await (deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(HANGUP_GRACE_MS);
    if (groups.some((g) => signal(-g, 0)) || pids.some((p) => signal(p, 0))) hit('SIGKILL');
  } catch {
    /* nothing better to try: the caller still kills the shell it holds */
  }
}
