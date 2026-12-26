import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent, StartSessionSpec } from '@harness/core';
import { createAcpRuntime } from './acp.js';
import { findOffered, idOfOffered, rateLimitOf, wayStopOf } from './acpPlans.js';
import { claudePlanName, codexUse } from './planPrograms.js';
import { copilotStop, copilotUse } from './copilot.js';

/* The rows claude-agent-acp 0.109.1 and codex-acp 2.9.0 really send. */
const CLAUDE = [
  { value: 'default', name: 'Default (recommended)', description: 'Opus' },
  { value: 'opus', name: 'Opus 5.5', description: 'Opus 5.5 · Best for everyday, complex tasks' },
  { value: 'sonnet', name: 'Sonnet 5.5', description: null },
];
const CODEX = [{ value: 'gpt-6.2-sol', name: '6.2 Sol', description: null }];

describe('what a program says about its models', () => {
  it('reads the version behind Claude Code’s family names', () => {
    expect(CLAUDE.map(idOfOffered)).toEqual([null, 'claude-opus-5-5', 'claude-sonnet-5-5']);
    expect(findOffered(CLAUDE, 'claude-opus-5-5')?.value).toBe('opus');
    expect(findOffered(CLAUDE, 'claude-opus-5.5')?.value).toBe('opus');
    expect(findOffered(CLAUDE, 'claude-opus-5-6')).toBeUndefined();
    expect(findOffered(CODEX, 'gpt-6.2-sol')?.value).toBe('gpt-6.2-sol');
  });

  it('reads how much of a plan is used, and never guesses', () => {
    expect(rateLimitOf({ '_claude/rateLimit': { status: 'allowed_warning', utilization: 0.82, resetsAt: 1_798_318_800 } })).toEqual({ share: 0.82, resetsAt: new Date(1_798_318_800_000).toISOString(), out: false });
    expect(rateLimitOf({ '_claude/rateLimit': { status: 'allowed' } })).toEqual({ share: null, resetsAt: null, out: false });
    expect(rateLimitOf({})).toBeNull();
    expect(codexUse({ primary: { usedPercent: 12, resetsAt: 1_798_318_800 }, secondary: { usedPercent: 100, resetsAt: 1_798_400_000 } })).toMatchObject({ out: true, used: { share: 1, resetsAt: new Date(1_798_400_000_000).toISOString() } });
    expect(codexUse(undefined)).toEqual({ used: null, out: false });
    expect(copilotUse({ premium_interactions: { isUnlimitedEntitlement: false, remainingPercentage: 25, usageAllowedWithExhaustedQuota: false } })).toEqual({ used: { share: 0.75, resetsAt: null }, out: false });
    expect(copilotUse({ chat: { isUnlimitedEntitlement: true, remainingPercentage: 100, usageAllowedWithExhaustedQuota: true } })).toEqual({ used: null, out: false });
    expect(claudePlanName('max', 'default_claude_max_5x')).toBe('Max 5×');
    expect(claudePlanName('pro', null)).toBe('Pro');
    expect(claudePlanName(null, null)).toBeNull();
  });

  it('tells a plan that ran out from any other failure', () => {
    expect(wayStopOf({ code: -32603, data: { errorKind: 'rate_limit', rateLimit: { status: 'rejected', resetsAt: 1_798_318_800 } } })).toEqual({ why: 'ran_out', until: new Date(1_798_318_800_000).toISOString() });
    expect(wayStopOf({ data: { codexErrorInfo: 'usageLimitExceeded', message: 'x' } })).toEqual({ why: 'ran_out', until: null });
    expect(wayStopOf({ data: { errorKind: 'model_not_found' } })).toEqual({ why: 'not_offered', until: null });
    expect(wayStopOf({ data: { errorKind: 'server_error' } })).toBeNull();
    expect(wayStopOf(new Error('boom'))).toBeNull();
    expect(copilotStop('quota').stop?.why).toBe('ran_out');
    expect(copilotStop('query')).toEqual({});
  });
});

describe('the model picked, inside a program', () => {
  const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));
  let dir: string;
  let rt: AgentRuntime | null = null;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'acp-plans-'))));
  afterEach(async () => {
    await rt?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function run(id: string, env: Record<string, string>, over: Partial<StartSessionSpec>): Promise<{ events: RuntimeEvent[]; log: string }> {
    const logFile = join(dir, 'log');
    rt = createAcpRuntime({ agents: () => [{ id, name: 'Fake', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, ...env } }] });
    const s = await rt.startSession({ threadId: 't', botId: 'b', systemPrompt: '', model: `acp:${id}`, mcpServers: [], localTools: [], workingDirectory: dir, ...over });
    const events: RuntimeEvent[] = [];
    s.on((e) => events.push(e));
    await s.send('hi');
    return { events, log: readFileSync(logFile, 'utf8') };
  }
  const models = { FAKE_ACP_MODELS: JSON.stringify(CLAUDE.map((m) => ({ ...m, description: m.description ?? undefined }))) };
  const stopOf = (events: RuntimeEvent[]) => events.flatMap((e) => (e.type === 'error' ? [e.stop] : []));

  it('is set before anything is sent', async () => {
    const r = await run('fake', models, { agentModel: 'claude-opus-5-5' });
    expect(r.log).toContain('set model=opus');
    expect(r.log.indexOf('set model=opus')).toBeLessThan(r.log.indexOf('session/prompt'));
    expect(r.events.at(-1)?.type).toBe('idle');
  }, 20_000);

  it('is never swapped for another one: a program without it hands over', async () => {
    const r = await run('fake', models, { agentModel: 'gpt-6.2-sol' });
    expect(stopOf(r.events)).toEqual([{ why: 'not_offered', until: null }]);
    expect(r.log).not.toContain('session/prompt');
  }, 20_000);

  it('Claude Code is asked for one it doesn’t list, and its no is a no', async () => {
    const r = await run('claude-code', models, { agentModel: 'claude-opus-5-6' });
    expect(r.log).toContain('set model=claude-opus-5-6');
    expect(stopOf(r.events)).toEqual([{ why: 'not_offered', until: null }]);
  }, 20_000);

  it('a plan that ran out is reported for the next way to take over; without the plans it is said as before', async () => {
    const fail = { FAKE_ACP_FAIL: JSON.stringify({ errorKind: 'rate_limit', rateLimit: { status: 'rejected', resetsAt: 1_798_318_800 } }) };
    expect(stopOf((await run('fake', fail, { agentModel: null })).events)).toEqual([{ why: 'ran_out', until: new Date(1_798_318_800_000).toISOString() }]);
    await rt!.stop();
    const before = (await run('fake', fail, {})).events;
    expect(stopOf(before)).toEqual([]);
    expect(before.some((e) => e.type === 'message')).toBe(true);
  }, 30_000);

  it('a program that is logged out hands over instead of asking to be signed in', async () => {
    expect(stopOf((await run('fake', { FAKE_ACP_AUTH: 'agent' }, { agentModel: null })).events)).toEqual([{ why: 'logged_out', until: null }]);
  }, 20_000);
});
