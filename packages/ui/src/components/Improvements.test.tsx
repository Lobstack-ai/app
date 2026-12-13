import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Improvement } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ImprovementsView } from './Improvements.js';

function render(list: Parameters<typeof ImprovementsView>[0]['list'], opts: { suggestOn?: boolean; now?: number } = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ImprovementsView list={list} botId="bot_ledger" who="Ledger" suggestOn={opts.suggestOn ?? true} now={opts.now ?? Date.now()} />
    </RuntimeProvider>,
  );
}

describe('the Improvements list', () => {
  /* Drawn first: the protocol test below changes the fixture's state. */
  it('draws each card with its words, why, where it applies, confidence in words, evidence and the three buttons', async () => {
    const list = await new FixtureTransport().request('improvements.list', { botId: 'bot_ledger' });
    const html = render(list);
    expect(html).toContain('Send reports as PDF, not Word.');
    expect(html).toContain('You asked for a PDF on three reports in a row.');
    expect(html).toContain('Seen twice'); // two corrections; the run is not counted twice
    expect(html).toContain('For client acme');
    expect(html).toContain('Learned from');
    expect(html).toContain('your corrections <');
    expect(html).toContain('aria-label="Your correction 2"');
    expect(html).toContain('Edit and keep');
    expect(html).toContain('Reject');
    // An edit shows before and after.
    expect(html).toMatch(/<del class="imp__before">Month-end close is on the 3rd<\/del><ins class="imp__after">Month-end close is on the 5th working day<\/ins>/);
    // Grouped by kind, with batch keep for notes and lessons.
    expect(html).toContain('Lessons');
    expect(html).toContain('Changes to notes');
    expect(html).toContain('Keep all new notes and lessons');
    // History, with Undo inside 7 days only.
    expect(html).toContain('History');
    expect(html).toContain('Undo');
    expect(render(list, { now: Date.now() + 8 * 86_400_000 })).not.toContain('Undo');
    // No percentages: confidence is words.
    expect(html).not.toMatch(/\d+%/);
  });

  it('keeps, edits, rejects and undoes through the protocol, and counts what waits', async () => {
    const t = new FixtureTransport();
    const before = await t.request('improvements.list', { botId: 'bot_ledger' });
    expect(before.proposed.map((i) => i.kind)).toEqual(['lesson', 'memory_edit', 'memory_add', 'autonomy_grant', 'skill_edit']);
    expect((await t.request('improvements.counts', {})).byBot).toEqual({ bot_ledger: 5 });
    const edited = await t.request('improvements.keep', { id: 'imp_demo_pdf', text: 'Send reports as PDF, never Word.' });
    expect(edited.status).toBe('edited');
    await t.request('improvements.reject', { id: 'imp_demo_close' });
    const { kept } = await t.request('improvements.keepAll', { botId: 'bot_ledger' });
    expect(kept.map((i) => i.id)).toEqual(['imp_demo_acme']);
    // The skill edit and the earned permission are still waiting: each always needs its own Keep.
    expect((await t.request('improvements.counts', {})).total).toBe(2);
    expect((await t.request('improvements.undo', { id: 'imp_demo_pdf' })).status).toBe('undone');
  });

  it('never offers batch keep for a skill edit', () => {
    const skill: Improvement = {
      id: 'imp_s', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'skill_edit', targetId: 'skl_1', beforeText: 'a', afterText: 'b',
      rationale: 'r', evidence: [], confidence: 0.5, source: 'review', status: 'proposed', createdAt: 0, decidedAt: null, decidedBy: null, appliedRef: null, replay: null,
    };
    const html = render({ proposed: [skill, { ...skill, id: 'imp_t' }], history: [], links: {}, spentTodayUsd: 0 });
    expect(html).not.toContain('Keep all');
  });

  it('a skill edit names its skill, and its replay test opens from the card', async () => {
    const list = await new FixtureTransport().request('improvements.list', { botId: 'bot_ledger' });
    const html = render({ ...list, proposed: list.proposed.filter((i) => i.kind === 'skill_edit') });
    expect(html).toContain('Sign off with &quot;Thanks, team&quot;');
    expect(html).toContain('Better in 2 of 3 · $0.03');
    expect(html).not.toContain('Keep all');
  });

  it('a card without a test offers Test this change', () => {
    const html = render({ proposed: [{ id: 'imp_l', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'lesson', targetId: null, beforeText: null, afterText: 'Be brief.', rationale: 'r', evidence: [], confidence: 0.5, source: 'review', status: 'proposed', createdAt: 0, decidedAt: null, decidedBy: null, appliedRef: null, replay: null }], history: [], links: {}, spentTodayUsd: 0 });
    expect(html).toContain('Test this change');
  });

  it('says what happens when there is nothing, and when suggestions are off', () => {
    const empty = { proposed: [], history: [], links: {}, spentTodayUsd: 0 };
    expect(render(empty)).toContain('Nothing changes until you keep it');
    expect(render(empty, { suggestOn: false })).toContain('Agents that learn is off in Settings › Advanced › Early features.');
  });
});

describe('earned autonomy on the Improvements list (step 4)', () => {
  it('the offer says it plainly, with Keep, Keep for 7 days and Reject, no edit, and never Keep all', async () => {
    const list = await new FixtureTransport().request('improvements.list', { botId: 'bot_ledger' });
    const earned = list.proposed.filter((i) => i.kind === 'autonomy_grant');
    const html = render({ ...list, proposed: earned });
    expect(html).toContain('has asked 12 times to edit <code>reports/month-end.md</code>. You said yes every time, with no changes. Let it do this without asking?');
    expect(html).toContain('12 clean yeses over 4 days');
    expect(html).toContain('Keep for 7 days');
    expect(html).toContain('Reject');
    expect(html).not.toContain('Edit and keep');
    expect(html).not.toContain('Keep all');
    expect(html).not.toMatch(/danger/);
  });
});
