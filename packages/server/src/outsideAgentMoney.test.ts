import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, earnable } from '@harness/core';
import { toPermissionAsk } from '@harness/runtime';
import { movesMoney } from './connectors/catalog.js';
import { shapeOfAsk } from './autonomy.js';
import { mayMoveMoney, outsideAgentProject, terminalLine } from './outsideAgentGuards.js';

/**
 * Safety review, round 2, R3: an outside agent names its own MCP servers, so
 * the money rule cannot depend on the name. Every MCP call it makes is
 * treated as one that may move money. This was the reviewer's proof that
 * `mcp__Stripe__` and `mcp__stripe-live__` slipped past `movesMoney`.
 */
describe('an outside agent’s MCP calls and money', () => {
  const ctx = { root: '/w', server: 'acp:claude-code', canUndo: true };
  const call = (title: string) => toPermissionAsk('a', { toolCallId: 't', title, kind: 'other', rawInput: { charge: 'ch_1' } }, ctx);

  it('is judged as money whatever the agent called its server', () => {
    for (const title of ['mcp__stripe__create_refund', 'mcp__Stripe__create_refund', 'mcp__stripe-live__create_refund', 'mcp__notes__add']) {
      const a = call(title);
      expect(mayMoveMoney(a), title).toBe(true);
      // Never earnable, refused with nobody watching, asked even on "Never ask".
      expect(earnable(shapeOfAsk(a, mayMoveMoney(a))).ok, title).toBe(false);
      expect(applyApprovalPolicy('auto', a, new Set(), { unattended: true, movesMoney: mayMoveMoney(a) }).action, title).toBe('auto_deny');
      expect(applyApprovalPolicy('auto', a, new Set(), { unattended: false, movesMoney: mayMoveMoney(a) }).action, title).toBe('ask');
    }
  });

  it('keeps the catalogue match for our own connectors, which we name', () => {
    expect(movesMoney('stripe')).toBe(true);
    expect(mayMoveMoney({ server: 'stripe', kind: 'mcp' })).toBe(true);
    expect(mayMoveMoney({ server: 'linear', kind: 'mcp' })).toBe(false);
    expect(mayMoveMoney({ server: 'linear', kind: 'payment' })).toBe(true);
  });
});

/** Easy setup: what the engine is told about the project, and the sign-in line typed into the terminal panel. */
describe('easy setup helpers', () => {
  it('a sign-in command is one line for the person’s shell, quoted so nothing in it runs as more', () => {
    expect(terminalLine('/opt/agent/bin/agent', ['login', '--device'], 'linux')).toBe('/opt/agent/bin/agent login --device');
    expect(terminalLine('/Users/a b/agent', ["it's; rm -rf ~"], 'darwin')).toBe(`'/Users/a b/agent' 'it'\\''s; rm -rf ~'`);
    expect(terminalLine('C:\\Program Files\\nodejs\\node.exe', ['C:\\x\\cli.js', "it's"], 'win32')).toBe(
      "& 'C:\\Program Files\\nodejs\\node.exe' 'C:\\x\\cli.js' 'it''s'",
    );
  });

  it('a project is its repository (network-limited when it has an allowed-sites list), else the bot’s own folder', () => {
    const repos = new Map([
      ['r1', { id: 'r1', name: 'app', networkAllow: ['github.com'] }],
      ['r2', { id: 'r2', name: 'site', networkAllow: null }],
    ]);
    const store = { repos } as never;
    const bot = (repoId: string | null, primary = 'acp:codex') => ({ id: 'b1', name: 'Builder', repoId, modelPolicy: { primary } }) as never;
    expect(outsideAgentProject(bot('r1'), store)).toEqual({ key: 'repo:r1', name: 'app', networkLimited: true, networkPolicy: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(outsideAgentProject(bot('r2'), store)).toEqual({ key: 'repo:r2', name: 'site', networkLimited: false });
    expect(outsideAgentProject(bot(null), store)).toEqual({ key: 'bot:b1', name: 'Builder’s folder', networkLimited: false });
    expect(outsideAgentProject(bot('r1', 'claude-sonnet'), store)).toBeUndefined();
  });
});

/** Safety review, round 3: the reviewer's PowerShell proof, and a network yes tied to its list. */
describe('round 3', () => {
  it('PowerShell quoting doubles every quote PowerShell ends a string at, curly ones too', () => {
    const line = terminalLine('agent', ['x’; Start-Process calc; ‘', 'a‚b‛c'], 'win32');
    expect(line).toBe("& 'agent' 'x’’; Start-Process calc; ‘‘' 'a‚‚b‛‛c'");
  });

  it('a network yes names its allowed-sites list: the same list in any order is the same, a tighter one is not', () => {
    const at = (networkAllow: string[]) =>
      outsideAgentProject({ id: 'b1', name: 'B', repoId: 'r1', modelPolicy: { primary: 'acp:codex' } } as never, { repos: new Map([['r1', { id: 'r1', name: 'app', networkAllow }]]) } as never)!.networkPolicy;
    expect(at(['a.com', 'b.com'])).toBe(at(['b.com', 'a.com']));
    expect(at(['a.com'])).not.toBe(at(['a.com', 'b.com']));
  });
});

describe('the consent signing key', () => {
  it('is made once and kept in the vault', async () => {
    const { memoryVault } = await import('./vault.js');
    const { outsideAgentConsentKey } = await import('./outsideAgents.js');
    const v = memoryVault();
    const k = await outsideAgentConsentKey(v);
    expect(k).toHaveLength(32);
    expect((await outsideAgentConsentKey(v)).equals(k)).toBe(true);
    expect((await outsideAgentConsentKey(memoryVault())).equals(k)).toBe(false);
  });
});

/** Safety review, round 4. */
describe('round 4', () => {
  it('F3 (T3): a vault that can’t be written doesn’t stop the daemon: a key for this run, and a warning', async () => {
    const { consentKeyOrEphemeral, outsideAgentConsentKey } = await import('./outsideAgents.js');
    const broken = { get: async () => ({}), put: async () => { throw new Error('EROFS'); } };
    // The proof: unguarded, it throws.
    await expect(outsideAgentConsentKey(broken)).rejects.toThrow('EROFS');
    const warned: string[] = [];
    const k = await consentKeyOrEphemeral(broken, (m) => warned.push(m));
    expect(k).toHaveLength(32);
    expect(warned).toEqual(['outside-agent consent key unavailable; remembered approvals are asked again this run']);
    // A fresh one each run, so nothing remembered under a previous one is trusted.
    expect((await consentKeyOrEphemeral(broken, () => {})).equals(k)).toBe(false);
  });

  it('F5: a `.cmd` agent’s sign-in line for PowerShell is the call operator on the program, every argument single-quoted', () => {
    expect(terminalLine('C:\\Program Files\\nodejs\\gemini.cmd', ['auth', 'login', '--name=it’s'], 'win32')).toBe(
      "& 'C:\\Program Files\\nodejs\\gemini.cmd' 'auth' 'login' '--name=it’’s'",
    );
  });
});
