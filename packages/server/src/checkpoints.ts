import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { RunUndoPlan, RunUndoResult } from '@harness/core';
import { git, type GitResult } from './git.js';

/**
 * Undo for the files an agent changed (Hermes Agent's checkpoints, done our way).
 *
 * WHAT IT IS
 *
 * Before an agent's first file-changing call in a run -- `shell`,
 * `edit_file`, `write_file`, all of which work in the thread's working copy
 * of a repository -- the working copy is snapshotted into a hidden git store
 * beside the workspace's database. When the run ends it is snapshotted again.
 * The two snapshots are exactly what that run changed, and "Undo changes" on
 * the finished run puts those files back.
 *
 * It is not a tool. The model never sees it, cannot call it and cannot turn
 * it off: undo that the thing being undone controls is not undo.
 *
 * WHAT UNDO TOUCHES, AND WHAT IT LEAVES ALONE
 *
 * - Only the files that run changed. Later runs' changes to other files stay.
 * - A file changed again since the run ended (by a person, or another run) is
 *   left as it is and listed: putting it back would throw away work that is
 *   not this run's. The person decides about those.
 * - Files the repository ignores (.gitignore: node_modules, build output,
 *   .env) are never snapshotted, so never restored either.
 * - Commits the agent made stay. Undo restores files, not history; the card
 *   says so when the branch moved.
 * - Undo is itself snapshotted first, so nothing it overwrites is lost.
 *
 * WHERE IT LIVES
 *
 * One store per workspace (`<workspace>/checkpoints`), one shadow index per
 * working copy, git objects shared, so a run that changed one line of a big
 * repository costs one blob. A run's snapshots are refs under
 * `refs/lobstack/runs/<runId>/`, and are removed after seven days.
 *
 * WHEN IT CANNOT
 *
 * No git, a working copy too big to snapshot in time, a full disk: the
 * agent's call goes ahead exactly as before, and the run simply has no Undo.
 * A snapshot never blocks or fails the work it protects.
 */

/** `none`: nothing recorded, or the run changed no files. `undone`: already put back. */
export type UndoPlan = RunUndoPlan;
export type UndoResult = RunUndoResult;

const KEEP_DAYS = 7;
const SNAPSHOT_TIMEOUT_MS = 60_000;
const AUTHOR = {
  GIT_AUTHOR_NAME: 'Lobstack',
  GIT_AUTHOR_EMAIL: 'checkpoints@lobstack.local',
  GIT_COMMITTER_NAME: 'Lobstack',
  GIT_COMMITTER_EMAIL: 'checkpoints@lobstack.local',
};

/** Recorded in the "before" snapshot, so a restart still knows where the run worked. */
interface RunMeta {
  worktree: string;
  head: string | null;
  /** On the "undone" snapshot: how many files were put back. */
  back?: number;
}

const refSafe = (runId: string): string => runId.replace(/[^A-Za-z0-9_-]/g, '_');

export class Checkpoints {
  private readonly store: string;
  private ready: Promise<boolean> | null = null;
  /** Runs whose "before" is taken (or being taken), so the second call in a run costs nothing. */
  private readonly begun = new Map<string, Promise<boolean>>();
  private readonly sealing = new Map<string, Promise<void>>();
  /** One git operation per working copy at a time: they share its shadow index. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(dir: string, private readonly now: () => number = Date.now) {
    this.store = dir;
  }

  /* -------------------------------------------------------------- */
  /* Recording                                                       */
  /* -------------------------------------------------------------- */

  /**
   * Snapshot `worktree` before `runId` changes it. Idempotent per run; never
   * throws. Resolves false when no snapshot could be taken.
   */
  begin(runId: string, worktree: string): Promise<boolean> {
    const had = this.begun.get(runId);
    if (had) return had;
    const p = this.withLock(worktree, async () => {
      if (!(await this.init())) return false;
      const head = await this.headOf(worktree);
      const meta: RunMeta = { worktree, head };
      const commit = await this.snapshot(worktree, JSON.stringify(meta));
      if (!commit) return false;
      return this.ok(await this.g(['update-ref', this.ref(runId, 'before'), commit]));
    }).catch(() => false);
    this.begun.set(runId, p);
    return p;
  }

  /**
   * Snapshot the working copy again as the run ends. A run that changed
   * nothing keeps no snapshots. Never throws.
   */
  seal(runId: string): Promise<void> {
    const begun = this.begun.get(runId);
    if (!begun) return Promise.resolve();
    const p = (async () => {
      if (!(await begun)) return;
      const meta = await this.meta(runId);
      if (!meta) return;
      await this.withLock(meta.worktree, async () => {
        const after = await this.snapshot(meta.worktree, JSON.stringify({ ...meta, head: await this.headOf(meta.worktree) }));
        if (!after) return;
        await this.g(['update-ref', this.ref(runId, 'after'), after]);
        if ((await this.changes(runId)).length === 0) await this.forget(runId);
      });
    })()
      .catch(() => undefined)
      .finally(() => this.begun.delete(runId));
    this.sealing.set(runId, p);
    void p.finally(() => this.sealing.delete(runId));
    return p;
  }

  /* -------------------------------------------------------------- */
  /* Undo                                                            */
  /* -------------------------------------------------------------- */

  async plan(runId: string): Promise<UndoPlan> {
    await this.sealing.get(runId);
    const none: UndoPlan = { state: 'none', files: [], changedSince: [], committed: false };
    if (!existsSync(join(this.store, 'HEAD')) || !(await this.init())) return none;
    if (await this.exists(this.ref(runId, 'undone'))) {
      const back = (await this.metaOf(this.ref(runId, 'undone')))?.back;
      return { ...none, state: 'undone', ...(back !== undefined ? { back } : {}) };
    }
    if (!(await this.exists(this.ref(runId, 'after')))) return none;
    const meta = await this.meta(runId);
    if (!meta || !existsSync(meta.worktree)) return none;
    const files = await this.changes(runId);
    if (files.length === 0) return none;
    const changedSince = await this.withLock(meta.worktree, () => this.changedSince(runId, meta.worktree, files.map((f) => f.path)));
    const afterHead = (await this.metaOf(this.ref(runId, 'after')))?.head ?? null;
    return { state: 'available', files, changedSince, committed: !!afterHead && afterHead !== meta.head };
  }

  /**
   * Put the run's files back. Files changed since it ended are left and
   * returned as `skipped`, unless the person named them in `only`. A file the
   * run made goes to the Trash when `toss` is given.
   */
  async undo(runId: string, { only, toss }: { only?: readonly string[] | undefined; toss?: ((path: string) => Promise<unknown>) | undefined } = {}): Promise<UndoResult> {
    const plan = await this.plan(runId);
    if (plan.state !== 'available') throw new Error(plan.state === 'undone' ? 'These changes were already undone.' : 'There is nothing to undo for this run.');
    const meta = (await this.meta(runId))!;
    return this.withLock(meta.worktree, async () => {
      const wanted = only ? new Set(only) : null;
      const skip = new Set(plan.changedSince);
      const todo = plan.files.filter((f) => (wanted ? wanted.has(f.path) : !skip.has(f.path)));
      if (wanted && todo.length === 0) throw new Error('Pick something to put back.');
      // Undo is undoable: what it is about to overwrite is kept first.
      const now = await this.snapshot(meta.worktree, JSON.stringify({ ...meta, undo: runId, back: todo.length }));
      if (!now) throw new Error('Could not save the current files before undoing, so nothing was changed.');
      const back = todo.filter((f) => f.change !== 'added').map((f) => f.path);
      for (let i = 0; i < back.length; i += 200) {
        const r = await this.g(['--work-tree', meta.worktree, 'checkout', this.ref(runId, 'before'), '--', ...back.slice(i, i + 200)], meta.worktree);
        if (!this.ok(r)) throw new Error(`Could not put the files back: ${r.stderr.trim().split('\n')[0] ?? 'git refused'}`);
      }
      const root = realpathSync(meta.worktree);
      for (const f of todo.filter((x) => x.change === 'added')) {
        const abs = join(root, ...f.path.split('/'));
        const rel = relative(root, abs);
        if (rel === '' || rel.startsWith('..') || rel.split(sep)[0] === '.git') continue;
        try {
          if (!lstatSync(abs).isFile() && !lstatSync(abs).isSymbolicLink()) continue;
        } catch {
          continue; // already gone
        }
        if (toss) await toss(abs);
        else rmSync(abs);
      }
      await this.g(['update-ref', this.ref(runId, 'undone'), now]);
      return { restored: todo.map((f) => f.path), skipped: wanted ? [] : plan.changedSince };
    });
  }

  /** Take an undo back: the run's own files as they were just before it. */
  async redo(runId: string): Promise<number> {
    await this.init();
    const meta = await this.metaOf(this.ref(runId, 'undone'));
    if (!meta || !existsSync(meta.worktree)) throw new Error('There is nothing to take back here.');
    return this.withLock(meta.worktree, async () => {
      const add = await this.g(['--work-tree', meta.worktree, 'add', '--all', '.'], meta.worktree, SNAPSHOT_TIMEOUT_MS);
      const tree = this.ok(add) ? await this.g(['write-tree'], meta.worktree) : add;
      if (!this.ok(tree)) throw new Error('Could not read the files, so nothing was changed.');
      const own = new Set((await this.changes(runId)).map((f) => f.path));
      const went = (await this.diff(tree.stdout.trim(), this.ref(runId, 'undone'))).filter((f) => own.has(f.path));
      const back = went.filter((f) => f.change !== 'deleted').map((f) => f.path);
      for (let i = 0; i < back.length; i += 200) {
        const r = await this.g(['--work-tree', meta.worktree, 'checkout', this.ref(runId, 'undone'), '--', ...back.slice(i, i + 200)], meta.worktree);
        if (!this.ok(r)) throw new Error(`Could not put the files back: ${r.stderr.trim().split('\n')[0] ?? 'git refused'}`);
      }
      const root = realpathSync(meta.worktree);
      for (const f of went.filter((x) => x.change === 'deleted')) rmSync(join(root, ...f.path.split('/')), { force: true });
      await this.g(['update-ref', '-d', this.ref(runId, 'undone')]);
      return went.length;
    });
  }

  /** Drop runs older than seven days, and the objects only they held. Never throws. */
  async prune(): Promise<number> {
    try {
      if (!existsSync(join(this.store, 'HEAD'))) return 0; // never used: no git to run
      if (!(await this.init())) return 0;
      const r = await this.g(['for-each-ref', '--format=%(refname) %(committerdate:unix)', 'refs/lobstack/runs/']);
      const cutoff = Math.floor(this.now() / 1000) - KEEP_DAYS * 86_400;
      let dropped = 0;
      for (const line of r.stdout.split('\n')) {
        const [ref, when] = line.trim().split(' ');
        if (!ref || Number(when) >= cutoff) continue;
        await this.g(['update-ref', '-d', ref]);
        dropped += 1;
      }
      if (dropped > 0) await this.g(['gc', '--prune=now', '--quiet'], undefined, 300_000);
      return dropped;
    } catch {
      return 0;
    }
  }

  /* -------------------------------------------------------------- */
  /* Git                                                             */
  /* -------------------------------------------------------------- */

  private ref(runId: string, which: 'before' | 'after' | 'undone'): string {
    return `refs/lobstack/runs/${refSafe(runId)}/${which}`;
  }

  private init(): Promise<boolean> {
    this.ready ??= (async () => {
      mkdirSync(join(this.store, 'indexes'), { recursive: true });
      if (!existsSync(join(this.store, 'HEAD'))) {
        if (!this.ok(await git(['init', '--bare', '--quiet', this.store]))) return false;
      }
      // Used with --work-tree, which a bare repository refuses; and never auto-gc mid-run.
      await this.g(['config', 'core.bare', 'false']);
      await this.g(['config', 'gc.auto', '0']);
      await this.g(['config', 'core.autocrlf', 'false']);
      return true;
    })().catch(() => {
      this.ready = null;
      return false;
    });
    return this.ready;
  }

  /** git against the store; with a working copy, its own shadow index. */
  private g(args: string[], worktree?: string, timeoutMs = 30_000): Promise<GitResult> {
    return git(['--git-dir', this.store, ...args], {
      // Paths ('.', the files to put back) are read relative to the working copy.
      ...(worktree ? { cwd: worktree } : {}),
      timeoutMs,
      env: {
        ...AUTHOR,
        GIT_LITERAL_PATHSPECS: '1',
        ...(worktree ? { GIT_INDEX_FILE: this.indexFor(worktree) } : {}),
      },
    });
  }

  private indexFor(worktree: string): string {
    let real = worktree;
    try {
      real = realpathSync(worktree);
    } catch {
      /* gone: the name is still a stable key */
    }
    return join(this.store, 'indexes', createHash('sha256').update(real).digest('hex').slice(0, 20));
  }

  private ok(r: GitResult): boolean {
    return r.code === 0 && !r.timedOut;
  }

  /** A commit of everything in `worktree` that the repository does not ignore. */
  private async snapshot(worktree: string, message: string): Promise<string | null> {
    if (!existsSync(worktree)) return null;
    const add = await this.g(['--work-tree', worktree, 'add', '--all', '.'], worktree, SNAPSHOT_TIMEOUT_MS);
    if (!this.ok(add)) return null;
    const tree = await this.g(['write-tree'], worktree);
    if (!this.ok(tree)) return null;
    const commit = await this.g(['commit-tree', tree.stdout.trim(), '-m', message]);
    return this.ok(commit) ? commit.stdout.trim() : null;
  }

  private async headOf(worktree: string): Promise<string | null> {
    const r = await git(['rev-parse', 'HEAD'], { cwd: worktree, timeoutMs: 10_000 });
    return this.ok(r) ? r.stdout.trim() : null;
  }

  private async exists(ref: string): Promise<boolean> {
    return this.ok(await this.g(['rev-parse', '--verify', '--quiet', ref]));
  }

  private async metaOf(ref: string): Promise<RunMeta | null> {
    const r = await this.g(['log', '-1', '--format=%B', ref]);
    if (!this.ok(r)) return null;
    try {
      const v = JSON.parse(r.stdout.trim()) as Partial<RunMeta>;
      return typeof v.worktree === 'string' ? { worktree: v.worktree, head: typeof v.head === 'string' ? v.head : null, ...(typeof v.back === 'number' ? { back: v.back } : {}) } : null;
    } catch {
      return null;
    }
  }

  private meta(runId: string): Promise<RunMeta | null> {
    return this.metaOf(this.ref(runId, 'before'));
  }

  /** What the run changed: its "before" against its "after". */
  private changes(runId: string): Promise<UndoPlan['files']> {
    return this.diff(this.ref(runId, 'before'), this.ref(runId, 'after'));
  }

  private async diff(from: string, to: string): Promise<UndoPlan['files']> {
    const r = await this.g(['diff-tree', '-r', '--no-renames', '--name-status', '-z', from, to]);
    if (!this.ok(r)) return [];
    const parts = r.stdout.split('\0').filter(Boolean);
    const out: UndoPlan['files'] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const code = parts[i]![0];
      out.push({ path: parts[i + 1]!, change: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'changed' });
    }
    return out;
  }

  /** Of `paths`, the ones that are no longer as the run left them. */
  private async changedSince(runId: string, worktree: string, paths: string[]): Promise<string[]> {
    const add = await this.g(['--work-tree', worktree, 'add', '--all', '.'], worktree, SNAPSHOT_TIMEOUT_MS);
    if (!this.ok(add)) return paths; // cannot tell: treat all as changed, so nothing is overwritten blind
    const tree = await this.g(['write-tree'], worktree);
    if (!this.ok(tree)) return paths;
    const r = await this.g(['diff-tree', '-r', '--no-renames', '--name-only', '-z', this.ref(runId, 'after'), tree.stdout.trim()]);
    if (!this.ok(r)) return paths;
    const moved = new Set(r.stdout.split('\0').filter(Boolean));
    return paths.filter((p) => moved.has(p));
  }

  /** These runs are being deleted: their snapshots go, and the files in them. Never throws. */
  async drop(runIds: readonly string[]): Promise<void> {
    try {
      if (runIds.length === 0 || !existsSync(join(this.store, 'HEAD')) || !(await this.init())) return;
      for (const id of runIds) if (await this.meta(id)) await this.forget(id);
      await this.g(['gc', '--prune=now', '--quiet'], undefined, 300_000);
    } catch {
      // Snapshots left behind go when they are old (`prune`).
    }
  }

  private async forget(runId: string): Promise<void> {
    for (const w of ['before', 'after', 'undone'] as const) await this.g(['update-ref', '-d', this.ref(runId, w)]);
  }

  private withLock<T>(worktree: string, fn: () => Promise<T>): Promise<T> {
    const key = this.indexFor(worktree);
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.locks.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }
}
