import { describe, expect, it } from 'vitest';
import {
  accountRuntimeName,
  botRuntime,
  cleanRuntime,
  engineModel,
  legacyModelPolicy,
  modelsForRuntime,
  normalizeBotRuntime,
  outsideRuntimes,
  runtimeBilling,
  runtimeName,
} from './agentRuntime.js';
import { DEFAULT_MODEL_POLICY } from './pricing.js';
import type { ModelDescriptor } from './runtime.js';

const model = (id: string, extra: Partial<ModelDescriptor> = {}): ModelDescriptor => ({
  id,
  name: id,
  tier: 'balanced',
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 2,
  cachedInputUsdPerMTok: 0.1,
  ...extra,
});

const CATALOGUE = [
  model('claude-sonnet-5'),
  model('gpt-5.6-luna', { tier: 'light' }),
  model('acp:claude-code', { name: 'Claude Code (your login)', outsideAgent: true, ownAccountVendor: 'Anthropic' }),
  model('acp:hermes', { name: 'Hermes Agent (your login)', outsideAgent: true, notInstalled: true, installUrl: 'https://hermes-agent.nousresearch.com' }),
];

describe('runtime and model', () => {
  it('accepts only an outside agent’s id as a runtime', () => {
    expect(cleanRuntime('acp:claude-code')).toBe('acp:claude-code');
    expect(cleanRuntime(' acp:codex ')).toBe('acp:codex');
    for (const bad of [null, undefined, '', 'acp:', 'claude-sonnet-5', 'acp:Claude Code', 'acp:../x', 42]) expect(cleanRuntime(bad)).toBeNull();
  });

  it('reads the runtime from its field, or from the old spelling in the model', () => {
    expect(botRuntime({ modelPolicy: { ...DEFAULT_MODEL_POLICY }, runtime: 'acp:codex' })).toBe('acp:codex');
    expect(botRuntime({ modelPolicy: { primary: 'acp:gemini', light: 'x' } })).toBe('acp:gemini');
    expect(botRuntime({ modelPolicy: { ...DEFAULT_MODEL_POLICY }, runtime: null })).toBeNull();
  });

  it('migrates an outside agent out of every model slot, with the same thing running it', () => {
    const before = { modelPolicy: { primary: 'acp:claude-code', light: 'acp:claude-code', heavy: 'acp:claude-code' }, runtime: null };
    const after = normalizeBotRuntime(before);
    expect(after.runtime).toBe('acp:claude-code');
    expect(after.modelPolicy).toEqual({ primary: DEFAULT_MODEL_POLICY.primary, light: DEFAULT_MODEL_POLICY.light });
    expect(engineModel(after)).toBe(engineModel(before));
    expect(engineModel(after, 'quick')).toBe('acp:claude-code');
    expect(engineModel(after, 'deep')).toBe('acp:claude-code');
  });

  it('leaves a bot with nothing to move as the same object', () => {
    const bot = { modelPolicy: { primary: 'gpt-5.5', light: 'gpt-5.6-luna' }, runtime: null };
    expect(normalizeBotRuntime(bot)).toBe(bot);
    const on = { modelPolicy: { primary: 'gpt-5.5', light: 'gpt-5.6-luna' }, runtime: 'acp:codex' };
    expect(normalizeBotRuntime(on)).toBe(on);
  });

  it('keeps a runtime of its own over an old one in the model', () => {
    const bot = normalizeBotRuntime({ modelPolicy: { primary: 'acp:claude-code', light: 'x' }, runtime: 'acp:codex' });
    expect(bot.runtime).toBe('acp:codex');
    expect(bot.modelPolicy.primary).toBe(DEFAULT_MODEL_POLICY.primary);
  });

  it('picks the model for the effort on the workspace’s runtime', () => {
    const bot = { modelPolicy: { primary: 'gpt-5.5', light: 'gpt-5.6-luna', heavy: 'claude-opus-5' }, runtime: null };
    expect(engineModel(bot)).toBe('gpt-5.5');
    expect(engineModel(bot, 'quick')).toBe('gpt-5.6-luna');
    expect(engineModel(bot, 'deep')).toBe('claude-opus-5');
  });

  it('writes the old spelling for the wire, and reads it back unchanged', () => {
    const bot = { modelPolicy: { ...DEFAULT_MODEL_POLICY }, runtime: 'acp:codex' };
    const wire = legacyModelPolicy(bot);
    expect(wire.primary).toBe('acp:codex');
    expect(normalizeBotRuntime({ modelPolicy: wire, runtime: null })).toEqual(bot);
    expect(legacyModelPolicy({ modelPolicy: { primary: 'gpt-5.5', light: 'a' }, runtime: null })).toEqual({ primary: 'gpt-5.5', light: 'a' });
  });
});

describe('the model picker per runtime', () => {
  it('lists only real models for the workspace’s runtime: never an outside agent', () => {
    expect(modelsForRuntime(CATALOGUE, null).map((m) => m.id)).toEqual(['claude-sonnet-5', 'gpt-5.6-luna']);
  });

  it('lists nothing for an outside agent, which keeps its own model setting', () => {
    expect(modelsForRuntime(CATALOGUE, 'acp:claude-code')).toEqual([]);
  });

  it('lists the outside agents as runtimes, by their plain names', () => {
    expect(outsideRuntimes(CATALOGUE).map(runtimeName)).toEqual(['Claude Code', 'Hermes Agent']);
  });
});

describe('who bills it', () => {
  it('says it plainly for each runtime, and never calls an outside agent free', () => {
    expect(runtimeBilling('lobstack')).toBe('Billed by Lobstack');
    expect(runtimeBilling('copilot')).toBe('Uses your GitHub Copilot plan');
    expect(runtimeBilling('byok')).toBe('Billed by the key’s provider');
    expect(runtimeBilling({ vendor: 'Anthropic' })).toBe('Uses your Anthropic account');
    expect(runtimeBilling({})).toBe('Uses your own account with it');
    expect(accountRuntimeName('copilot')).toBe('GitHub Copilot');
    expect(accountRuntimeName('mock')).toBeNull();
  });
});

describe('runtimeName on hostile input', () => {
  it('strips the old suffix and stays fast on long runs of spaces', () => {
    expect(runtimeName({ name: '  Codex (Your Login)  ' })).toBe('Codex');
    expect(runtimeName({ name: 'Plain name' })).toBe('Plain name');
    const spaces = ' '.repeat(100_000);
    const started = Date.now();
    expect(runtimeName({ name: `a${spaces}b${spaces}` })).toBe(`a${spaces}b`);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
