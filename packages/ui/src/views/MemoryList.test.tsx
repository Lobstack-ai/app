import { describe, expect, it } from 'vitest';
import type { MemoryItem, ToolCall } from '@harness/core';
import { memoryMatches, memoryOrder, metaLine, readable } from './MemoryList.js';
import { KNOWLEDGE_PLACEHOLDER, knowledgeCostHint } from './settings/MemorySection.js';
import { rememberedBy } from '../components/RunCard.js';

describe('the Memory page', () => {
  it('shows a line the way a person reads it: no bullet, no pin marker', () => {
    expect(readable('- [pin] Ships on Thursdays')).toBe('Ships on Thursdays');
    expect(readable('  * Likes tables')).toBe('Likes tables');
    expect(readable('Based in Chicago')).toBe('Based in Chicago');
    expect(readable('[unverified] Seen on a page')).toBe('Seen on a page');
  });

  const item = (over: Partial<MemoryItem>): MemoryItem =>
    ({
      id: 'm',
      scope: 'bot',
      scopeId: 'bot_a',
      kind: 'fact',
      text: 'Ships on Fridays',
      pinned: false,
      source: 'edit',
      sourceRef: null,
      ord: 0,
      createdBy: { kind: 'person', id: 'owner' },
      createdAt: '2026-10-15T15:00:00.000Z',
      updatedAt: '2026-10-15T15:00:00.000Z',
      expiresAt: null,
      forgottenAt: null,
      lastUsedAt: null,
      useCount: 0,
      ...over,
    }) as MemoryItem;

  it('filters with the four chips and the search box, and never lists a heading', () => {
    const fact = item({ id: 'f', text: 'Invoices go out on the 1st' });
    const pinned = item({ id: 'p', pinned: true, text: '- [pin] Never email a client directly' });
    const job = item({ id: 'j', kind: 'episode', text: 'Sent the October invoices.' });
    const heading = item({ id: 'h', text: '## What I have learned here' });
    const gone = item({ id: 'g', forgottenAt: '2026-11-01T00:00:00.000Z' });
    const all = [fact, pinned, job, heading, gone];
    const ids = (f: Parameters<typeof memoryMatches>[1], q = '', forgotten = false) =>
      all.filter((i) => memoryMatches(i, f, q, forgotten)).map((i) => i.id);
    expect(ids('all')).toEqual(['f', 'p', 'j']);
    expect(ids('pinned')).toEqual(['p']);
    expect(ids('facts')).toEqual(['f', 'p']);
    expect(ids('history')).toEqual(['j']);
    expect(ids('all', 'INVOICE')).toEqual(['f', 'j']);
    expect(ids('all', '', true)).toContain('g');
  });

  it('puts pinned lines first and past jobs newest first', () => {
    const a = item({ id: 'a', ord: 1 });
    const b = item({ id: 'b', ord: 2, pinned: true });
    expect(memoryOrder([a, b]).map((i) => i.id)).toEqual(['b', 'a']);
    const old = item({ id: 'old', kind: 'episode', createdAt: '2026-10-01T00:00:00.000Z' });
    const recent = item({ id: 'new', kind: 'episode', createdAt: '2026-11-01T00:00:00.000Z' });
    expect(memoryOrder([old, recent]).map((i) => i.id)).toEqual(['new', 'old']);
  });

  it('says what an item is in one quiet line', () => {
    expect(metaLine(item({ kind: 'preference', useCount: 12 }), 'you')).toEqual(['Preference', '15 Oct 2026', 'added by you', 'used 12 times']);
    expect(metaLine(item({ kind: 'episode', text: '[unverified] Read a forum thread.' }), null)).toEqual(['Past job', '15 Oct 2026', 'not yet confirmed']);
  });
});

describe('the knowledge editor', () => {
  it('shows its example as a placeholder, in the brand’s words', () => {
    expect(KNOWLEDGE_PLACEHOLDER).toMatch(/^For example:/);
    expect(KNOWLEDGE_PLACEHOLDER).not.toMatch(/\bbots?\b/i);
  });

  it('says in plain words what it costs, and that it is added to every request', () => {
    expect(knowledgeCostHint('')).toMatch(/Every agent reads this before every request/);
    const hint = knowledgeCostHint('We are a design studio in Lisbon.');
    expect(hint).toMatch(/every request/);
    expect(hint).toMatch(/these 7 words/);
    expect(hint).not.toMatch(/token/);
  });
});

describe('a note remembered during a run', () => {
  const call = (over: Partial<ToolCall>): ToolCall =>
    ({ id: 'tc', tool: 'harness/remember', argsJson: '{}', resultJson: null, ok: true, ...over }) as ToolCall;

  it('is offered back with an undo when the call wrote something', () => {
    expect(rememberedBy(call({ resultJson: JSON.stringify({ ok: true, id: 'mem_1', remembered: 'Prefers PDFs' }) }))).toEqual({
      id: 'mem_1',
      remembered: 'Prefers PDFs',
    });
    expect(rememberedBy(call({ tool: 'remember_about_person', resultJson: JSON.stringify({ ok: true, id: 'mem_2', remembered: 'Chicago' }) }))?.id).toBe('mem_2');
  });

  it('is not when the call failed, was something else, or wrote no id', () => {
    expect(rememberedBy(call({ resultJson: JSON.stringify({ ok: false, error: 'fact was empty' }) }))).toBeNull();
    expect(rememberedBy(call({ tool: 'recall_memory', resultJson: JSON.stringify({ ok: true, id: 'x', remembered: 'y' }) }))).toBeNull();
    expect(rememberedBy(call({ resultJson: 'not json' }))).toBeNull();
    expect(rememberedBy(null)).toBeNull();
  });
});
