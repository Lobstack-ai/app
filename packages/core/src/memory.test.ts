import { describe, expect, it } from 'vitest';
import {
  fitRecall,
  isStructuralLine,
  ftsQuery,
  lineSimilarity,
  memoryLines,
  rankRecall,
  recallScore,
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

  it('puts pinned items first, ranks narrower scopes higher at equal relevance, then fits a budget', () => {
    const ranked = rankRecall([
      { item: item({ id: 'w', text: 'workspace note', scope: 'workspace' }), rank: -1 },
      { item: item({ id: 't', text: 'thread note', scope: 'thread' }), rank: -1 },
      { item: item({ id: 'p', text: 'pinned workspace', scope: 'workspace', pinned: true }), rank: -1 },
    ]);
    expect(ranked.map((i) => i.id)).toEqual(['p', 't', 'w']);
    expect(fitRecall(ranked, 30).map((i) => i.id)).toEqual(['p', 't']);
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

describe('recall ranking (bots that learn, step 2)', () => {
  const now = Date.parse('2026-10-12T00:00:00.000Z');
  const recent = '2026-10-10T00:00:00.000Z';

  it('orders scopes thread, client and repo, bot, workspace, person at equal relevance', () => {
    const scopes = ['user', 'workspace', 'bot', 'repo', 'client', 'thread'] as const;
    const ranked = rankRecall(
      scopes.map((scope) => ({ item: item({ id: scope, text: scope, scope, updatedAt: recent }), rank: -2 })),
      now,
    );
    expect(ranked.map((i) => i.id)).toEqual(['thread', 'client', 'repo', 'bot', 'workspace', 'user']);
  });

  it('lets relevance beat scope when the gap is large', () => {
    const ranked = rankRecall(
      [
        { item: item({ id: 'thread', text: 'x', scope: 'thread', updatedAt: recent }), rank: -1 },
        { item: item({ id: 'ws', text: 'y', scope: 'workspace', updatedAt: recent }), rank: -5 },
      ],
      now,
    );
    expect(ranked.map((i) => i.id)).toEqual(['ws', 'thread']);
  });

  it('prefers the recent, the used and the lessons, other things equal', () => {
    const base = { scope: 'bot' as const, text: 'n' };
    const pair = (a: Partial<MemoryItem>, b: Partial<MemoryItem>) =>
      rankRecall(
        [
          { item: item({ id: 'a', updatedAt: recent, ...base, ...a }), rank: -2 },
          { item: item({ id: 'b', updatedAt: recent, ...base, ...b }), rank: -2 },
        ],
        now,
      ).map((i) => i.id);
    expect(pair({ updatedAt: '2025-06-01T00:00:00.000Z' }, {})).toEqual(['b', 'a']);
    expect(pair({}, { useCount: 4 })).toEqual(['b', 'a']);
    expect(pair({}, { kind: 'lesson' })).toEqual(['b', 'a']);
    // A note never used is not scored as nothing.
    expect(recallScore({ item: item({ id: 'z', text: 'z', updatedAt: recent }), rank: -2 }, now)).toBeGreaterThan(0);
  });

  it('always includes pinned items and taste, and drops the lowest scores first when over budget', () => {
    const ranked = rankRecall(
      [
        { item: item({ id: 'hi', text: 'x'.repeat(20), scope: 'thread', updatedAt: recent }), rank: -9 },
        { item: item({ id: 'lo', text: 'y'.repeat(20), scope: 'workspace', updatedAt: recent }), rank: -1 },
        { item: item({ id: 'pin', text: 'p'.repeat(40), pinned: true, updatedAt: recent }), rank: -0.1 },
        { item: item({ id: 'taste', text: 't'.repeat(10), kind: 'taste', updatedAt: recent }), rank: -0.1 },
      ],
      now,
    );
    expect(ranked.slice(0, 2).map((i) => i.id).sort()).toEqual(['pin', 'taste']);
    // 40 + 10 + 2 = 52 for the two always-included; 21 left of 73 fits one more: the higher score.
    expect(fitRecall(ranked, 73).map((i) => i.id).sort()).toEqual(['hi', 'pin', 'taste']);
    // Even a budget too small for the pinned item keeps it.
    expect(fitRecall(ranked, 5).map((i) => i.id).sort()).toEqual(['pin', 'taste']);
  });
});
