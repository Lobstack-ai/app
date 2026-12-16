import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { OUTSIDE_AGENTS, OutsideAgentCatalog } from './acpAgents.js';
import { HERMES_PIN, hermesPaths, pythonFits, pythonVersion } from './hermesInstall.js';
import hermesLock from './adapters/hermes/lock.json';

/**
 * Hermes from Settings › Runtime: installed by Lobstack into its own folder
 * with the person's Python, from a hashed lock, as the npm adapters are.
 */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hermes-install-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const hermes = OUTSIDE_AGENTS.find((e) => e.id === 'hermes')!;

describe('the lock', () => {
  it('pins hermes-agent[acp] at the version the pin names, and every package with a hash', () => {
    expect(hermesLock.package).toBe('hermes-agent[acp]');
    expect(HERMES_PIN.version).toBe(hermesLock.version);
    const lines = hermesLock.requirements.split('\n');
    const pins = lines.filter((l) => /^[a-z0-9][a-z0-9._-]*==/i.test(l));
    expect(pins.some((l) => l.startsWith(`hermes-agent==${HERMES_PIN.version}`))).toBe(true);
    expect(pins.some((l) => l.startsWith('agent-client-protocol=='))).toBe(true);
    // Each pin is followed by at least one hash before the next pin.
    const blocks = hermesLock.requirements.split(/\n(?=[a-z0-9][a-z0-9._-]*==)/i).filter((b) => /==/.test(b));
    expect(blocks.length).toBe(pins.length);
    for (const b of blocks) expect(b, b.split('\n')[0]).toMatch(/--hash=sha256:[0-9a-f]{64}/);
  });
});

describe('which Python it can use', () => {
  it('3.11 to 3.13, as Hermes 0.19.0 says', () => {
    expect(pythonFits(pythonVersion('Python 3.12.7'))).toBe(true);
    expect(pythonFits(pythonVersion('Python 3.11.0'))).toBe(true);
    expect(pythonFits(pythonVersion('Python 3.13.18'))).toBe(true);
    expect(pythonFits(pythonVersion('Python 3.10.4'))).toBe(false);
    expect(pythonFits(pythonVersion('Python 3.14.0'))).toBe(false);
    expect(pythonFits(pythonVersion('not python'))).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('the Hermes row in the catalogue', () => {
  /** A folder with a stand-in `python3.12` that only answers `--version`. */
  function fakePython(version: string): string {
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    const p = join(bin, 'python3.12');
    writeFileSync(p, `#!/bin/sh\necho "Python ${version}"\n`);
    chmodSync(p, 0o755);
    return bin;
  }
  const catalog = (path: string) => new OutsideAgentCatalog({ entries: [hermes], adapterDir: join(dir, 'adapters'), env: { PATH: path, HOME: dir }, npm: null });

  it('with a Python it can use: offered for install, pinned, with its setup and its mode that asks', async () => {
    const [l] = await catalog(fakePython('3.12.4')).launches();
    expect(l).toMatchObject({ id: 'hermes', installed: false, args: ['acp'], programArgs: ['acp'], terminalSignIn: [['--setup']], askingModes: ['default'], workDirEnv: 'TERMINAL_CWD', overlappedStdin: true });
    expect(l!.install).toMatchObject({ sizeMb: HERMES_PIN.sizeMb, what: `hermes-agent[acp]==${HERMES_PIN.version}` });
    expect(l!.command).toBe(hermesPaths(join(dir, 'adapters')).hermes);
  });

  it('with no Python it can use: says where to get it, as before', async () => {
    const [l] = await catalog(fakePython('3.9.1')).launches();
    expect(l).toMatchObject({ id: 'hermes', installed: false, installHelp: { url: hermes.homepage } });
    expect(l!.install).toBeUndefined();
  });

  it('once installed in our folder: run from there, after its own check', async () => {
    const p = hermesPaths(join(dir, 'adapters'));
    mkdirSync(join(p.root, 'bin'), { recursive: true });
    writeFileSync(p.hermes, '#!/bin/sh\necho 0.19.0\n');
    chmodSync(p.hermes, 0o755);
    writeFileSync(p.done, 'hermes-agent[acp]==0.19.0\n');
    const [l] = await catalog(fakePython('3.12.4')).launches();
    expect(l).toMatchObject({ id: 'hermes', installed: true, command: p.hermes, args: ['acp'] });
    expect(await l!.verify!()).toBeNull();
  });
});
