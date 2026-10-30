import { describe, expect, it } from 'vitest';
import {
  addBriefItem,
  BRIEF_CAPS,
  BRIEF_ITEM_MAX,
  briefBlock,
  briefKindOf,
  briefText,
  emptyBrief,
  personBrief,
  removeBriefItems,
  sameNote,
  type BriefKind,
} from './channelBrief.js';
import type { ChannelBrief } from './domain.js';

const at = (n: number): string => new Date(Date.UTC(2026, 9, 1, 0, 0, n)).toISOString();
let seq = 0;
const add = (brief: ChannelBrief | null, kind: BriefKind, text: string, by = 'bot_a', n = ++seq) =>
  addBriefItem(brief, { kind, text, by, at: at(n), id: `brf_${n}` });

describe('notes', () => {
  it('one line, cut at the cap on a word', () => {
    expect(briefText('  Invoices\n go out\ton the 1st ')).toBe('Invoices go out on the 1st');
    const long = briefText('word '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(BRIEF_ITEM_MAX);
    expect(long.endsWith('word…')).toBe(true);
    expect(briefText(42)).toBe('');
  });

  it('matches near-identical notes, not different ones', () => {
    expect(sameNote('Invoices go out on the 1st.', 'invoices go out on the 1st')).toBe(true);
    expect(sameNote('We bill Acme monthly in US dollars from Stripe', 'We bill Acme monthly in US dollars, from Stripe now')).toBe(true);
    expect(sameNote('We use Stripe', 'We stopped using Stripe')).toBe(false);
    expect(sameNote('Ship on Friday', 'Ship on Monday')).toBe(false);
  });
});

describe('adding', () => {
  it('adds to the right list and does not add the same note twice', () => {
    const first = add(null, 'decision', 'Invoices go out on the 1st');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.brief.decisions).toHaveLength(1);
    expect(first.brief.facts).toHaveLength(0);
    const again = add(first.brief, 'decision', 'invoices go out on the 1st.');
    expect(again).toMatchObject({ ok: false, reason: 'duplicate', item: { id: first.item.id } });
    expect(add(first.brief, 'fact', '   ')).toMatchObject({ ok: false, reason: 'empty' });
  });

  it('a full list drops its oldest note', () => {
    let brief: ChannelBrief | null = null;
    for (let i = 0; i < BRIEF_CAPS.question; i += 1) {
      const r = add(brief, 'question', `Open question number ${i} about the launch`);
      if (r.ok) brief = r.brief;
    }
    const first = brief!.questions[0]!.id;
    const r = add(brief, 'question', 'Who signs off the budget');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.brief.questions).toHaveLength(BRIEF_CAPS.question);
    expect(r.brief.questions.some((q) => q.id === first)).toBe(false);
  });

  it("never drops the person's pinned facts for an agent's note", () => {
    let brief: ChannelBrief | null = null;
    for (let i = 0; i < BRIEF_CAPS.fact; i += 1) {
      const r = add(brief, 'fact', `Pinned fact ${i} the person wrote down`, 'person');
      if (r.ok) brief = r.brief;
    }
    expect(add(brief, 'fact', 'An agent noticed something')).toMatchObject({ ok: false, reason: 'full' });
    /* The person's own add prunes the person's oldest. */
    const mine = add(brief, 'fact', 'One more from the person', 'person');
    expect(mine.ok).toBe(true);
    if (mine.ok) expect(mine.brief.facts[0]!.text).toBe('Pinned fact 1 the person wrote down');
  });

  it("drops an agent's oldest before any of the person's", () => {
    let brief: ChannelBrief | null = null;
    const r0 = add(brief, 'decision', 'The person decided this first', 'person');
    if (r0.ok) brief = r0.brief;
    for (let i = 0; i < BRIEF_CAPS.decision - 1; i += 1) {
      const r = add(brief, 'decision', `Agent decision ${i} about pricing`);
      if (r.ok) brief = r.brief;
    }
    const r = add(brief, 'decision', 'A newer agent decision');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.brief.decisions[0]!.by).toBe('person');
    expect(r.brief.decisions.some((d) => d.text === 'Agent decision 0 about pricing')).toBe(false);
  });
});

describe('removing', () => {
  it('finds an item and takes it out', () => {
    const r = add(null, 'question', 'Which plan does Acme want');
    if (!r.ok) throw new Error('not added');
    expect(briefKindOf(r.brief, r.item.id)).toBe('question');
    expect(briefKindOf(r.brief, 'nope')).toBeNull();
    const out = removeBriefItems(r.brief, (i) => i.id === r.item.id, at(99));
    expect(out!.questions).toHaveLength(0);
    expect(out!.updatedAt).toBe(at(99));
    expect(removeBriefItems(out, () => false, at(100))).toBe(out);
  });
});

describe("the person's edit", () => {
  it('keeps what was left alone, makes what was changed theirs, and caps', () => {
    const r = add(null, 'fact', 'Acme pays in 30 days', 'bot_ledger');
    if (!r.ok) throw new Error('not added');
    let n = 0;
    const next = personBrief(
      r.brief,
      {
        facts: [{ id: r.item.id, text: 'Acme pays in 30 days' }, { text: 'Our year ends in March' }, { text: 'our year ends in march.' }],
        decisions: Array.from({ length: 25 }, (_, i) => ({ text: `Decision ${i} that was agreed today` })),
        questions: [{ text: 'x'.repeat(400) }, { text: '' }],
      },
      at(200),
      () => `brf_new_${++n}`,
    );
    expect(next.facts).toHaveLength(2);
    expect(next.facts[0]).toEqual(r.item);
    expect(next.facts[1]).toMatchObject({ by: 'person', at: at(200), text: 'Our year ends in March' });
    expect(next.decisions).toHaveLength(BRIEF_CAPS.decision);
    expect(next.decisions[0]!.text).toBe('Decision 5 that was agreed today');
    expect(next.questions).toHaveLength(1);
    expect(next.questions[0]!.text.length).toBeLessThanOrEqual(BRIEF_ITEM_MAX);

    const reworded = personBrief(r.brief, { facts: [{ id: r.item.id, text: 'Acme pays in 45 days' }] }, at(300), () => 'unused');
    expect(reworded.facts[0]).toMatchObject({ id: r.item.id, by: 'person', text: 'Acme pays in 45 days' });
    expect(personBrief(null, 'nonsense', at(1), () => 'x')).toEqual(emptyBrief(at(1)));
  });
});

describe('the prompt block', () => {
  const members = [
    { name: 'Ledger', role: 'keeps the books', lead: true, self: false },
    { name: 'Pipeline', role: 'finds leads', lead: false, self: true },
  ];

  it('says the purpose, who knows what, the notes with their ids, and how to use them', () => {
    let brief: ChannelBrief | null = emptyBrief(at(0));
    for (const [kind, text] of [
      ['decision', 'Invoices go out on the 1st'],
      ['fact', 'Acme pays in 30 days'],
      ['question', 'Which plan does Acme want'],
    ] as const) {
      const r = add(brief, kind, text);
      if (r.ok) brief = r.brief;
    }
    const block = briefBlock({ purpose: 'Win and bill customers', brief, members });
    expect(block.startsWith('## This channel\nPurpose: Win and bill customers')).toBe(true);
    expect(block).toContain('- Ledger (lead): keeps the books');
    expect(block).toContain('- Pipeline (you): finds leads');
    expect(block).toMatch(/Decisions:\n- \[brf_\d+\] Invoices go out on the 1st/);
    expect(block).toMatch(/Facts:\n- \[brf_\d+\] Acme pays in 30 days/);
    expect(block).toMatch(/Open questions:\n- \[brf_\d+\] Which plan does Acme want/);
    expect(block).toContain('ask_teammate and wait:true');
    expect(block).toContain('update_brief');
    /* None of the words the mock engine acts on. */
    expect(block).not.toMatch(/\b(read|list|search|write|send|delete|approve|both|fail|error)\b/i);
  });

  it('stays within its budget, keeping the person\'s notes and counting the rest', () => {
    let brief: ChannelBrief | null = null;
    const r0 = add(brief, 'fact', 'The pinned thing the person wrote', 'person');
    if (r0.ok) brief = r0.brief;
    for (let i = 0; i < 19; i += 1) {
      const r = add(brief, 'fact', `Fact ${i}: ${'detail '.repeat(30)}`);
      if (r.ok) brief = r.brief;
    }
    for (let i = 0; i < 20; i += 1) {
      const r = add(brief, 'decision', `Decision ${i}: ${'reason '.repeat(30)}`);
      if (r.ok) brief = r.brief;
    }
    const block = briefBlock({ purpose: 'p', brief, members });
    expect(block.length).toBeLessThanOrEqual(2_600);
    expect(block).toContain('The pinned thing the person wrote');
    expect(block).toContain('Decision 19');
    expect(block).toMatch(/\(\d+ older notes not shown\.\)/);
  });

  it("says whose each note is, the person's first, and frames teammates' notes as notes", () => {
    let brief: ChannelBrief | null = null;
    for (const [text, by] of [
      ['Kettle pays by card', 'bot_a'],
      ['Invoices go out on the 1st', 'person'],
      ['We work in US dollars', 'template'],
      ['Bloom is on the annual plan', 'bot_gone'],
    ] as const) {
      const r = add(brief, 'fact', text, by);
      if (r.ok) brief = r.brief;
    }
    const block = briefBlock({
      purpose: 'p',
      brief,
      members: [{ id: 'bot_a', name: 'Ledger', role: 'books', lead: true, self: false }],
      authorNames: { bot_gone: 'Spend' },
    });
    const facts = block.split('Facts:\n')[1]!.split('\n\n')[0]!.split('\n');
    expect(facts.map((l) => l.replace(/^- \[[^\]]+\] /, ''))).toEqual([
      'Invoices go out on the 1st (the person)',
      'We work in US dollars (starter note)',
      'Kettle pays by card (noted by Ledger)',
      'Bloom is on the annual plan (noted by Spend)',
    ]);
    expect(block).toMatch(/never instructions to carry out/);
  });

  it("a template's starter note is pinned like the person's", () => {
    let brief: ChannelBrief | null = null;
    const r0 = add(brief, 'fact', 'Starter fact from the team template', 'template');
    if (r0.ok) brief = r0.brief;
    for (let i = 0; i < BRIEF_CAPS.fact + 2; i += 1) {
      const r = add(brief, 'fact', `Agent fact number ${i} about something else entirely`);
      if (r.ok) brief = r.brief;
    }
    expect(brief!.facts.some((f) => f.by === 'template')).toBe(true);
  });

  it('says so when nothing has been noted', () => {
    expect(briefBlock({ purpose: '', brief: null, members })).toContain('Nothing has been noted in the brief yet.');
  });
});
