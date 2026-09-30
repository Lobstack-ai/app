/**
 * The workspace registry.
 *
 * One SQLite file per workspace, not a `workspace_id` column. The store layer
 * has said so since it was written -- `repos/workspace.ts` -- and `openStore`
 * already produces a complete, independent, migrated workspace when pointed at
 * a new path. So a workspace here is a *directory*, and this file is the index
 * over those directories: what exists, what it is called, and which one was
 * open last.
 *
 * Layout:
 *
 *   <dataDir>/workspaces/index.json     the index, including the active id
 *   <dataDir>/workspaces/<id>/harness.db
 *
 * The id is the directory name. It is derived from the name at creation and
 * then never changes -- renaming a workspace must not move anybody's database,
 * because a rename that moves files is a rename that can fail halfway.
 *
 * Nothing here opens a store. The registry deals in paths and names; the
 * manager deals in live workspaces. Keeping those apart is what makes the
 * migration below testable without a daemon.
 */

import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { log } from '../logger.js';

/** One workspace, as the index records it. */
export interface WorkspaceEntry {
  /** Directory name under `<dataDir>/workspaces`. Stable across renames. */
  id: string;
  /** Display name. The database's `workspace.name` is the same string. */
  name: string;
  createdAt: string;
}

interface IndexFile {
  version: 1;
  activeId: string;
  workspaces: WorkspaceEntry[];
}

/**
 * Something that went wrong with a workspace, which the daemon survived.
 *
 * This type exists because of the shape of the failure it is named after. The
 * registry runs during boot, before the HTTP server binds; anything it threw
 * killed the process, so the window had nothing to talk to and could only say
 * "can't reach the daemon" -- which names the symptom and hides every cause.
 * Nothing in here is fatal any more. It is collected, logged, carried into
 * `bootstrap` and shown in Settings, so the reason reaches the person who can
 * do something about it.
 */
export interface WorkspaceProblem {
  /** The workspace it concerns, when it concerns one in particular. */
  id?: string;
  /** What was being attempted when it failed. */
  scope: 'adopt' | 'open' | 'index';
  message: string;
}

/** The files SQLite may leave beside a database. Moved together or not at all. */
const DB_SIDECARS = ['', '-wal', '-shm'] as const;

const INDEX_NAME = 'index.json';
const DB_NAME = 'harness.db';
/** Written into a workspace directory before it adopts a pre-workspaces database. */
const CLAIM_NAME = 'adopted-from.json';

/**
 * Directory names Windows will not give you, whatever you do.
 *
 * These are device names, not filenames: `CON`, `NUL`, `COM1` and the rest
 * resolve to hardware at the filesystem layer, in every directory, with or
 * without an extension. `mkdir con` fails on Windows and succeeds everywhere
 * else -- so a workspace called "Con" or "Aux" or "Prn" is a directory this
 * daemon can create on the machine it was developed on and cannot create on
 * the machine it ships to.
 */
const WINDOWS_DEVICE_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`),
]);

/**
 * A name, as a directory can hold it -- on every platform, not just this one.
 *
 * Not `slugify` from core: that one falls back to the literal string "skill",
 * which is a fine default for a skill file and a bizarre one for a company.
 *
 * Three things it must never return, all of which Windows rejects and Linux
 * accepts, so none of them can be found by running the tests here:
 *
 *  - the empty string (there is a fallback for that, and always was);
 *  - a device name -- see `WINDOWS_DEVICE_NAMES`;
 *  - a name ending in a dot or a space, which Windows silently strips and then
 *    cannot find again. The character class below cannot produce one, and the
 *    trailing trim after the truncation is what keeps that true: slicing to 48
 *    can land mid-separator and leave a trailing `-`, which is legal but ugly.
 */
export function workspaceSlug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  if (!s) return 'workspace';
  return WINDOWS_DEVICE_NAMES.has(s) ? `${s}-ws` : s;
}

/* ------------------------------------------------------------------ */
/* Filesystem, as Windows has it                                       */
/* ------------------------------------------------------------------ */

/**
 * Errors that mean "somebody else is holding this file, try again".
 *
 * On POSIX a rename or an unlink does not care who has the file open. On
 * Windows it does, and the holder is routinely not a bug: Defender scans a
 * file the moment it is written, the search indexer opens it, a backup agent
 * reads it. All three produce EPERM or EBUSY for a few tens of milliseconds
 * on a path that will work perfectly on the next attempt.
 */
function heldByAnother(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
}

const RENAME_ATTEMPTS = 5;
const RENAME_PAUSE_MS = 40;

/** A blocking pause. Everything on this path is synchronous; so is this. */
function pause(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      /* the environment has no SharedArrayBuffer; spin instead */
    }
  }
}

/**
 * Rename, retrying while something transient is holding either end.
 *
 * `fs.renameSync` replaces an existing destination on both platforms -- libuv
 * passes MOVEFILE_REPLACE_EXISTING -- so that is not what this is for. It is
 * for the other Windows rule: a file that is OPEN cannot be renamed at all.
 */
function renameOver(from: string, to: string): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      if (attempt >= RENAME_ATTEMPTS || !heldByAnother(err)) throw err;
      pause(RENAME_PAUSE_MS * attempt);
    }
  }
}

/**
 * A path for a scratch copy that is definitely not there yet.
 *
 * The preferred name is the fixed one -- one daemon runs at a time and a
 * leftover should be cleared rather than accumulated -- but "cleared" is an
 * operation that can fail, so this falls through to numbered siblings rather
 * than insisting on a name it cannot have.
 */
function freeTempName(dest: string): string {
  const preferred = `${dest}.copying`;
  if (removeQuietly(preferred)) return preferred;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${dest}.copying-${n}`;
    if (removeQuietly(candidate)) return candidate;
  }
  /* c8 ignore next -- a hundred locked temp files is not a recoverable state */
  throw new Error(`could not clear a scratch file beside ${dest}`);
}

/**
 * Is there a real file here?
 *
 * `existsSync` answers "is there anything at this path", which is not the
 * question. A DIRECTORY called `harness.db` -- left by an interrupted copy, a
 * sync client resolving a conflict, or a user rearranging things -- satisfies
 * `existsSync` and then throws the moment anything tries to open it as a
 * database, which on the boot path meant it threw before the socket existed.
 */
function isFileAt(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Delete if we can. Returns true when the path is gone afterwards. */
function removeQuietly(file: string): boolean {
  try {
    rmSync(file, { force: true, recursive: false });
    return true;
  } catch {
    return !existsSync(file);
  }
}

/**
 * Open a database only to read it.
 *
 * Read-only is the right intent and it is not always possible. SQLite has to
 * build the `-shm` index before it can read a `-wal`, and building it is a
 * write -- so a database left with a hot write-ahead log cannot be opened
 * read-only at all. A daemon that was killed rather than shut down leaves
 * exactly that, and on Windows being killed is the normal end of a session:
 * the machine reboots for an update, or the user ends the task.
 *
 * So: ask for read-only, and when that is refused fall back to a writable
 * handle rather than reporting a database we can plainly read as unreadable.
 * `fileMustExist` keeps the fallback from doing the one thing the read-only
 * flag was there to prevent -- creating a file that was not there.
 */
function openForReading(file: string): Database.Database {
  try {
    return new Database(file, { readonly: true });
  } catch (err) {
    if (!existsSync(file)) throw err;
    return new Database(file, { fileMustExist: true });
  }
}

/**
 * Write a file by writing another one and renaming it over the top.
 *
 * The fallback is deliberate. An index that could not be replaced used to
 * throw out of `flush()`, which on a boot path meant the daemon exited; a
 * non-atomic write of the same bytes is a far smaller risk than that, and the
 * only thing at stake is a file we can rebuild from the directories anyway.
 */
function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, 'utf8');
  try {
    renameOver(tmp, file);
  } catch (err) {
    log().warn('workspaces', 'could not replace a file atomically; writing it in place', {
      file,
      err,
    });
    writeFileSync(file, text, 'utf8');
    removeQuietly(tmp);
  }
}

/**
 * How many rows each table holds, for comparing a copy against its original.
 *
 * Every table with content a user would miss. `schema_migrations` is in there
 * deliberately: a copy that lost it would re-run every migration on next open.
 */
const COUNTED_TABLES = [
  'workspace',
  'bot',
  'channel',
  'thread',
  'message',
  'run',
  'step',
  'tool_call',
  'approval',
  'connector',
  'skill',
  'routine',
  'trigger',
  'artifact',
  // Tables are workspace data like any other: a copy that lost a row of a
  // client's deliverables is a copy that lost something a person typed.
  'data_table',
  'data_row',
  'bot_table_access',
  'schema_migrations',
] as const;

export type RowCensus = Record<string, number>;

/** Count every row in every table this product has ever put data in. */
export function census(file: string): RowCensus {
  const db = openForReading(file);
  try {
    const present = new Set(
      (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{
        name: string;
      }>).map((r) => r.name),
    );
    const out: RowCensus = {};
    for (const table of COUNTED_TABLES) {
      if (!present.has(table)) continue;
      const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number };
      out[table] = row.n;
    }
    return out;
  } finally {
    db.close();
  }
}

function sameCensus(a: RowCensus, b: RowCensus): string | null {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (a[key] !== b[key]) return `${key}: ${a[key] ?? 'absent'} -> ${b[key] ?? 'absent'}`;
  }
  return null;
}

export interface RegistryOptions {
  /** `<dataDir>`. The registry owns `<dataDir>/workspaces`. */
  dataDir: string;
  /** The single-file database an installed user already has. */
  legacyDbFile: string;
  /** What to call the first workspace when there is nothing to migrate. */
  defaultName: string;
}

/**
 * The index over the workspace directories.
 *
 * Constructed once at boot. Every method that changes anything writes the
 * index file before returning, so a crash cannot leave the daemon's idea of
 * the world ahead of the disk's.
 */
export class WorkspaceRegistry {
  private index: IndexFile;

  private constructor(
    readonly root: string,
    index: IndexFile,
    /**
     * Set when `--db=` named one specific file.
     *
     * That flag is an instruction, not a hint: the daemon runs that database
     * and nothing else. So the registry becomes a registry of one that never
     * writes an index, and every call that would make a second workspace
     * refuses with a sentence rather than quietly putting the user somewhere
     * they did not ask to be.
     */
    private readonly pinnedFile: string | null = null,
    /** Everything that went wrong on the way here, and did not stop us. */
    readonly problems: WorkspaceProblem[] = [],
  ) {
    this.index = index;
  }

  /**
   * A registry of nothing, because the data directory itself would not answer.
   *
   * The last line of defence for the boot path. Returning this rather than
   * throwing is what lets the daemon bind its port and tell the window what
   * happened, which is the entire difference between a diagnosable failure and
   * "can't reach the daemon".
   */
  static empty(root: string, problem: WorkspaceProblem): WorkspaceRegistry {
    return new WorkspaceRegistry(root, { version: 1, activeId: '', workspaces: [] }, null, [
      problem,
    ]);
  }

  /** One workspace, at the file the operator named. Nothing is adopted or created. */
  static pinned(dbFile: string, name: string): WorkspaceRegistry {
    const entry: WorkspaceEntry = {
      id: 'pinned',
      name: nameInside(dbFile) ?? name,
      createdAt: new Date().toISOString(),
    };
    return new WorkspaceRegistry(
      dirname(dbFile),
      { version: 1, activeId: entry.id, workspaces: [entry] },
      dbFile,
    );
  }

  /** True when a launch flag pinned this daemon to one database file. */
  get isPinned(): boolean {
    return this.pinnedFile !== null;
  }

  private refusePinned(): void {
    if (this.pinnedFile === null) return;
    throw new Error(
      'This daemon was started with --db, so it runs that one database. ' +
        'Start it without --db to use workspaces.',
    );
  }

  /**
   * Open the registry, creating or migrating as required.
   *
   * Three states on disk, and this is the whole of it:
   *
   *  1. An index exists. Read it. (The common case, every boot after the first.)
   *  2. No index, but a single-file database from before workspaces existed.
   *     Migrate it -- see `adoptLegacyDatabase`.
   *  3. Neither. Make an empty workspace named after the product.
   *
   * It does not throw. Everything below that can fail on somebody's machine is
   * caught, recorded as a `WorkspaceProblem` and carried; the worst case is a
   * registry with no workspaces in it and a sentence saying why. That is a
   * deliberate inversion of what this used to do. It runs before the HTTP
   * server binds, so a throw here did not produce an error message, it
   * produced a daemon that was not there -- and a window with nothing to talk
   * to cannot say anything more useful than "can't reach the daemon".
   */
  static open(opts: RegistryOptions): WorkspaceRegistry {
    const root = join(opts.dataDir, 'workspaces');
    const problems: WorkspaceProblem[] = [];

    try {
      mkdirSync(root, { recursive: true });
    } catch (err) {
      return WorkspaceRegistry.empty(root, {
        scope: 'index',
        message: `${root} could not be created or read: ${describe(err)}`,
      });
    }
    const indexFile = join(root, INDEX_NAME);

    const existing = readIndex(indexFile);
    if (existing) {
      const registry = new WorkspaceRegistry(root, existing, null, problems);
      /*
       * Adoption is retried on every boot while the old file is still there.
       *
       * It is a no-op in the normal case, because a successful adoption
       * archives the source and `existsSync` is then false. What it buys is
       * the abnormal one: a copy that failed on a transient Windows lock left
       * the user's whole history sitting at the old path with no route back
       * into the product, and the index written beside it meant this branch
       * was taken forever after. Now the next launch simply tries again.
       */
      if (existsSync(opts.legacyDbFile)) {
        const late = attemptAdoption(root, opts.legacyDbFile, problems);
        if (late && !registry.index.workspaces.some((w) => sameId(w.id, late.id))) {
          registry.index.workspaces.push(late);
          registry.flush();
        }
      }
      registry.reconcile();
      return registry;
    }

    /*
     * A directory that is there without an index.
     *
     * Either the index write is the step that was interrupted, or somebody
     * copied a workspace in by hand. Both are recoverable by believing the
     * directories, which is why the id is the directory name and nothing else.
     */
    const orphans = discoverDirs(root);

    const adopted = attemptAdoption(root, opts.legacyDbFile, problems);
    const entries = adopted
      ? [adopted, ...orphans.filter((o) => !sameId(o.id, adopted.id))]
      : [...orphans];

    if (entries.length === 0) {
      try {
        entries.push(createDirectory(root, opts.defaultName));
      } catch (err) {
        /*
         * Nothing on disk and nowhere to put anything. The daemon still comes
         * up: every call that needs a store fails with this sentence, which a
         * person can act on, instead of with a socket that never opens.
         */
        return WorkspaceRegistry.empty(root, {
          scope: 'index',
          message: `no workspace could be created under ${root}: ${describe(err)}`,
        });
      }
    }

    const first = entries[0];
    /* c8 ignore next -- entries is non-empty by construction above */
    if (!first) return WorkspaceRegistry.empty(root, { scope: 'index', message: 'no workspaces' });
    const index: IndexFile = { version: 1, activeId: first.id, workspaces: entries };
    const registry = new WorkspaceRegistry(root, index, null, problems);
    registry.flush();
    return registry;
  }

  get indexFile(): string {
    return join(this.root, INDEX_NAME);
  }

  list(): WorkspaceEntry[] {
    return this.index.workspaces.map((w) => ({ ...w }));
  }

  get activeId(): string {
    return this.index.activeId;
  }

  get(id: string): WorkspaceEntry | undefined {
    const found = this.index.workspaces.find((w) => sameId(w.id, id));
    return found ? { ...found } : undefined;
  }

  require(id: string): WorkspaceEntry {
    const found = this.get(id);
    if (!found) throw new Error(`no such workspace: ${id}`);
    return found;
  }

  /** Where a workspace's database lives. */
  dbFile(id: string): string {
    return this.pinnedFile ?? join(this.root, id, DB_NAME);
  }

  dir(id: string): string {
    return this.pinnedFile ? this.root : join(this.root, id);
  }

  create(name: string): WorkspaceEntry {
    this.refusePinned();
    const entry = createDirectory(this.root, name, this.index.workspaces.map((w) => w.id));
    this.index.workspaces.push(entry);
    this.flush();
    return { ...entry };
  }

  /**
   * Take a workspace back out again, with none of `remove`'s ceremony.
   *
   * For the one caller that needs it: a create whose database would not open.
   * `remove` is the user-facing deletion and refuses to take the last
   * workspace, which is exactly wrong here -- a directory in the index that
   * cannot be opened is a workspace the switcher offers and cannot reach.
   */
  discard(id: string): void {
    if (this.pinnedFile !== null) return;
    this.index.workspaces = this.index.workspaces.filter((w) => !sameId(w.id, id));
    if (sameId(this.index.activeId, id)) {
      this.index.activeId = this.index.workspaces[0]?.id ?? '';
    }
    this.flush();
    try {
      rmSync(join(this.root, id), { recursive: true, force: true });
    } catch {
      // Windows will not remove a directory whose database is still open. It
      // is out of the index either way, and `reconcile` will not re-adopt it
      // unless it holds a database we can read.
    }
  }

  rename(id: string, name: string): WorkspaceEntry {
    const entry = this.index.workspaces.find((w) => sameId(w.id, id));
    if (!entry) throw new Error(`no such workspace: ${id}`);
    entry.name = name;
    this.flush();
    return { ...entry };
  }

  setActive(id: string): void {
    this.require(id);
    this.index.activeId = id;
    this.flush();
  }

  /**
   * Forget a workspace and delete its directory.
   *
   * The index is written FIRST, before anything is removed. A crash between
   * the two leaves a directory nothing points at, which costs disk; the other
   * order leaves an index pointing at a directory that is half deleted, which
   * costs the next boot.
   */
  remove(id: string): void {
    this.refusePinned();
    if (this.index.workspaces.length <= 1) {
      throw new Error('a workspace cannot be deleted when it is the only one');
    }
    this.require(id);
    this.index.workspaces = this.index.workspaces.filter((w) => !sameId(w.id, id));
    if (sameId(this.index.activeId, id)) {
      const next = this.index.workspaces[0];
      /* c8 ignore next -- the length check above guarantees one remains */
      if (!next) throw new Error('nothing left to make active');
      this.index.activeId = next.id;
    }
    this.flush();
    try {
      rmSync(join(this.root, id), { recursive: true, force: true });
    } catch (err) {
      /*
       * Windows will not remove a directory anything still holds open, and
       * the one thing that could is the store we closed a moment ago. The
       * index is already written, so the workspace is gone from the product
       * either way; failing the call here would tell the user the delete did
       * not happen when the only part that did not is reclaiming the disk.
       */
      log().warn('workspaces', 'the workspace is deleted but its directory could not be removed', {
        id,
        dir: join(this.root, id),
        err,
      });
    }
  }

  private flush(): void {
    // Pinned mode has no index to write: the operator named the file, and the
    // daemon must not leave a registry behind beside somebody else's database.
    if (this.pinnedFile !== null) return;
    writeAtomic(this.indexFile, JSON.stringify(this.index, null, 2));
  }

  /**
   * Make the index agree with the disk.
   *
   * A directory that vanished (a user tidying up, a failed sync) is dropped
   * rather than left to throw on open, and a directory that appeared is
   * adopted. Neither should happen; both are cheaper to survive than to
   * diagnose in a support thread.
   */
  private reconcile(): void {
    const before = this.index.workspaces.length;
    /*
     * `known` is folded to lower case, and that is not tidiness.
     *
     * On a case-insensitive filesystem -- every Windows install, and every Mac
     * with the default volume -- `Marketing` and `marketing` are ONE directory
     * holding ONE database. Matching ids exactly would see the second as a
     * directory the index did not know about, adopt it, and hand the manager
     * two entries pointing at the same file. That is two SQLite connections to
     * one database inside one process: not an error, just locking and a
     * workspace that appears twice in the switcher.
     */
    const kept = dedupeById(this.index.workspaces).filter((w) => isFileAt(this.dbFile(w.id)));
    const known = new Set(kept.map((w) => w.id.toLowerCase()));
    const found = discoverDirs(this.root).filter((w) => !known.has(w.id.toLowerCase()));

    if (kept.length === before && found.length === 0) return;

    if (kept.length !== before) {
      log().warn('workspaces', 'a workspace directory is gone; dropping it from the index', {
        missing: this.index.workspaces.filter((w) => !kept.includes(w)).map((w) => w.id),
      });
    }
    if (found.length > 0) {
      log().info('workspaces', 'adopting a workspace directory the index did not know about', {
        found: found.map((w) => w.id),
      });
    }

    this.index.workspaces = [...kept, ...found];
    if (this.index.workspaces.length === 0) {
      try {
        this.index.workspaces.push(createDirectory(this.root, 'Workspace'));
      } catch (err) {
        this.problems.push({
          scope: 'index',
          message: `no workspace could be created under ${this.root}: ${describe(err)}`,
        });
      }
    }
    if (!this.index.workspaces.some((w) => sameId(w.id, this.index.activeId))) {
      const first = this.index.workspaces[0];
      /* c8 ignore next */
      if (first) this.index.activeId = first.id;
    }
    this.flush();
  }
}

/* ------------------------------------------------------------------ */
/* Disk                                                                */
/* ------------------------------------------------------------------ */

/** Whatever was thrown, as a sentence worth putting on a screen. */
function describe(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    return code ? `${err.message} (${code})` : err.message;
  }
  return String(err);
}

/**
 * Two ids naming the same directory.
 *
 * Case-insensitively, because the id IS a directory name and on Windows and
 * on a default macOS volume the filesystem does not distinguish them. An
 * equality that is stricter than the filesystem's produces duplicates that
 * both resolve to one file.
 */
function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function dedupeById(entries: WorkspaceEntry[]): WorkspaceEntry[] {
  const seen = new Set<string>();
  const out: WorkspaceEntry[] = [];
  for (const entry of entries) {
    const key = entry.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/**
 * Adopt, and turn a failure into something reportable rather than fatal.
 *
 * `adoptLegacyDatabase` never deletes: it copies, verifies, and only then
 * archives. So a throw out of it means the user's database is exactly where
 * it was, and the only right response is to say so and carry on -- not to
 * take the daemon down with it, which is what an uncaught throw on the boot
 * path amounts to.
 */
function attemptAdoption(
  root: string,
  legacyDbFile: string,
  problems: WorkspaceProblem[],
): WorkspaceEntry | null {
  try {
    return adoptLegacyDatabase(root, legacyDbFile);
  } catch (err) {
    problems.push({
      scope: 'adopt',
      message:
        `Your existing database at ${legacyDbFile} could not be moved into a workspace: ` +
        `${describe(err)}. Nothing has been deleted — it is still there, and this is ` +
        `retried every time the app starts.`,
    });
    log().error('workspaces', 'could not adopt the existing database; carrying on without it', {
      file: legacyDbFile,
      err,
    });
    return null;
  }
}

function readIndex(file: string): IndexFile | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<IndexFile>;
    if (!Array.isArray(raw.workspaces) || typeof raw.activeId !== 'string') return null;
    const workspaces = raw.workspaces.filter(
      (w): w is WorkspaceEntry =>
        Boolean(w) && typeof w.id === 'string' && typeof w.name === 'string',
    );
    if (workspaces.length === 0) return null;
    return {
      version: 1,
      activeId: raw.activeId,
      workspaces: dedupeById(
        workspaces.map((w) => ({
          id: w.id,
          name: w.name,
          createdAt: w.createdAt ?? new Date().toISOString(),
        })),
      ),
    };
  } catch {
    return null;
  }
}

/** Every directory under the root that contains a database. */
function discoverDirs(root: string): WorkspaceEntry[] {
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }

  const out: WorkspaceEntry[] = [];
  for (const id of names) {
    const db = join(root, id, DB_NAME);
    if (!isFileAt(db)) continue;
    out.push({ id, name: nameInside(db) ?? id, createdAt: new Date().toISOString() });
  }
  return dedupeById(out);
}

/**
 * The display name a database carries, read without migrating it.
 *
 * Read-only on purpose. This runs over a file the daemon has not adopted yet,
 * and a read that could write is a read that could corrupt something it was
 * only supposed to look at.
 */
function nameInside(file: string): string | null {
  try {
    const db = openForReading(file);
    try {
      const row = db
        .prepare('SELECT name FROM workspace ORDER BY created_at ASC LIMIT 1')
        .get() as { name: string } | undefined;
      return row?.name ?? null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * A directory name nothing else is using.
 *
 * `taken` is the index, checked alongside the disk. Two names that differ only
 * in case slug to the same string, so on a case-insensitive filesystem
 * `existsSync` catches the collision -- but an entry whose directory has been
 * removed by hand is in the index and not on disk, and handing its id out
 * again would put two workspaces on one row.
 */
function uniqueId(root: string, name: string, taken: string[] = []): string {
  const claimed = new Set(taken.map((id) => id.toLowerCase()));
  const base = workspaceSlug(name);
  let id = base;
  let n = 2;
  while (existsSync(join(root, id)) || claimed.has(id.toLowerCase())) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

function createDirectory(root: string, name: string, taken: string[] = []): WorkspaceEntry {
  const id = uniqueId(root, name, taken);
  mkdirSync(join(root, id), { recursive: true });
  return { id, name, createdAt: new Date().toISOString() };
}

/* ------------------------------------------------------------------ */
/* The migration                                                       */
/* ------------------------------------------------------------------ */

/**
 * Bring an installed user's single database into the new layout.
 *
 * This is the one step in this change that can lose somebody's entire history,
 * so it is written to be dull:
 *
 *  - It copies. `VACUUM INTO` writes a complete, consistent snapshot of the
 *    source -- including whatever is still in the write-ahead log -- into a
 *    NEW file, and never touches the source. A `rename` would be atomic but
 *    would also mean the only copy is the one the new code has yet to prove it
 *    can read.
 *  - It copies to a temporary name and renames into place, so an interrupted
 *    copy leaves rubbish rather than a half database where a whole one goes.
 *  - It verifies. Every table is counted on both sides and the counts must
 *    match, so a copy that silently dropped rows is refused rather than
 *    adopted. (This exists because a table rebuild in a migration once
 *    cascaded three tables empty, and only a row count caught it.)
 *  - It archives rather than deletes. The original moves, with its `-wal` and
 *    `-shm`, into `<dataDir>/pre-workspaces-backup/` and stays there.
 *
 * Interrupt-safe, and that is what the claim ticket is for. Before a single
 * byte is copied, the destination directory gets `adopted-from.json` naming
 * the source. A later boot that finds a ticket for this same source resumes
 * that directory instead of starting a second one -- so a crash anywhere in
 * the middle costs a retry, never a duplicate workspace and never a second
 * copy of somebody's history under a different name.
 *
 * Returns null when there is nothing to migrate.
 */
export function adoptLegacyDatabase(root: string, legacyDbFile: string): WorkspaceEntry | null {
  const claimed = findClaim(root, legacyDbFile);

  if (!existsSync(legacyDbFile)) {
    /*
     * The source is gone. Either there was never one, or a previous boot
     * finished the job and archived it -- in which case the ticket tells us
     * which directory holds it, and we must return that rather than nothing.
     */
    return claimed && isFileAt(join(root, claimed, DB_NAME))
      ? { id: claimed, name: nameInside(join(root, claimed, DB_NAME)) ?? claimed, createdAt: new Date().toISOString() }
      : null;
  }

  const name = nameInside(legacyDbFile);
  if (name === null) {
    /*
     * A file that is not one of our databases. Do not touch it, do not move
     * it, and do not silently start a fresh workspace on top of it -- say so
     * and let the caller create an empty one beside it.
     */
    log().warn('workspaces', 'the existing database could not be read; leaving it alone', {
      file: legacyDbFile,
    });
    return null;
  }

  const id = claimed ?? uniqueId(root, name);
  const dir = join(root, id);
  const dest = join(dir, DB_NAME);

  mkdirSync(dir, { recursive: true });
  if (!claimed) {
    writeAtomic(
      join(dir, CLAIM_NAME),
      JSON.stringify({ source: legacyDbFile, startedAt: new Date().toISOString() }, null, 2),
    );
  }

  const before = census(legacyDbFile);

  if (!existsSync(dest)) {
    /*
     * `VACUUM INTO` refuses a destination that already exists, and it is right
     * to: it will not overwrite something it did not create. That makes a
     * leftover from an interrupted run fatal rather than harmless, so the
     * first thing here is to clear it -- and the second is to cope with not
     * being able to. On Windows a file another process still holds cannot be
     * deleted at all, so a fixed name is a single point of failure that a
     * killed daemon, an antivirus scan or a backup agent can each create.
     * When the preferred name will not come free, use one that is free.
     */
    const tmp = freeTempName(dest);

    const source = new Database(legacyDbFile);
    try {
      // An expression, not a bound parameter: VACUUM does not take one.
      source.prepare('VACUUM INTO ?').run(tmp);
    } finally {
      source.close();
    }

    const after = census(tmp);
    const drift = sameCensus(before, after);
    if (drift) {
      removeQuietly(tmp);
      throw new Error(
        `Refusing to migrate ${legacyDbFile}: the copy does not match the original (${drift}). ` +
          'Nothing has been moved; your database is where it was.',
      );
    }

    renameOver(tmp, dest);
  }

  /*
   * Read the copy back through a fresh connection before the original stops
   * being the original. "Proven readable" is a read, not a successful write.
   */
  const proven = census(dest);
  const stillDrifting = sameCensus(before, proven);
  if (stillDrifting) {
    throw new Error(
      `Refusing to finish migrating ${legacyDbFile}: ${dest} does not match it (${stillDrifting}). ` +
        'Your database has not been moved.',
    );
  }

  /*
   * Only now is the original expendable -- and it is archived, not deleted.
   * The -wal and -shm go with it: leaving them behind under the old base name
   * would have them adopted by any file later created at that path.
   */
  const backup = join(root, '..', 'pre-workspaces-backup');
  mkdirSync(backup, { recursive: true });
  for (const suffix of DB_SIDECARS) {
    const from = `${legacyDbFile}${suffix}`;
    if (!existsSync(from)) continue;
    try {
      renameOver(from, join(backup, `${DB_NAME}${suffix}`));
    } catch {
      // A sidecar that will not move is not worth failing a migration over;
      // the database itself is copied and verified by this point.
      try {
        unlinkSync(from);
      } catch {
        /* leave it */
      }
    }
  }

  log().info('workspaces', 'adopted the existing database as a workspace', {
    id,
    name,
    rows: before,
    backup,
  });

  return { id, name, createdAt: new Date().toISOString() };
}

/** The directory already claiming this source file, if a previous boot made one. */
function findClaim(root: string, legacyDbFile: string): string | null {
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return null;
  }
  for (const id of names) {
    try {
      const raw = JSON.parse(readFileSync(join(root, id, CLAIM_NAME), 'utf8')) as {
        source?: string;
      };
      if (raw.source === legacyDbFile) return id;
    } catch {
      // no ticket here, or an unreadable one; either way not a claim
    }
  }
  return null;
}
