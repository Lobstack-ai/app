import { describe, expect, it } from 'vitest';
import { demoModels } from '../client/fixtures/models.js';
import type { ModelsView } from '@harness/core';
import { groupsOf } from './ModelPicker.js';
import { modelOf, until, usedOf } from './models.js';

const world = { bots: [], step: () => undefined, changed: () => undefined };
const view = (): ModelsView => demoModels('models.view', {}, world) as ModelsView;

describe('the model picker', () => {
  it('lists makers in their order, and says which ones cost extra', () => {
    const g = groupsOf(view(), '', 'auto');
    expect(g.map((x) => x.name)).toEqual(['Lobstack', 'Anthropic', 'OpenAI', 'Google', 'SpaceXSI', 'Kimi', 'Mistral', 'On This Computer']);
    expect(g.find((x) => x.id === 'anthropic')!.note).toBeNull();
    expect(g.find((x) => x.id === 'openai')!.note).toBe('Pay per use');
  });
  it('says when nothing you have can run a maker’s models', () => {
    const v = view();
    for (const m of v.models) if (m.maker === 'openai') m.pays = null;
    expect(groupsOf(v, '', 'auto').find((x) => x.id === 'openai')!.note).toBe('Not connected');
  });
  it('finds by model or maker, and keeps to what a coding agent can run', () => {
    expect(groupsOf(view(), 'anthropic', 'auto').flatMap((x) => x.models).length).toBe(4);
    expect(groupsOf(view(), 'zzz', 'auto')).toEqual([]);
    expect(groupsOf(view(), '', 'auto', ['openai']).map((x) => x.id)).toEqual(['openai']);
  });
  it('shows OpenRouter only once it is connected, before this computer’s own', () => {
    demoModels('plan.key', { plan: 'openrouter', key: 'sample' }, world);
    const g = groupsOf(view(), '', 'auto');
    expect(g.map((x) => x.id).slice(-2)).toEqual(['openrouter', 'local']);
    expect(g.at(-2)).toMatchObject({ note: 'Your credits', tip: 'Type a name to search all 338' });
    demoModels('plan.logout', { plan: 'openrouter' }, world);
  });
  it('still names a model that is on no list any more', () => {
    expect(modelOf(view(), 'pick:openai/gpt-old')).toMatchObject({ name: 'gpt-old', maker: 'openai' });
    expect(modelOf(view(), 'local:gone')).toMatchObject({ name: 'gone', maker: 'local' });
  });
});

describe('a plan’s limit', () => {
  it('is never guessed', () => {
    const plan = view().plans[1]!;
    expect(usedOf(plan)).toBeNull();
    expect(usedOf({ ...plan, credits: { capUsd: 25, spentUsd: 5, keepPrivate: true } })).toBe(0.2);
  });
  it('says when it resets', () => {
    const now = Date.parse('2026-12-26T12:00:00Z');
    expect(until('2026-12-26T14:14:00Z', now)).toBe('2 h 14 min');
    expect(until('2026-12-26T17:00:00Z', now)).toBe('5 h');
    expect(until('2027-01-18T12:00:00Z', now)).toBe('23 days');
  });
});
