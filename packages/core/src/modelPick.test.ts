import { describe, expect, it } from 'vitest';
import { legacyModelPolicy, normalizeBotRuntime } from './agentRuntime.js';
import { bareModel, modelChoiceId, modelKey, needsPlans, parseModelChoice, readStoredModel, wireModel } from './modelPick.js';
import { cleanConstraints, cleanRouteInfo, prettyModelName } from './modelRouting.js';

describe('what a stored model means', () => {
  it('reads today’s spellings, and writes the same back', () => {
    for (const id of ['auto', 'pick:anthropic/claude-opus-5-6', 'local:Nemotron 3.5.Q4', 'or:qwen/qwen4-max:free']) {
      expect(modelChoiceId(parseModelChoice(id)!)).toBe(id);
    }
    for (const id of ['', 'pick:', 'pick:/x', 'pick:anthropic/', 'pick:anthropic/a b', 'or:nomaker', 'local:', 'local:a\nb', 'acp:codex', 'claude-sonnet-5', null, undefined]) {
      expect(parseModelChoice(id)).toBeNull();
    }
  });

  it('reads what older databases hold as the same maker’s pick, and leaves the rest alone', () => {
    expect(readStoredModel('claude-sonnet-5')).toEqual({ kind: 'pick', maker: 'anthropic', model: 'claude-sonnet-5' });
    expect(readStoredModel('gpt-5.6-luna')).toEqual({ kind: 'pick', maker: 'openai', model: 'gpt-5.6-luna' });
    expect(readStoredModel('auto')).toEqual({ kind: 'auto' });
    expect(readStoredModel('acp:claude-code')).toBeNull();
    expect(readStoredModel('some-local-thing')).toBeNull();
    expect(needsPlans('claude-sonnet-5')).toBe(false);
  });

  it('knows one model by every seller’s spelling', () => {
    expect(modelKey('anthropic/claude-opus-5.6')).toBe(modelKey('claude-opus-5-6'));
    expect(modelKey('claude-haiku-4-5-20251001')).toBe(modelKey('claude-haiku-4.5'));
    expect(modelKey('gpt-6.2-sol')).not.toBe(modelKey('gpt-6.2-astra'));
  });

  it('goes over the wire older Lobstacks read as the id they know', () => {
    const bot = { runtime: null, modelPolicy: { primary: 'pick:anthropic/claude-opus-5-6', light: 'pick:anthropic/claude-opus-5-6' } };
    expect(legacyModelPolicy(bot)).toEqual({ primary: 'claude-opus-5-6', light: 'claude-opus-5-6' });
    expect(wireModel('or:qwen/qwen4-max')).toBe('or:qwen/qwen4-max');
    expect(wireModel('pick:mistral/unknown-thing')).toBe('pick:mistral/unknown-thing');
    expect(normalizeBotRuntime(bot)).toBe(bot);
  });

  it('is named and limited as the model it is', () => {
    expect(bareModel('or:anthropic/claude-opus-5.6')).toBe('claude-opus-5.6');
    expect(prettyModelName('pick:anthropic/claude-opus-5-6')).toBe('Claude Opus 5.6');
    /* Any maker's: a list the person made is not cut down to four companies. */
    expect(cleanConstraints({ models: ['mistral-large-4', 'gpt-6-luna'] })).toEqual({ models: ['mistral-large-4', 'gpt-6-luna'] });
  });

  it('keeps which way paid on a receipt, and nothing made up', () => {
    const paid = { way: 'plans', plan: 'claude', label: 'Your Claude plan', model: 'claude-opus-5-6' };
    expect(cleanRouteInfo({ engine: 'acp', model: 'acp:claude-code', paid })?.paid).toEqual(paid);
    expect(cleanRouteInfo({ engine: 'acp', model: 'x', paid: { way: 'magic', label: 'x', model: 'y' } })?.paid).toBeUndefined();
  });
});
