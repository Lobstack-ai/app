import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { OUTSIDE_AGENTS, OutsideAgentCatalog, commandFor, findOnPath, type OutsideAgentEntry } from './acpAgents.js';

/**
 * The catalogue of outside agents and the check for which are installed.
 */

let dir: string;
let bin: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acp-agents-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A program on our fake PATH that prints a version. */
function install(name: string, executable = true): string {
  const p = join(bin, name);
  writeFileSync(p, `#!/bin/sh\necho "${name} 1.2.3"\n`);
  chmodSync(p, executable ? 0o755 : 0o644);
  return p;
}

const env = (): NodeJS.ProcessEnv => ({ PATH: bin });

describe('the catalogue', () => {
  it('has every agent the plan names, at least', () => {
    const ids = OUTSIDE_AGENTS.map((a) => a.id);
    for (const want of ['claude-code', 'codex', 'gemini', 'copilot', 'opencode', 'cursor', 'hermes', 'goose', 'qwen-code', 'kiro', 'junie', 'auggie', 'amp', 'mistral-vibe']) {
      expect(ids).toContain(want);
    }
    expect(OUTSIDE_AGENTS.length).toBeGreaterThanOrEqual(30);
  });

  it('has unique ids that are safe in a model id, and no program claimed by two agents', () => {
    const ids = OUTSIDE_AGENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    const bins = OUTSIDE_AGENTS.flatMap((a) => a.detect);
    expect(new Set(bins).size).toBe(bins.length);
  });

  it('cites an official source for every launch command, and pins every adapter', () => {
    for (const a of OUTSIDE_AGENTS) {
      expect(a.source).toMatch(/^https:\/\/(github\.com\/agentclientprotocol\/registry\/blob\/[0-9a-f]{40}\/[a-z0-9-]+\/agent\.json|hermes-agent\.nousresearch\.com\/docs\/)/);
      expect(a.homepage).toMatch(/^https:\/\//);
      expect(a.auth.length).toBeGreaterThan(10);
      if (a.launch.kind === 'npx') expect(a.launch.package).toMatch(/@\d+\.\d+\.\d+$/);
    }
  });

  it('runs Hermes as `hermes acp`, its documented command', () => {
    const hermes = OUTSIDE_AGENTS.find((a) => a.id === 'hermes')!;
    expect(hermes.detect).toEqual(['hermes']);
    expect(hermes.launch).toEqual({ kind: 'bin', args: ['acp'] });
  });
});

describe('finding programs', () => {
  it('finds an executable on PATH and ignores one that is not', async () => {
    const p = install('goose');
    install('opencode', false);
    expect(await findOnPath('goose', env())).toBe(p);
    expect(await findOnPath('opencode', env())).toBeNull();
    expect(await findOnPath('nope', env())).toBeNull();
  });

  it('starts a Windows .cmd through cmd.exe', () => {
    expect(commandFor('C:\\npm\\gemini.cmd', ['--acp'], 'win32', { ComSpec: 'C:\\Windows\\cmd.exe' })).toEqual({
      command: 'C:\\Windows\\cmd.exe',
      args: ['/d', '/s', '/c', '"C:\\npm\\gemini.cmd"', '--acp'],
    });
    expect(commandFor('/usr/bin/goose', ['acp'], 'linux')).toEqual({ command: '/usr/bin/goose', args: ['acp'] });
  });
});

describe('what is installed', () => {
  it('lists only what is on PATH, so the picker never fills with agents nobody can run', async () => {
    const goose = install('goose');
    install('claude');
    const npx = install('npx');
    const catalog = new OutsideAgentCatalog({ env: env(), probeVersions: false });
    const launches = await catalog.launches();
    expect(launches.map((l) => l.id).sort()).toEqual(['claude-code', 'goose']);
    expect(launches.find((l) => l.id === 'goose')).toEqual({ id: 'goose', name: 'goose (your login)', command: goose, args: ['acp'] });
    // Claude Code is its own CLI on PATH, run through the official adapter with the person's npx.
    expect(launches.find((l) => l.id === 'claude-code')).toMatchObject({ command: npx, args: ['-y', '@agentclientprotocol/claude-agent-acp@0.109.1'] });
  });

  it('leaves out an adapter agent when there is no npx to run its adapter', async () => {
    install('codex');
    const catalog = new OutsideAgentCatalog({ env: env(), npx: null, probeVersions: false });
    expect(await catalog.launches()).toEqual([]);
  });

  it('is cached, and looks again after refresh', async () => {
    let t = 0;
    const catalog = new OutsideAgentCatalog({ env: env(), probeVersions: false, ttlMs: 1000, now: () => t });
    expect(await catalog.launches()).toEqual([]);
    install('hermes');
    expect(await catalog.launches()).toEqual([]);
    t = 2000;
    expect((await catalog.launches()).map((l) => l.id)).toEqual(['hermes']);
    rmSync(join(bin, 'hermes'));
    expect((await catalog.launches()).map((l) => l.id)).toEqual(['hermes']);
    catalog.refresh();
    expect(await catalog.launches()).toEqual([]);
  });

  it('asks a found agent its version in the background', async () => {
    install('kilo');
    const entries: OutsideAgentEntry[] = OUTSIDE_AGENTS.filter((a) => a.id === 'kilo');
    const catalog = new OutsideAgentCatalog({ env: env(), entries, ttlMs: 0 });
    await catalog.detected();
    let version: string | null = null;
    for (let i = 0; i < 100 && !version; i++) {
      await new Promise((r) => setTimeout(r, 20));
      version = (await catalog.detected())[0]?.version ?? null;
    }
    expect(version).toBe('kilo 1.2.3');
  });
});
