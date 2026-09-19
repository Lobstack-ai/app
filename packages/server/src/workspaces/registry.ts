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

/** The files SQLite may leave beside a database. Moved together or not at all. */
const DB_SIDECARS = ['', '-wal', '-shm'] as const;

const INDEX_NAME = 'index.json';
const DB_NAME = 'harness.db';
/** Written into a workspace directory before it adopts a pre-workspaces database. */
const CLAIM_NAME = 'adopted-from.json';

/**
 * A name, as a directory can hold it.
 *
 * Not `slugify` from core: that one falls back to the literal string "skill",
 * which is a fine default for a skill file and a bizarre one for a company.
 */
export function workspaceSlug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'workspace';
}

/** Write a file by writing another one and renaming it over the top. */
function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, 'utf8');
  renameSync(tmp, file);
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
  'artifact',
  'schema_migrations',
] as const;

export type RowCensus = Record<string, number>;

/** Count every row in every table this product has ever put data in. */
export function census(file: string): RowCensus {
  const db = new Database(file, { readonly: true });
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
  ) {
    this.index = index;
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
   */
  static open(opts: RegistryOptions): WorkspaceRegistry {
    const root = join(opts.dataDir, 'workspaces');
    mkdirSync(root, { recursive: true });
    const indexFile = join(root, INDEX_NAME);

    const existing = readIndex(indexFile);
    if (existing) {
      const registry = new WorkspaceRegistry(root, existing);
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

    const adopted = adoptLegacyDatabase(root, opts.legacyDbFile);
    const entries = adopted
      ? [adopted, ...orphans.filter((o) => o.id !== adopted.id)]
      : [...orphans];

    if (entries.length === 0) {
      entries.push(createDirectory(root, opts.defaultName));
    }

    const first = entries[0];
    /* c8 ignore next -- entries is non-empty by construction above */
    if (!first) throw new Error('the workspace registry produced no workspaces');
    const index: IndexFile = { version: 1, activeId: first.id, workspaces: entries };
    writeAtomic(indexFile, JSON.stringify(index, null, 2));
    return new WorkspaceRegistry(root, index);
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
    const found = this.index.workspaces.find((w) => w.id === id);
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
    const entry = createDirectory(this.root, name);
    this.index.workspaces.push(entry);
    this.flush();
    return { ...entry };
  }

  rename(id: string, name: string): WorkspaceEntry {
    const entry = this.index.workspaces.find((w) => w.id === id);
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
    this.index.workspaces = this.index.workspaces.filter((w) => w.id !== id);
    if (this.index.activeId === id) {
      const next = this.index.workspaces[0];
      /* c8 ignore next -- the length check above guarantees one remains */
      if (!next) throw new Error('nothing left to make active');
      this.index.activeId = next.id;
    }
    this.flush();
    rmSync(join(this.root, id), { recursive: true, force: true });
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
    const kept = this.index.workspaces.filter((w) => existsSync(this.dbFile(w.id)));
    const known = new Set(kept.map((w) => w.id));
    const found = discoverDirs(this.root).filter((w) => !known.has(w.id));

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
      this.index.workspaces.push(createDirectory(this.root, 'Workspace'));
    }
    if (!this.index.workspaces.some((w) => w.id === this.index.activeId)) {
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
      workspaces: workspaces.map((w) => ({
        id: w.id,
        name: w.name,
        createdAt: w.createdAt ?? new Date().toISOString(),
      })),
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
    if (!existsSync(db)) continue;
    out.push({ id, name: nameInside(db) ?? id, createdAt: new Date().toISOString() });
  }
  return out;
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
    const db = new Database(file, { readonly: true });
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

function uniqueId(root: string, name: string): string {
  const base = workspaceSlug(name);
  let id = base;
  let n = 2;
  while (existsSync(join(root, id))) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

function createDirectory(root: string, name: string): WorkspaceEntry {
  const id = uniqueId(root, name);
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
    return claimed && existsSync(join(root, claimed, DB_NAME))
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
    // A fixed name, not one per process: one daemon runs at a time, and a
    // leftover from a killed one must be cleared rather than accumulated.
    const tmp = `${dest}.copying`;
    rmSync(tmp, { force: true });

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
      rmSync(tmp, { force: true });
      throw new Error(
        `Refusing to migrate ${legacyDbFile}: the copy does not match the original (${drift}). ` +
          'Nothing has been moved; your database is where it was.',
      );
    }

    renameSync(tmp, dest);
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
      renameSync(from, join(backup, `${DB_NAME}${suffix}`));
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
