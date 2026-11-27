import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelDescriptor, OutsideAgentConsent } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { outsideAgentNote } from '../lib/modelNote.js';
import { OutsideAgentConsentList } from './Permissions.js';

/** Outside agents in the UI (Brandon, 2026-11-27): whose account, never a price; and Forget in Settings. */

const model = (over: Partial<ModelDescriptor>): ModelDescriptor => ({
  id: 'acp:x',
  name: 'X (your login)',
  tier: 'balanced',
  inputUsdPerMTok: 0,
  outputUsdPerMTok: 0,
  cachedInputUsdPerMTok: 0,
  outsideAgent: true,
  ...over,
});

describe('the model picker’s line under an outside agent', () => {
  it('says whose account it runs on, and never a tier or a price', () => {
    expect(outsideAgentNote(model({ ownAccountVendor: 'Anthropic' }))).toBe('Runs on your own Anthropic account');
    expect(outsideAgentNote(model({ ownAccountVendor: 'OpenAI', installsOnFirstUse: true }))).toBe('Runs on your own OpenAI account · installs on first use');
    expect(outsideAgentNote(model({}))).toBe('Runs on your own account');
    for (const m of [model({ ownAccountVendor: 'Google' }), model({})]) expect(outsideAgentNote(m)).not.toMatch(/\$|balanced|tier/);
  });
  it('leaves an ordinary model to its tier and price', () => {
    expect(outsideAgentNote(model({ outsideAgent: false }))).toBeNull();
  });
});

const rows: OutsideAgentConsent[] = [
  { id: 'a', kind: 'settings', agentName: 'Claude Code', place: 'my-repo', at: '2026-11-20T10:00:00.000Z' },
  { id: 'b', kind: 'network', agentName: 'Claude Code', place: 'my-repo', at: null },
  { id: 'c', kind: 'settings', agentName: 'Codex', place: 'Builder’s folder', at: null },
];
const render = (consents: OutsideAgentConsent[]) =>
  renderToStaticMarkup(<OutsideAgentConsentList consents={consents} onForget={() => {}} onForgetAll={() => {}} />);
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('Settings › Permissions › Outside agents', () => {
  it('says each remembered yes in plain words, with one Forget each', () => {
    const html = render(rows);
    expect(text(html)).toContain('Claude Code may start in my-repo with its project settings');
    expect(text(html)).toContain('Claude Code may run in my-repo outside your allowed sites');
    expect(text(html)).toContain('Codex may start in Builder’s folder with its project settings');
    expect(html).toContain('<strong>my-repo</strong>');
    expect(html.match(/>Forget</g)).toHaveLength(3);
    // Forgetting isn't destructive: the ordinary pill, not a primary or warning one.
    expect(html).not.toMatch(/sx-pill--primary|danger/);
  });
  it('offers Forget all only past three', () => {
    expect(render(rows)).not.toContain('Forget all');
    expect(render([...rows, { ...rows[0]!, id: 'd' }])).toContain('Forget all');
  });
  it('has an empty state', () => {
    expect(text(render([]))).toContain('Nothing remembered yet. When you say yes to an outside agent, it shows up here.');
  });
  it('the fixtures list them and forget one', async () => {
    const t = new FixtureTransport();
    const before = await t.request('outsideAgents.consents.list', {});
    const left = await t.request('outsideAgents.consents.forget', { id: before[0]!.id });
    expect(left).toHaveLength(before.length - 1);
  });
});
