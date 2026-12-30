import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  personNameProblem,
  samePerson,
  type Caller,
  type PersonRole,
  type PersonView,
} from '@harness/core';

/**
 * People with access to a shared server.
 *
 * WHAT IS STORED. `<dataDir>/people.json`, owner-only, holding each person's
 * name, role, when they were added, when their token was last used -- and the
 * SHA-256 of their token. Never the token. A token is 32 random bytes, so a
 * plain hash is enough: there is nothing to brute-force that is smaller than
 * guessing the token itself, which is what salting and stretching exist to
 * slow down for passwords a person chose.
 *
 * WHO WRITES IT. Two processes can: the daemon (Settings › Add a person, and
 * the "last used" time) and `lobstack-server token ...` on the same machine.
 * Every write re-reads the file first and changes only its own part, and every
 * read notices a newer file, so a token added from the command line works on
 * the running daemon without a restart, and one revoked there stops working on
 * the next connection.
 *
 * THE OWNER. The daemon's own token (`HARNESS_TOKEN` or the `token` file) is
 * not in here and keeps working exactly as before. It is the owner's, and the
 * owner is an admin. A server with nobody in this file is a single-user server,
 * and nothing about it changes.
 */

export const PEOPLE_FILE = 'people.json';

/** What a person token looks like, so a pasted one is recognisable. */
const TOKEN_PREFIX = 'lbp_';

interface StoredPerson {
  name: string;
  role: PersonRole;
  /** Hex SHA-256 of the token. */
  hash: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface PeopleFile {
  version: 1;
  people: StoredPerson[];
}

/** "Last used" is written at most this often per person: it is a hint, not a log. */
const LAST_USED_EVERY_MS = 60_000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison of two hex digests of the same length. */
function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  if (x.length !== 32 || y.length !== 32) return false;
  return timingSafeEqual(x, y);
}

/** Constant-time comparison of a presented token with the owner's. */
export function sameToken(presented: string, expected: string): boolean {
  // Hashing both first makes the lengths equal, so `timingSafeEqual` can run
  // without the length itself leaking through an early return.
  return sameHash(hashToken(presented), hashToken(expected));
}

export class PeopleError extends Error {}

export class PeopleStore {
  readonly file: string;
  private cache: PeopleFile = { version: 1, people: [] };
  private cacheStamp = '';
  private readonly lastWritten = new Map<string, number>();

  constructor(
    dataDir: string,
    private readonly opts: { ownerName: string; now?: () => Date } = { ownerName: 'Owner' },
  ) {
    this.file = join(dataDir, PEOPLE_FILE);
  }

  get ownerName(): string {
    return this.opts.ownerName;
  }

  /** True once anybody besides the owner has a token. */
  get shared(): boolean {
    return this.read().people.length > 0;
  }

  list(): PersonView[] {
    return this.read().people.map(view);
  }

  has(name: string): boolean {
    return this.read().people.some((p) => samePerson(p.name, name));
  }

  /**
   * Make a token for somebody new. The token is returned here and nowhere
   * else, ever: only its hash is written.
   */
  add(rawName: string, role: PersonRole = 'member'): { person: PersonView; token: string } {
    const name = rawName.trim();
    const problem = personNameProblem(name);
    if (problem) throw new PeopleError(problem);
    if (role !== 'admin' && role !== 'member') throw new PeopleError('A role is admin or member.');
    if (samePerson(name, this.ownerName)) {
      throw new PeopleError(`“${this.ownerName}” is the server’s owner. Pick another name.`);
    }

    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    let added!: StoredPerson;
    this.update((data) => {
      if (data.people.some((p) => samePerson(p.name, name))) {
        throw new PeopleError(`${name} already has access. Remove them first to make a new token.`);
      }
      added = {
        name,
        role,
        hash: hashToken(token),
        createdAt: this.now().toISOString(),
        lastUsedAt: null,
      };
      data.people.push(added);
    });
    return { person: view(added), token };
  }

  /** Take somebody's access away. Their open connections are closed by the socket. */
  revoke(name: string): boolean {
    let removed = false;
    this.update((data) => {
      const before = data.people.length;
      data.people = data.people.filter((p) => !samePerson(p.name, name));
      removed = data.people.length !== before;
    });
    return removed;
  }

  /**
   * Who a token belongs to, or null.
   *
   * Every stored hash is compared, whether or not an earlier one matched, so
   * the time this takes says nothing about which entry -- if any -- was close.
   */
  verify(token: string): Caller | null {
    if (!token) return null;
    const presented = hashToken(token);
    let match: StoredPerson | null = null;
    for (const person of this.read().people) {
      if (sameHash(presented, person.hash) && !match) match = person;
    }
    if (!match) return null;
    this.touch(match.name);
    return { name: match.name, role: match.role, kind: 'person' };
  }

  /* ---------------------------------------------------------------- */

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  private touch(name: string): void {
    const now = this.now();
    const last = this.lastWritten.get(name.toLowerCase()) ?? 0;
    if (now.getTime() - last < LAST_USED_EVERY_MS) return;
    this.lastWritten.set(name.toLowerCase(), now.getTime());
    try {
      this.update((data) => {
        const person = data.people.find((p) => samePerson(p.name, name));
        if (person) person.lastUsedAt = now.toISOString();
      });
    } catch {
      // "Last used" is a convenience. A read-only disk must not refuse a connection.
    }
  }

  /** The file as it is on disk now, re-read only when it has changed. */
  private read(): PeopleFile {
    let stamp: string;
    try {
      // The inode changes on every write, because every write is a rename.
      const st = statSync(this.file);
      stamp = `${st.ino}:${st.mtimeMs}:${st.size}`;
    } catch {
      this.cache = { version: 1, people: [] };
      this.cacheStamp = '';
      return this.cache;
    }
    if (stamp === this.cacheStamp) return this.cache;
    this.cache = parse(readFileSync(this.file, 'utf8'));
    this.cacheStamp = stamp;
    return this.cache;
  }

  /** Read the latest, change it, write it back atomically and owner-only. */
  private update(change: (data: PeopleFile) => void): void {
    const data = existsSync(this.file) ? parse(readFileSync(this.file, 'utf8')) : { version: 1 as const, people: [] };
    change(data);
    const tmp = join(dirname(this.file), `.${PEOPLE_FILE}.${process.pid}.${randomBytes(4).toString('hex')}`);
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      // Windows has no mode bits worth setting; the data directory is the user's own.
    }
    renameSync(tmp, this.file);
    this.cacheStamp = '';
  }
}

function view(p: StoredPerson): PersonView {
  return { name: p.name, role: p.role, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt };
}

/**
 * The file, checked. A file somebody edited by hand into nonsense is an
 * error, not an empty list: an empty list would quietly lock everybody out
 * and look like nothing was wrong.
 */
function parse(text: string): PeopleFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PeopleError(`${PEOPLE_FILE} is not valid JSON. Fix or delete it, then try again.`);
  }
  const list = (raw as { people?: unknown })?.people;
  if (!Array.isArray(list)) throw new PeopleError(`${PEOPLE_FILE} has no "people" list.`);
  const people: StoredPerson[] = [];
  for (const entry of list) {
    const p = entry as Partial<StoredPerson>;
    if (typeof p.name !== 'string' || typeof p.hash !== 'string' || !/^[0-9a-f]{64}$/.test(p.hash)) continue;
    people.push({
      name: p.name,
      role: p.role === 'admin' ? 'admin' : 'member',
      hash: p.hash,
      createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date(0).toISOString(),
      lastUsedAt: typeof p.lastUsedAt === 'string' ? p.lastUsedAt : null,
    });
  }
  return { version: 1, people };
}
