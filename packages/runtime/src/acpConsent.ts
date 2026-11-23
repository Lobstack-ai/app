/**
 * What a person said yes to once, so an outside agent does not ask again
 * (Brandon, 2026-11-22: "Let the agents run ... so there is not complications
 * or confusion").
 *
 *   network:<project>:<agent>            run it where the repository limits the network
 *   settings:<project>:<agent>:<hash>    the folder's own agent settings, exactly as they were
 *
 * The settings key carries a hash of the files' CONTENT, so a yes holds until
 * one of them changes -- then the card comes back. Kept in one JSON file,
 * written whole (temporary file, then rename). No file: kept for the life of
 * the engine only.
 *
 * Also here: the agent's own session id behind a session that started after
 * such a card (`pending-<id>`), so that conversation can be picked up again
 * after a restart like any other.
 *
 * Forgetting a yes: delete the file (or its entry). There is no screen for it
 * yet; see docs/outside-agents.md.
 */

import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface ConsentData {
  grants: Record<string, string>;
  sessions: Record<string, string>;
}

export class ConsentStore {
  private memory: ConsentData = { grants: {}, sessions: {} };

  constructor(private readonly file?: string) {}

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
      writeFileSync(tmp, JSON.stringify(d, null, 2));
      renameSync(tmp, this.file);
    } catch {
      // Not remembered: the next session asks again, which is the safe direction.
    }
  }

  has(key: string): boolean {
    return key in this.read().grants;
  }

  grant(key: string): void {
    const d = this.read();
    d.grants[key] = new Date().toISOString();
    this.write(d);
  }

  /** Forget every yes whose key starts with `prefix` (all of one project, say). */
  revoke(prefix: string): number {
    const d = this.read();
    const gone = Object.keys(d.grants).filter((k) => k.startsWith(prefix));
    for (const k of gone) delete d.grants[k];
    this.write(d);
    return gone.length;
  }

  mapSession(pending: string, real: string): void {
    const d = this.read();
    d.sessions[pending] = real;
    this.write(d);
  }

  sessionFor(pending: string): string | null {
    return this.read().sessions[pending] ?? null;
  }
}

export const networkKey = (project: string, agent: string): string => `network:${project}:${agent}`;
export const settingsKey = (project: string, agent: string, hash: string): string => `settings:${project}:${agent}:${hash}`;

/**
 * A hash of what the given places hold: every file's path and bytes (links by
 * where they point), at most 2,000 files and 20 MB. Two working copies of
 * the same repository with the same settings hash the same, whatever their
 * paths or modification times.
 */
export function contentHash(root: string, places: readonly string[]): string {
  const h = createHash('sha256');
  let files = 0;
  let bytes = 0;
  const walk = (rel: string): void => {
    if (files >= 2000 || bytes > 20 * 1024 * 1024) {
      h.update(`\0truncated`);
      return;
    }
    const abs = join(root, ...rel.split('/'));
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) {
      h.update(`L\0${rel}\0`);
      return;
    }
    if (st.isDirectory()) {
      h.update(`D\0${rel}\0`);
      let kids: string[] = [];
      try {
        kids = readdirSync(abs);
      } catch {
        /* unreadable: its name stands for it */
      }
      for (const k of kids.sort()) walk(`${rel}/${k}`);
      return;
    }
    files += 1;
    let body: Buffer = Buffer.alloc(0);
    try {
      body = readFileSync(abs);
    } catch {
      /* unreadable: its name and size stand for it */
    }
    bytes += body.length;
    h.update(`F\0${rel}\0${st.size}\0`);
    h.update(body);
  };
  for (const p of [...places].sort()) walk(p);
  return h.digest('hex').slice(0, 32);
}
