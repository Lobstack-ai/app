import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashToken, PeopleError, PeopleStore, sameToken } from './people.js';
import { AuthLimiter, remoteKey } from './authLimiter.js';
import { runCli } from './serverCli.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'people-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('people tokens', () => {
  it('stores only a hash of the token, owner-only, and never the token itself', () => {
    const dir = tempDir();
    const people = new PeopleStore(dir, { ownerName: 'Brandon' });
    const { person, token } = people.add('Maaz');

    expect(person).toMatchObject({ name: 'Maaz', role: 'member', lastUsedAt: null });
    expect(token).toMatch(/^lbp_[A-Za-z0-9_-]{43}$/);

    const text = readFileSync(people.file, 'utf8');
    expect(text).not.toContain(token);
    expect(text).not.toContain(token.slice(4));
    expect(text).toContain(hashToken(token));
    if (process.platform !== 'win32') expect(statSync(people.file).mode & 0o777).toBe(0o600);
    // The list never carries the hash, let alone the token.
    expect(JSON.stringify(people.list())).not.toContain(hashToken(token));
  });

  it('knows who a token belongs to, and nobody for a wrong one', () => {
    const people = new PeopleStore(tempDir(), { ownerName: 'Brandon' });
    const maaz = people.add('Maaz');
    const ana = people.add('Ana', 'admin');

    expect(people.verify(maaz.token)).toEqual({ name: 'Maaz', role: 'member', kind: 'person' });
    expect(people.verify(ana.token)).toEqual({ name: 'Ana', role: 'admin', kind: 'person' });
    expect(people.verify(`${maaz.token}x`)).toBeNull();
    expect(people.verify('')).toBeNull();
  });

  it('stops a token working the moment it is revoked', () => {
    const people = new PeopleStore(tempDir(), { ownerName: 'Brandon' });
    const { token } = people.add('Maaz');
    expect(people.verify(token)).not.toBeNull();

    expect(people.revoke('maaz')).toBe(true);
    expect(people.verify(token)).toBeNull();
    expect(people.has('Maaz')).toBe(false);
    expect(people.revoke('Maaz')).toBe(false);
  });

  it('refuses a duplicate name, the owner’s name, and a bad name', () => {
    const people = new PeopleStore(tempDir(), { ownerName: 'Brandon' });
    people.add('Maaz');
    expect(() => people.add('maaz')).toThrow(/already has access/);
    expect(() => people.add('brandon')).toThrow(/owner/);
    expect(() => people.add('')).toThrow(PeopleError);
  });

  it('sees a token another process added, without a restart', () => {
    const dir = tempDir();
    const daemon = new PeopleStore(dir, { ownerName: 'Brandon' });
    expect(daemon.shared).toBe(false);

    // The command line is a second store over the same file.
    const cli = new PeopleStore(dir, { ownerName: 'Brandon' });
    const { token } = cli.add('Maaz');

    expect(daemon.shared).toBe(true);
    expect(daemon.verify(token)?.name).toBe('Maaz');
    cli.revoke('Maaz');
    expect(daemon.verify(token)).toBeNull();
  });

  it('records when a token was last used', () => {
    let now = new Date('2026-09-29T10:00:00Z');
    const people = new PeopleStore(tempDir(), { ownerName: 'Brandon', now: () => now });
    const { token } = people.add('Maaz');
    people.verify(token);
    expect(people.list()[0]!.lastUsedAt).toBe('2026-09-29T10:00:00.000Z');
    now = new Date('2026-09-29T11:00:00Z');
    people.verify(token);
    expect(people.list()[0]!.lastUsedAt).toBe('2026-09-29T11:00:00.000Z');
  });

  it('says so when the file is broken, rather than reading it as nobody', () => {
    const dir = tempDir();
    const people = new PeopleStore(dir, { ownerName: 'Brandon' });
    writeFileSync(people.file, '{ not json');
    expect(() => people.list()).toThrow(/not valid JSON/);
  });

  it('compares the owner token in constant time and exactly', () => {
    expect(sameToken('abc', 'abc')).toBe(true);
    expect(sameToken('abc', 'abd')).toBe(false);
    expect(sameToken('abc', 'abcd')).toBe(false);
  });
});

describe('the lobstack-server command', () => {
  const capture = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, out, err };
  };

  it('adds, lists and revokes, printing the token once', () => {
    const dir = tempDir();
    const add = capture();
    expect(runCli(['token', 'add', 'Maaz', `--data-dir=${dir}`], add.io)).toBe(0);
    const token = add.out.map((l) => l.trim()).find((l) => l.startsWith('lbp_'));
    expect(token).toBeTruthy();

    const list = capture();
    expect(runCli(['token', 'list', `--data-dir=${dir}`], list.io)).toBe(0);
    const listed = list.out.join('\n');
    expect(listed).toContain('Maaz (member)');
    expect(listed).toContain('not used yet');
    // Never the token, never its hash.
    expect(listed).not.toContain(token!);
    expect(listed).not.toContain(hashToken(token!));

    const revoke = capture();
    expect(runCli(['token', 'revoke', 'Maaz', `--data-dir=${dir}`], revoke.io)).toBe(0);
    expect(new PeopleStore(dir, { ownerName: 'Owner' }).verify(token!)).toBeNull();

    const again = capture();
    expect(runCli(['token', 'revoke', 'Maaz', `--data-dir=${dir}`], again.io)).toBe(1);
    expect(again.err.join('\n')).toContain('has no access');
  });

  it('makes an admin with --admin', () => {
    const dir = tempDir();
    const add = capture();
    expect(runCli(['token', 'add', 'Ana', '--admin', `--data-dir=${dir}`], add.io)).toBe(0);
    expect(new PeopleStore(dir, { ownerName: 'Owner' }).list()[0]!.role).toBe('admin');
  });
});

describe('slowing down wrong tokens', () => {
  it('locks a place out after too many wrong tokens, and doubles the wait each time', () => {
    let now = 0;
    const limiter = new AuthLimiter({ maxFailures: 3, windowMs: 60_000, baseLockoutMs: 1_000, now: () => now });

    expect(limiter.fail('1.2.3.4').allowed).toBe(true);
    expect(limiter.fail('1.2.3.4').allowed).toBe(true);
    expect(limiter.fail('1.2.3.4')).toEqual({ allowed: false, retryAfterMs: 1_000 });
    expect(limiter.check('1.2.3.4')).toEqual({ allowed: false, retryAfterMs: 1_000 });
    // Somebody else is not affected.
    expect(limiter.check('5.6.7.8').allowed).toBe(true);

    now = 1_000;
    expect(limiter.check('1.2.3.4').allowed).toBe(true);
    limiter.fail('1.2.3.4');
    limiter.fail('1.2.3.4');
    expect(limiter.fail('1.2.3.4')).toEqual({ allowed: false, retryAfterMs: 2_000 });
  });

  it('forgets failures outside the window, and forgives a right token', () => {
    let now = 0;
    const limiter = new AuthLimiter({ maxFailures: 2, windowMs: 1_000, now: () => now });
    limiter.fail('a');
    now = 5_000;
    expect(limiter.fail('a').allowed).toBe(true);
    limiter.succeed('a');
    expect(limiter.fail('a').allowed).toBe(true);
  });

  it('caps the wait', () => {
    let now = 0;
    const limiter = new AuthLimiter({ maxFailures: 1, baseLockoutMs: 1_000, maxLockoutMs: 4_000, now: () => now });
    for (const expected of [1_000, 2_000, 4_000, 4_000]) {
      const v = limiter.fail('a');
      expect(v).toEqual({ allowed: false, retryAfterMs: expected });
      now += expected;
    }
  });

  it('never lets its table grow without bound, and never forgets a lockout to make room', () => {
    let now = 0;
    const limiter = new AuthLimiter({ maxFailures: 2, maxEntries: 3, baseLockoutMs: 10_000, now: () => now });
    limiter.fail('locked');
    limiter.fail('locked');
    now = 1;
    // One wrong token each: remembered, not locked out, so these are the ones to go.
    for (let i = 0; i < 10; i++) limiter.fail(`x${i}`);
    expect(limiter.size).toBeLessThanOrEqual(3);
    expect(limiter.check('locked').allowed).toBe(false);

    // Even when every entry is a lockout, the table stays bounded.
    const all = new AuthLimiter({ maxFailures: 1, maxEntries: 3, now: () => now });
    for (let i = 0; i < 10; i++) all.fail(`y${i}`);
    expect(all.size).toBeLessThanOrEqual(3);
  });

  it('reads X-Forwarded-For only when told a proxy is trusted', () => {
    const req = { socket: { remoteAddress: '10.0.0.1' }, headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } };
    expect(remoteKey(req, false)).toBe('10.0.0.1');
    expect(remoteKey(req, true)).toBe('203.0.113.9');
  });
});
