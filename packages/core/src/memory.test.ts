import { describe, expect, it } from 'vitest';
import {
  fitRecall,
  isStructuralLine,
  ftsQuery,
  lineSimilarity,
  memoryLines,
  rankRecall,
  recallBlock,
  reconcileMemory,
  renderMemory,
  userMemorySection,
  withPin,
  type MemoryItem,
} from './memory.js';

function item(over: Partial<MemoryItem> & Pick<MemoryItem, 'id' | 'text'>): MemoryItem {
  return {
    scope: 'bot',
    scopeId: 'bot_1',
    kind: 'fact',
    pinned: false,
    source: 'edit',
    sourceRef: null,
    ord: 0,
    createdBy: { kind: 'person', id: 'owner' },
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    expiresAt: null,
    forgottenAt: null,
    lastUsedAt: null,
    useCount: 0,
    ...over,
  };
}

describe('reconcileMemory', () => {
  it('keeps identical lines, pairs a similar line as an edit, and calls the rest new or gone', () => {
    const plan = reconcileMemory(
      [
        { id: 'a', text: '- Deploys on Tuesdays', ord: 0 },
        { id: 'b', text: '- Uses British spelling', ord: 1 },
        { id: 'c', text: '- Likes tables', ord: 2 },
      ],
      '- Likes tables\n\n- Deploys on Thursdays\n- Wants PDFs',
    );
    expect(plan.keep).toEqual([{ id: 'c', ord: 0 }]);
    expect(plan.edit).toEqual([{ id: 'a', ord: 1, before: '- Deploys on Tuesdays', after: '- Deploys on Thursdays' }]);
    expect(plan.create).toEqual([{ text: '- Wants PDFs', ord: 2 }]);
    expect(plan.forget).toEqual([{ id: 'b', text: '- Uses British spelling' }]);
  });

  it('pairs duplicate lines off in order', () => {
    const plan = reconcileMemory([{ id: 'a', text: '- x', ord: 0 }, { id: 'b', text: '- x', ord: 1 }], '- x');
    expect(plan.keep).toEqual([{ id: 'a', ord: 0 }]);
    expect(plan.forget).toEqual([{ id: 'b', text: '- x' }]);
  });

  it('treats an unrelated rewrite as one forgotten and one new', () => {
    const plan = reconcileMemory([{ id: 'a', text: '- The CFO is Dana', ord: 0 }], '- Ship weekly');
    expect(plan.edit).toEqual([]);
    expect(plan.forget).toHaveLength(1);
    expect(plan.create).toHaveLength(1);
  });
});

describe('lines and pins', () => {
  it('skips blank lines and keeps indentation', () => {
    expect(memoryLines('a\n\n  - b\r\n')).toEqual(['a', '  - b']);
  });
  it('adds and removes the pin marker after the bullet', () => {
    expect(withPin('- Ships Fridays', true)).toBe('- [pin] Ships Fridays');
    expect(withPin('- [pin] Ships Fridays', false)).toBe('- Ships Fridays');
    expect(withPin('Ships Fridays', true)).toBe('[pin] Ships Fridays');
  });
  it('tells a heading or a rule from a note', () => {
    expect(isStructuralLine('## What I have learned')).toBe(true);
    expect(isStructuralLine('---')).toBe(true);
    expect(isStructuralLine('- #1 priority is speed')).toBe(false);
    expect(isStructuralLine('#hashtag notes')).toBe(false);
  });
  it('renders items as bullets', () => {
    expect(renderMemory([{ text: 'Based in Chicago', pinned: true }, { text: '- Likes ink', pinned: false }])).toBe(
      '- [pin] Based in Chicago\n- Likes ink',
    );
  });
  it('scores near-identical lines as similar', () => {
    expect(lineSimilarity('- Deploys on Tuesdays', '- [pin] Deploys on Tuesdays')).toBe(1);
    expect(lineSimilarity('a b c', 'x y z')).toBe(0);
  });
});

describe('recall', () => {
  it('builds a safe FTS query from a question', () => {
    expect(ftsQuery('What did we decide about "pricing" -- last week?')).toBe('"decide"* OR "deci"* OR "pricing"* OR "prici"* OR "last"* OR "week"*');
    expect(ftsQuery('a an the ?')).toBeNull();
  });

  it('ranks narrower scopes and pins higher at equal relevance, then fits a budget', () => {
    const ranked = rankRecall([
      { item: item({ id: 'w', text: 'workspace note', scope: 'workspace' }), rank: -1 },
      { item: item({ id: 't', text: 'thread note', scope: 'thread' }), rank: -1 },
      { item: item({ id: 'p', text: 'pinned workspace', scope: 'workspace', pinned: true }), rank: -1 },
    ]);
    expect(ranked.map((i) => i.id)).toEqual(['t', 'p', 'w']);
    expect(fitRecall(ranked, 30).map((i) => i.id)).toEqual(['t', 'p']);
  });

  it('labels recalled notes with where they came from and when', () => {
    expect(recallBlock([item({ id: 'a', text: '- [pin] Price is $49', scope: 'bot', updatedAt: '2026-09-24T10:00:00.000Z' })])).toBe(
      '_Notes from memory that may be relevant:_\n- Price is $49 _(yours, 2026-09-24)_',
    );
    expect(recallBlock([])).toBe('');
  });

  it('puts the person’s pinned notes first and keeps their order for reading', () => {
    const items = [
      item({ id: '1', text: 'old', scope: 'user', ord: 0 }),
      item({ id: '2', text: 'pinned', scope: 'user', ord: 1, pinned: true }),
      item({ id: '3', text: 'new', scope: 'user', ord: 2 }),
    ];
    const s = userMemorySection(items, 20);
    expect(s.keptIds).toEqual(['2', '3']);
    expect(s.text).toContain('- [pin] pinned\n- new');
    expect(userMemorySection([]).text).toBe('');
  });
});
