import { mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLogger, logFiles } from './logger.js';
import { forgetSecretsForRedaction, rememberSecretForRedaction } from './vault.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'harness-log-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  forgetSecretsForRedaction();
});

const read = (): Array<Record<string, unknown>> =>
  readFileSync(join(dir, 'daemon.log'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

describe('the log file', () => {
  it('writes one JSON object per line', () => {
    const log = createLogger({ dir, level: 'info', console: false });
    log.info('daemon', 'starting', { port: 8787 });
    log.error('ws', 'send failed', { err: new Error('socket closed') });

    const lines = read();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ level: 'info', scope: 'daemon', msg: 'starting', port: 8787 });
    expect(lines[1]).toMatchObject({ level: 'error', scope: 'ws' });
    // An error keeps its stack, which is the only reason to log one.
    expect((lines[1]!['err'] as Record<string, unknown>)['stack']).toContain('socket closed');
  });

  it('honours the level, so `off` writes nothing at all', () => {
    const quiet = createLogger({ dir, level: 'off', console: false });
    quiet.error('daemon', 'this should not reach disk');
    expect(quiet.file).toBeNull();
    expect(logFiles(dir)).toHaveLength(0);

    const warnOnly = createLogger({ dir, level: 'warn', console: false });
    warnOnly.info('daemon', 'chatter');
    warnOnly.warn('daemon', 'worth knowing');
    expect(read().map((l) => l['msg'])).toEqual(['worth knowing']);
  });

  /*
   * The one that matters.
   *
   * This file exists so a user can email us their log. If a connector token can
   * reach it, we have built a way for people to mail us their credentials. The
   * redactor is a backstop rather than permission to log secrets, but a
   * backstop that is not tested is a hope.
   */
  it('never writes a known secret, however it got into the line', () => {
    // A shape the patterns recognise.
    rememberSecretForRedaction('github_pat_11ABCDEFG_supersecretvalue');
    const log = createLogger({ dir, level: 'info', console: false });

    log.info('connector', 'spawning github_pat_11ABCDEFG_supersecretvalue');
    log.warn('connector', 'failed', { command: 'npx -y server --token github_pat_11ABCDEFG_supersecretvalue' });
    log.error('connector', 'threw', {
      err: new Error('bad credential github_pat_11ABCDEFG_supersecretvalue'),
    });

    const raw = readFileSync(join(dir, 'daemon.log'), 'utf8');
    expect(raw).not.toContain('supersecretvalue');
    expect(raw).toContain('connector');
  });

  /*
   * The harder half.
   *
   * A Postgres password has no recognisable shape, so no pattern can catch it.
   * The vault registers whatever it stores, and that is what makes this work --
   * without it, `postgresql://user:hunter2correct@host/db` went to disk whole.
   */
  it('redacts a shapeless secret because the vault registered it', () => {
    rememberSecretForRedaction('hunter2correcthorsebattery');
    const log = createLogger({ dir, level: 'info', console: false });
    log.warn('connector', 'postgres refused the connection', {
      dsn: 'postgresql://app:hunter2correcthorsebattery@db.internal:5432/prod',
    });

    const raw = readFileSync(join(dir, 'daemon.log'), 'utf8');
    expect(raw).not.toContain('hunter2correcthorsebattery');
    expect(raw).toContain('[redacted]');
    // Still useful: the host and the failure survive.
    expect(raw).toContain('db.internal');
  });

  it('ignores values too short to redact safely', () => {
    // Blanking every occurrence of "abc" would destroy the log to protect
    // something that is not a credential.
    rememberSecretForRedaction('abc');
    const log = createLogger({ dir, level: 'info', console: false });
    log.info('daemon', 'abc appears in ordinary words like abcess');
    expect(readFileSync(join(dir, 'daemon.log'), 'utf8')).toContain('abcess');
  });

  it('rotates rather than filling the disk', () => {
    const log = createLogger({ dir, level: 'info', console: false });
    // Push past the 2 MB threshold; each line is roughly 4 kB.
    const filler = 'x'.repeat(4000);
    for (let i = 0; i < 700; i += 1) log.info('bulk', filler);

    const files = logFiles(dir);
    expect(files.length).toBeGreaterThan(1);
    expect(files).toContain('daemon.log');
    expect(files).toContain('daemon.1.log');
    // And it is bounded: five files at ~2 MB, not one at 3 GB.
    expect(files.length).toBeLessThanOrEqual(5);
  });

  it('does not take the daemon down when it cannot write', () => {
    // A path that is a file, not a directory: mkdir will fail.
    const blocked = join(dir, 'not-a-dir');
    writeFileSync(blocked, 'in the way');
    const log = createLogger({ dir: blocked, level: 'info', console: false });
    expect(log.file).toBeNull();
    expect(() => log.error('daemon', 'still runs')).not.toThrow();
    expect(statSync(blocked).isFile()).toBe(true);
  });
});
