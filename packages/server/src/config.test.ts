import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, portOf, tokenOf } from './config.js';

/* A daemon that can't be reached, or that anyone can get into, says so before it starts (#215). */

const dirs: string[] = [];
const kept = { ...process.env };
afterEach(() => {
  process.env = { ...kept };
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const load = (...args: string[]): ReturnType<typeof loadConfig> => {
  const dir = mkdtempSync(join(tmpdir(), 'config-'));
  dirs.push(dir);
  return loadConfig([`--data-dir=${dir}`, '--engine=mock', ...args]);
};

describe('the port', () => {
  it.each(['0', '8787', '65535', ' 8788 '])('takes %s', (said) => expect(portOf(said)).toBe(Number(said)));
  it.each(['', 'abc', '-1', '65536', '80.5', '1e3', '0x50', '8787x', 'NaN'])('refuses “%s”, and says what to set', (said) => {
    expect(() => portOf(said)).toThrow(/HARNESS_PORT to a whole number from 0 to 65535/);
  });
  it('is read from the environment when it starts', () => {
    process.env.HARNESS_PORT = 'eighty';
    expect(() => load()).toThrow(/“?eighty/);
  });
});

describe('a token somebody chose', () => {
  it.each(['', '   ', 'hunter2'])('refuses “%s”, and says how to make one', (said) => {
    expect(() => tokenOf(said)).toThrow(/openssl rand -base64 32/);
  });
  it('never repeats it', () => {
    expect(() => tokenOf('hunter2')).toThrow(expect.objectContaining({ message: expect.not.stringContaining('hunter2') }));
  });
  it('takes a good one, and makes one when there is none', () => {
    process.env.HARNESS_TOKEN = 'ci-token-not-a-secret';
    expect(load().token).toBe('ci-token-not-a-secret');
    delete process.env.HARNESS_TOKEN;
    expect(load().token.length).toBeGreaterThan(20);
  });
});
