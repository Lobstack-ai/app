import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval, Step, ToolCall } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { RECEIPT_RUN } from '../client/fixtures/receipts.js';
import { approvalsLine, approvedByLine, changedLine, decisionLine, longDuration, receiptPageSteps } from '../lib/receiptPage.js';
import { Receipt } from './RunView.js';

/*
 * A run's receipt (approved design, 2026-12-15): what the agent did, what it
 * changed, and who said yes -- from the fixtures' "Monthly budget", where
 * Ledger made a table, checked it, and asked before posting it to the team.
 */

async function receipt(opts: { simple?: boolean; engine?: string; shared?: boolean } = {}): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  store.set({ simple: opts.simple ?? true, ...(opts.engine ? { engine: opts.engine } : {}) });
  if (opts.shared) store.set({ sharing: { ...store.getSnapshot().sharing, signedIn: true, shared: SHARED } });
  const t = await transport.request('run.timeline', { runId: RECEIPT_RUN });
  const detail = await transport.request('run.get', { runId: RECEIPT_RUN });
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Receipt t={t} detail={detail} />
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

const SHARED = {
  id: '0b6f3d2e-9a1c-4f5e-8d7b-112233445566',
  name: 'Northwind',
  team: { id: 't', name: 'Northwind', slug: 'northwind' },
  role: 'owner' as const,
  lastSyncAt: null,
  syncing: false,
  problem: null,
  waiting: 0,
};

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('the receipt page', () => {
  it('names the run, says what it is, and the way back', async () => {
    const t = text(await receipt());
    expect(t).toContain('Back to the conversation');
    expect(t).toContain('Receipt Monthly budget');
    expect(t).toContain('What Ledger did, what it changed, and who said yes. Only you can see this until you share a link.');
  });

  it('lists the steps in plain words, with who said yes under the one that asked -- in gold', async () => {
    const html = await receipt();
    const steps = html.slice(html.indexOf('<ol class="rcpt__steps"'), html.indexOf('</ol>'));
    expect(text(steps)).toMatch(/^Created a table Looked in a table Posted in a channel Post “Monthly budget” to the Finance team Approved by you · \d{1,2}:\d{2}/);
    expect(steps.match(/class="rcpt__check"/g)).toHaveLength(3);
    expect(steps).toMatch(/class="rcpt__said is-yes">Approved by you/);
  });

  it('sums it up: the agent, what it ran on, what changed, the approvals, the cost and the time', async () => {
    const html = await receipt({ engine: 'lobstack' });
    const sum = text(html.slice(html.indexOf('<section class="rcpt__sum"'), html.indexOf('</section>', html.indexOf('<section class="rcpt__sum"'))));
    expect(sum).toMatch(/^Agent Ledger( · \S+)? Ran on Lobstack Changed Created a table · Posted in a channel · nothing else Approvals 1 asked · 1 approved by you Cost \$0\.02 · billed through Lobstack Time 14 seconds · /);
  });

  it('says the cost in cents in its summary; the exact figure is only in Advanced mode’s steps', async () => {
    const simple = text(await receipt({ engine: 'lobstack' }));
    expect(simple).not.toContain('$0.021');
    const advanced = await receipt({ engine: 'lobstack', simple: false });
    const sum = advanced.slice(advanced.indexOf('<section class="rcpt__sum"'), advanced.indexOf('</section>', advanced.indexOf('<section class="rcpt__sum"')));
    expect(text(sum)).toContain('Cost $0.02 · billed through Lobstack');
    expect(text(advanced.slice(advanced.indexOf('<section class="rcpt__full"')))).toContain('$0.021');
  });

  it('offers only what the app can do: Download PDF, and Copy link only in a shared workspace', async () => {
    const t = text(await receipt());
    expect(t).toContain('Download PDF');
    expect(t).not.toContain('Copy link');
    expect(text(await receipt({ shared: true }))).toContain('Download PDF Copy link');
    // Undo this run is the run's own Undo changes: only when it changed files it can put back, which this one did not.
    expect(t).not.toContain('Undo this run');
  });

  it('Advanced keeps the full timeline under it', async () => {
    expect(text(await receipt({ simple: false }))).toContain('When, on the run’s clock');
    expect(text(await receipt({ simple: true }))).not.toContain('When, on the run’s clock');
  });
});

describe('the receipt’s words', () => {
  const at = (s: number): string => new Date(Date.UTC(2026, 11, 15, 14, 41, s)).toISOString();
  const step = (id: string, kind: Step['kind'], s: number, summary = ''): Step => ({ id, runId: 'r', ordinal: s, kind, summary, model: null, createdAt: at(s) }) as Step;
  const call = (stepId: string, tool: string, isReadOnly: boolean, ok = true): ToolCall =>
    ({ id: `tc_${stepId}`, stepId, runId: 'r', server: 'lobstack', tool, argsJson: '{}', resultJson: '{}', isReadOnly, ok, injection: null, createdAt: '' }) as ToolCall;
  const approval = (s: number, extra: Partial<Approval> = {}): Approval =>
    ({ id: `a${s}`, runId: 'r', intention: 'Post it to Finance', state: 'granted', decidedBy: 'person', decidedByName: null, createdAt: at(s), decidedAt: at(s + 2), ...extra }) as Approval;

  it('an approval belongs to the step it was asked for, and thinking is not a step', () => {
    const steps = [step('t', 'think', 0), step('a', 'tool', 1), step('b', 'tool', 5), step('m', 'message', 9)];
    const calls = [call('a', 'create_table', false), call('b', 'post_to_channel', false)];
    const shown = receiptPageSteps(steps, calls, [approval(5)]);
    expect(shown.map((s) => [s.title, s.approval?.id ?? null])).toEqual([
      ['Created a table', null],
      ['Posted in a channel', 'a5'],
      ['Wrote the reply', null],
    ]);
    expect(shown[1]!.detail).toBe('Post it to Finance');
  });

  it('a step that failed says so', () => {
    const shown = receiptPageSteps([step('a', 'tool', 1)], [call('a', 'create_table', false, false)], []);
    expect(shown[0]).toMatchObject({ failed: true, detail: 'It didn’t work.' });
  });

  it('who said yes, and to what', () => {
    expect(decisionLine(approval(1)).text).toMatch(/^Approved by you · /);
    expect(decisionLine(approval(1)).yes).toBe(true);
    expect(decisionLine(approval(1, { decidedByName: 'Maya' })).text).toMatch(/^Approved by Maya · /);
    expect(decisionLine(approval(1, { state: 'denied' }))).toMatchObject({ yes: false });
    expect(approvalsLine([approval(1)])).toBe('1 asked · 1 approved by you');
    expect(approvalsLine([])).toBe('None needed');
    expect(approvalsLine([approval(1), approval(3, { decidedByName: 'Maya' })])).toBe('2 asked · 1 approved by you · 1 approved by Maya');
  });

  it('the Approvals page’s receipts say who approved', () => {
    expect(approvedByLine([approval(1)])).toBe('Approved by you');
    expect(approvedByLine([approval(1, { decidedByName: 'Maya' })])).toBe('Approved by Maya');
    expect(approvedByLine([])).toBe('Nothing needed approval');
    expect(approvedByLine([approval(1, { decidedBy: 'policy' })])).toBe('Approved by its settings');
  });

  it('what changed, counted from calls that went through', () => {
    const steps = [step('a', 'tool', 1), step('b', 'tool', 2), step('c', 'tool', 3)];
    expect(changedLine(steps, [call('a', 'create_table', false), call('b', 'query_table', true), call('c', 'add_rows', false, false)])).toBe('Created a table · nothing else');
    expect(changedLine(steps, [call('b', 'query_table', true)])).toBe('Nothing');
  });

  it('time in words', () => {
    expect(longDuration(14_000)).toBe('14 seconds');
    expect(longDuration(61_000)).toBe('1 minute');
    expect(longDuration(65 * 60_000)).toBe('1 hour 5 minutes');
  });
});
