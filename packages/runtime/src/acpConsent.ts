/**
 * What a person said yes to once, so an outside agent does not ask again
 * (Brandon, 2026-11-22: "Let the agents run ... so there is not complications
 * or confusion").
 *
 *   network:<project>:<agent>:<list hash>  run it where the repository limits the network, to exactly this list
 *   settings:<project>:<agent>:<hash>      the folder's own agent settings, exactly as they were
 *
 * The settings key carries a hash of the files' CONTENT, so a yes holds until
 * one of them changes -- then the card comes back. A place that can't be
 * hashed whole (a link out of the repository, or more than 2,000 files or 20 MB) has no hash at
 * all: it is never remembered (safety review, round 3, S1 and S2).
 *
 * Kept in one JSON file, written whole (temporary file, then rename), readable
 * by its owner only. Each entry carries an HMAC under a key the file does not
 * hold (the daemon keeps it in the vault), so an entry written by anything
 * else -- an outside agent that edits files without asking, say -- is not a
 * yes (round 3, S4). No key: an in-process one, so nothing survives a restart
 * that could have been forged. No file: kept for the life of the engine only.
 *
 * Also here: the agent's own session id behind a session that started after
 * such a card (`pending-<id>`), so that conversation can be picked up again
 * after a restart like any other.
 *
 * Forgetting a yes: Settings › Permissions › Outside agents lists each one
 * with a Forget button (server rpcOutsideAgents.ts), or delete the file (or
 * its entry); see docs/outside-agents.md.
 */

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

interface ConsentData {
  grants: Record<string, string>;
  sessions: Record<string, string>;
}

export class ConsentStore {
  private memory: ConsentData = { grants: {}, sessions: {} };
  private readonly key: Buffer;

  constructor(
    private readonly file?: string,
    key?: Buffer,
  ) {
    this.key = key && key.length >= 16 ? key : randomBytes(32);
  }

  private sign(kind: string, name: string, value: string): string {
    return createHmac('sha256', this.key).update(`${kind}\0${name}\0${value}`).digest('hex');
  }

  private sealed(kind: string, name: string, value: string): string {
    return `${value}|${this.sign(kind, name, value)}`;
  }

  /** The value of an entry this store wrote, or null for one it didn't (or one that was changed). */
  private opened(kind: string, name: string, stored: string | undefined): string | null {
    if (typeof stored !== 'string') return null;
    const cut = stored.lastIndexOf('|');
    if (cut < 0) return null;
    const value = stored.slice(0, cut);
    const mac = Buffer.from(stored.slice(cut + 1), 'hex');
    const want = Buffer.from(this.sign(kind, name, value), 'hex');
    return mac.length === want.length && timingSafeEqual(mac, want) ? value : null;
  }

  private read(): ConsentData {
    if (!this.file) return this.memory;
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<ConsentData>;
      return { grants: { ...(v.grants ?? {}) }, sessions: { ...(v.sessions ?? {}) } };
    } catch {
      return { grants: {}, sessions: {} };
    }
  }

  private write(d: ConsentData): void {
    if (!this.file) {
      this.memory = d;
      return;
    }
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, this.file);
    } catch {
      // Not remembered: the next session asks again, which is the safe direction.
    }
  }

  has(key: string): boolean {
    return this.opened('grant', key, this.read().grants[key]) !== null;
  }

  grant(key: string): void {
    const d = this.read();
    d.grants[key] = this.sealed('grant', key, new Date().toISOString());
    this.write(d);
  }

  /**
   * Every yes this store wrote and still holds, with when it was given. An
   * entry it didn't write (or one that was changed) isn't a yes, so it isn't
   * listed either.
   */
  list(): Array<{ key: string; at: string }> {
    const grants = this.read().grants;
    const out: Array<{ key: string; at: string }> = [];
    for (const key of Object.keys(grants).sort()) {
      const at = this.opened('grant', key, grants[key]);
      if (at !== null) out.push({ key, at });
    }
    return out;
  }

  /**
   * Forget every yes whose key starts with `prefix` (all of one project, say),
   * or, with `exact`, the one yes with exactly that key: a network key for an
   * unlimited list ends in `:`, so as a prefix it would take the others too.
   */
  revoke(prefix: string, exact = false): number {
    const d = this.read();
    const gone = Object.keys(d.grants).filter((k) => (exact ? k === prefix : k.startsWith(prefix)));
    for (const k of gone) delete d.grants[k];
    this.write(d);
    return gone.length;
  }

  mapSession(pending: string, real: string): void {
    const d = this.read();
    d.sessions[pending] = this.sealed('session', pending, real);
    this.write(d);
  }

  sessionFor(pending: string): string | null {
    return this.opened('session', pending, this.read().sessions[pending]);
  }
}

export const networkKey = (project: string, agent: string, list = ''): string => `network:${project}:${agent}:${list}`;
export const settingsKey = (project: string, agent: string, hash: string): string => `settings:${project}:${agent}:${hash}`;

/**
 * A remembered yes's key taken apart, for a list a person reads: which kind,
 * which project (`repo:<id>`, `bot:<id>`) and which agent. Read from the
 * right, because the agent id and the hash never hold a colon and a project
 * key may (`root:C:\work`). Null for a key that isn't one of these.
 */
export function parseConsentKey(key: string): { kind: 'network' | 'settings'; project: string; agent: string } | null {
  const kind = key.startsWith('network:') ? 'network' : key.startsWith('settings:') ? 'settings' : null;
  if (!kind) return null;
  const rest = key.slice(kind.length + 1);
  const lastCut = rest.lastIndexOf(':');
  if (lastCut < 0) return null;
  const head = rest.slice(0, lastCut);
  const agentCut = head.lastIndexOf(':');
  if (agentCut <= 0) return null;
  const project = head.slice(0, agentCut);
  const agent = head.slice(agentCut + 1);
  return agent ? { kind, project, agent } : null;
}

/**
 * A hash of what the given places hold: every file's path and bytes. Two
 * working copies of the same repository with the same settings hash the
 * same, whatever their paths or modification times.
 *
 * A symbolic link is followed when every step of it stays inside the
 * repository (`.claude/CLAUDE.md -> ../AGENTS.md`, a shared skills folder):
 * its text and what it leads to are hashed, and where it leads is returned
 * in `linked` so a change made there by that name is a settings change too
 * (safety review, round 4, F2).
 *
 * `hash` is null, with the reason in `problem`, when the places can't be
 * hashed WHOLE, and then nothing about them may be remembered or trusted to
 * be unchanged (safety review, round 3):
 *  - a link, in them or as one of their parent folders, that leads outside
 *    the repository at any step: what it points to can change unseen (S1);
 *  - more than 2,000 files or 20 MB: hashing only the first ones would let a
 *    change after them go unseen (S2).
 */
export function fingerprint(root: string, places: readonly string[]): { hash: string | null; problem: string | null; linked: string[] } {
  const h = createHash('sha256');
  const linked = new Set<string>();
  const walked = new Set<string>();
  let files = 0;
  let bytes = 0;
  let problem: string | null = null;
  const fail = (why: string): void => {
    problem ??= why;
  };
  let realRoot: string;
  try {
    realRoot = realpathSync.native(root);
  } catch {
    return { hash: null, problem: 'the folder can’t be read', linked: [] };
  }
  /** Root-relative, for a real path inside the repository; null outside it. */
  const inRepo = (real: string): string | null => {
    const r = relative(realRoot, real);
    if (r === '') return '';
    return r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r) ? null : r.split(sep).join('/');
  };
  /** Where the link at `abs` finally leads, every step checked; null when it leaves the repository (then `fail` was called). */
  const follow = (rel: string, abs: string): { real: string; exists: boolean } | null => {
    let cur = abs;
    for (let hops = 0; hops < 40; hops++) {
      const next = resolve(dirname(cur), readlinkSync(cur));
      let parent: string;
      try {
        parent = realpathSync.native(dirname(next));
      } catch {
        parent = dirname(next);
      }
      const at = join(parent, basename(next));
      if (inRepo(at) === null) {
        fail(`${rel} is a link to outside the repository`);
        return null;
      }
      let st;
      try {
        st = lstatSync(at);
      } catch {
        return { real: at, exists: false };
      }
      if (!st.isSymbolicLink()) return { real: at, exists: true };
      cur = at;
    }
    fail(`${rel} is a link that goes round in a loop`);
    return null;
  };
  const hashFile = (rel: string, abs: string): void => {
    files += 1;
    if (files > MAX_FILES) return fail(`there are more than ${MAX_FILES.toLocaleString('en-US')} files in them`);
    let body: Buffer;
    try {
      body = readFileSync(abs);
    } catch {
      return fail(`${rel} can't be read`);
    }
    bytes += body.length;
    if (bytes > MAX_BYTES) return fail('they hold more than 20 MB');
    h.update(`F\0${rel}\0${body.length}\0`);
    h.update(body);
  };
  const walk = (rel: string, abs: string): void => {
    if (problem) return;
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) {
      h.update(`L\0${rel}\0${readlinkSync(abs)}\0`);
      const to = follow(rel, abs);
      if (!to) return;
      linked.add(inRepo(to.real)!);
      if (!to.exists) return void h.update('missing\0');
      return walk(rel, to.real);
    }
    if (st.isDirectory()) {
      let real = abs;
      try {
        real = realpathSync.native(abs);
      } catch {
        /* as named */
      }
      // A link back to a folder already hashed (or to a parent of it) is its text alone.
      if (walked.has(real)) return void h.update(`S\0${rel}\0`);
      walked.add(real);
      h.update(`D\0${rel}\0`);
      let kids: string[];
      try {
        kids = readdirSync(abs);
      } catch {
        return fail(`${rel} can't be read`);
      }
      for (const k of kids.sort()) walk(`${rel}/${k}`, join(abs, k));
      return;
    }
    hashFile(rel, abs);
  };
  for (const p of [...places].sort()) {
    // A parent folder that is a link moves the whole place (`.github` -> somewhere, for `.github/hooks`).
    const parts = p.split('/');
    for (let i = 1; i < parts.length && !problem; i++) {
      const prefix = parts.slice(0, i).join('/');
      const abs = join(root, ...parts.slice(0, i));
      try {
        if (lstatSync(abs).isSymbolicLink()) {
          h.update(`L\0${prefix}\0${readlinkSync(abs)}\0`);
          const to = follow(prefix, abs);
          if (to) linked.add(inRepo(to.real)!);
        }
      } catch {
        /* not there */
      }
    }
    walk(p, join(root, ...parts));
  }
  return problem ? { hash: null, problem, linked: [] } : { hash: h.digest('hex').slice(0, 32), problem: null, linked: [...linked] };
}

const MAX_FILES = 2000;
const MAX_BYTES = 20 * 1024 * 1024;

/** The content hash of `places`, or null when they can't be hashed whole (see `fingerprint`). */
export function contentHash(root: string, places: readonly string[]): string | null {
  return fingerprint(root, places).hash;
}
