import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { consentSentence, type OutsideAgentConsent } from '@harness/core';
import { ConsentStore, networkKey, settingsKey } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { dispatch, type RpcDeps } from './rpc.js';
import { outsideAgentConsentFile, outsideAgentConsents } from './outsideAgents.js';

/**
 * Settings › Permissions › Outside agents (Brandon, 2026-11-27): each
 * remembered yes in plain words, with a Forget that takes effect at once.
 */

const KEY = Buffer.alloc(32, 11);
let dir: string;
let store: Store;
let consents: ConsentStore;
let deps: RpcDeps;
let repoId: string;
let botId: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rpc-outside-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  repoId = store.repos.create({ name: 'my-repo', remoteUrl: 'file:///nowhere', defaultBranch: 'main' }).id;
  botId = store.bots.create({ name: 'Builder', role: '', systemPrompt: '' }).id;
  consents = outsideAgentConsents(dir, KEY);
  deps = { store, outsideAgentConsents: consents } as unknown as RpcDeps;
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const list = async (d: RpcDeps = deps): Promise<OutsideAgentConsent[]> => (await dispatch('outsideAgents.consents.list', {}, d)) as OutsideAgentConsent[];
const words = (c: OutsideAgentConsent): string => {
  const s = consentSentence(c);
  return `${s.before}${s.place}${s.after}`;
};

describe('outsideAgents.consents.list', () => {
  it('says each yes in plain words', async () => {
    consents.grant(settingsKey(`repo:${repoId}`, 'claude-code', 'a1b2c3d4e5f60718293a4b5c6d7e8f90'));
    consents.grant(networkKey(`repo:${repoId}`, 'claude-code', '0123456789abcdef'));
    consents.grant(settingsKey(`bot:${botId}`, 'codex', 'ffeeddccbbaa99887766554433221100'));
    const rows = await list();
    expect(rows.map(words).sort()).toEqual([
      'Claude Code may run in my-repo outside your allowed sites',
      'Claude Code may start in my-repo with its project settings',
      'Codex may start in Builder’s folder with its project settings',
    ]);
    expect(rows.every((r) => r.at && !Number.isNaN(Date.parse(r.at)))).toBe(true);
  });

  it('never sends a key, a content hash or a signature', async () => {
    const hash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const list16 = '0123456789abcdef';
    consents.grant(settingsKey(`repo:${repoId}`, 'claude-code', hash));
    consents.grant(networkKey(`repo:${repoId}`, 'codex', list16));
    const rows = await list();
    const wire = JSON.stringify(rows);
    expect(wire).not.toContain(hash);
    expect(wire).not.toContain(list16);
    expect(wire).not.toContain(repoId);
    expect(wire).not.toContain('settings:');
    expect(wire).not.toContain('network:');
    expect(wire).not.toMatch(/[0-9a-f]{64}/);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(['agentName', 'at', 'id', 'kind', 'place']);
  });

  it('lists only yeses signed with the daemon’s key', async () => {
    new ConsentStore(outsideAgentConsentFile(dir), Buffer.alloc(32, 99)).grant(settingsKey(`repo:${repoId}`, 'codex', 'aa'));
    expect(await list()).toEqual([]);
  });

  it('names a project from another workspace without guessing at it', async () => {
    consents.grant(settingsKey('repo:not-here', 'hermes', 'aa'));
    expect((await list()).map(words)).toEqual(['Hermes Agent may start in a project that isn’t in this workspace with its project settings']);
  });

  it('is empty on a daemon with no store', async () => {
    expect(await list({ store } as unknown as RpcDeps)).toEqual([]);
  });
});

describe('outsideAgents.consents.forget', () => {
  it('forgets exactly that yes, at once: what the engine reads asks again', async () => {
    const settings = settingsKey(`repo:${repoId}`, 'claude-code', 'aa');
    // An unlimited list's key ends in ':', a prefix of the limited one's: forgetting one must not take the other.
    const open = networkKey(`repo:${repoId}`, 'claude-code', '');
    const limited = networkKey(`repo:${repoId}`, 'claude-code', 'bb');
    for (const k of [settings, open, limited]) consents.grant(k);
    // The engine's own store: the same file and key, another object.
    const engine = new ConsentStore(outsideAgentConsentFile(dir), KEY);
    const rows = await list();
    expect(rows).toHaveLength(3);
    const target = rows.find((r) => r.kind === 'settings')!;
    const left = (await dispatch('outsideAgents.consents.forget', { id: target.id }, deps)) as OutsideAgentConsent[];
    expect(left).toHaveLength(2);
    expect(left.some((r) => r.id === target.id)).toBe(false);
    expect(engine.has(settings)).toBe(false);
    expect(engine.has(open)).toBe(true);
    expect(engine.has(limited)).toBe(true);

    // Each network row forgets only itself.
    const before = (await list()).filter((r) => r.kind === 'network');
    await dispatch('outsideAgents.consents.forget', { id: before[0]!.id }, deps);
    expect([engine.has(open), engine.has(limited)].filter(Boolean)).toHaveLength(1);
  });

  it('says so for a row that is already gone', async () => {
    await expect(dispatch('outsideAgents.consents.forget', { id: 'nope' }, deps)).rejects.toThrow(/isn’t remembered/);
  });

  it('is an admin’s, on a shared server', async () => {
    consents.grant(settingsKey(`repo:${repoId}`, 'codex', 'aa'));
    const [row] = await list();
    await expect(
      dispatch('outsideAgents.consents.forget', { id: row!.id }, deps, { name: 'maaz', role: 'member', kind: 'person' }),
    ).rejects.toThrow(/Only an admin/);
    expect(await list()).toHaveLength(1);
    await dispatch('outsideAgents.consents.forget', { id: row!.id }, deps, { name: 'owner', role: 'admin', kind: 'owner' });
    expect(await list()).toEqual([]);
  });
});

describe('runtimes.setup', () => {
  const calls: string[] = [];
  let n = 0;
  const live = new Set<string>();
  const terminal = {
    available: () => true,
    open: (i: { title?: string; signIn?: boolean }) => {
      const terminalId = `t${++n}`;
      live.add(terminalId);
      calls.push(`open ${i.title}${i.signIn ? ' (sign-in)' : ''}`);
      return { terminalId, shell: 'pwsh.exe' };
    },
    input: (_id: string, text: string) => void calls.push(`type ${text}`),
    list: () => [...live].map((terminalId) => ({ terminalId })),
    // Resolves once the closed terminal's tree is stopped, a moment later, as the real hub's does.
    close: (id: string) =>
      new Promise<void>((done) => {
        live.delete(id);
        calls.push(`close ${id}`);
        setTimeout(() => {
          calls.push(`stopped ${id}`);
          done();
        }, 5);
      }),
  };
  const runtime = {
    setupAgent: async (model: string, action: string, ctx?: { openTerminal?: (c: string, a: readonly string[], t: string) => Promise<boolean> }) => {
      calls.push(`${model} ${action}`);
      if (action === 'sign_in') {
        const opened = await ctx?.openTerminal?.('claude', ['auth', 'login'], 'Sign in to Claude Code');
        return opened ? { ok: true, state: 'signing_in' as const, message: 'Finish signing in.' } : { ok: false, state: 'error' as const, message: 'No terminal.', detail: 'token ghp_0123456789abcdefghijklmnopqrstuvwxyzAB' };
      }
      return { ok: true, state: 'ready' as const, message: 'Done.' };
    },
    models: async () => [{ id: 'acp:claude-code', name: 'Claude Code' }],
  };
  beforeEach(() => {
    calls.splice(0);
    live.clear();
    n = 0;
  });

  it('runs the step on the outside-agent engine and sends the runtimes back with how it went', async () => {
    const d = { ...deps, runtime, terminal } as unknown as RpcDeps;
    const r = (await dispatch('runtimes.setup', { runtime: 'acp:claude-code', action: 'install' }, d)) as { ok: boolean; models: unknown[] };
    expect(r).toMatchObject({ ok: true, state: 'ready', message: 'Done.', models: [{ id: 'acp:claude-code' }] });
    expect(calls).toEqual(['acp:claude-code install']);
  });

  it('a terminal sign-in opens in the terminal panel, typed for the person’s own shell', async () => {
    const d = { ...deps, runtime, terminal } as unknown as RpcDeps;
    await dispatch('runtimes.setup', { runtime: 'acp:claude-code', action: 'sign_in' }, d);
    expect(calls[0]).toBe('acp:claude-code sign_in');
    expect(calls[1]).toBe('open Sign in to Claude Code (sign-in)');
    expect(calls[2]).toMatch(/claude.*auth.*login/);
  });

  it('ROOT CAUSE (nothing to see): the answer names the terminal, and it is marked a sign-in, so the window brings the panel up on it', async () => {
    const d = { ...deps, runtime, terminal } as unknown as RpcDeps;
    const r = await dispatch('runtimes.setup', { runtime: 'acp:claude-code', action: 'sign_in' }, d);
    expect(r).toMatchObject({ ok: true, state: 'signing_in', terminalId: 't1' });
  });

  it('pressing Sign in again replaces the first sign-in terminal rather than piling them up', async () => {
    const d = { ...deps, runtime, terminal } as unknown as RpcDeps;
    await dispatch('runtimes.setup', { runtime: 'acp:claude-code', action: 'sign_in' }, d);
    const again = await dispatch('runtimes.setup', { runtime: 'acp:claude-code', action: 'sign_in' }, d);
    expect(calls).toContain('close t1');
    expect(again).toMatchObject({ terminalId: 't2' });
    expect([...live]).toEqual(['t2']);
    // The first login is stopped before the second terminal opens: two logins never wait on one sign-in port.
    expect(calls.indexOf('stopped t1')).toBeGreaterThan(-1);
    expect(calls.indexOf('stopped t1')).toBeLessThan(calls.lastIndexOf('open Sign in to Claude Code (sign-in)'));
  });

  it('a failure keeps its Copy details, redacted', async () => {
    const off = { ...terminal, available: () => false };
    const d = { ...deps, runtime, terminal: off } as unknown as RpcDeps;
    const r = (await dispatch('runtimes.setup', { runtime: 'acp:claude-code', action: 'sign_in' }, d)) as { detail?: string; terminalId?: string };
    expect(r).toMatchObject({ ok: false, state: 'error' });
    expect(r.terminalId).toBeUndefined();
    expect(r.detail).toBeDefined();
    expect(r.detail).not.toContain('ghp_0123456789abcdefghijklmnopqrstuvwxyzAB');
  });

  it('refuses anything that isn’t an agent program, or a step it doesn’t know', async () => {
    const d = { ...deps, runtime } as unknown as RpcDeps;
    await expect(dispatch('runtimes.setup', { runtime: 'copilot', action: 'install' }, d)).rejects.toThrow(/agent program/);
    await expect(dispatch('runtimes.setup', { runtime: 'acp:codex', action: 'uninstall' } as never, d)).rejects.toThrow(/agent program/);
    expect(calls).toEqual([]);
  });

  it('is the owner’s on a shared server', async () => {
    const d = { ...deps, runtime, caller: { role: 'member' } } as unknown as RpcDeps;
    await expect(dispatch('runtimes.setup', { runtime: 'acp:codex', action: 'install' }, d)).rejects.toThrow(/admin/);
  });
});
