import { together } from './Steps.js';
import { describe, expect, it } from 'vitest';
import type { Approval, Relay, RelayStep, Step } from '@harness/core';
import { xlsx, zipOf } from '../../lib/xlsx.js';
import { picturesOf } from '../bench.js';
import { points } from '../os/WorkApp.js';
import { bookOf, kindOf, paidFrom } from './Accountant.js';
import { goneFrom } from './PutBack.js';
import { checksWhat, jobRecord, stepNote } from './jobRecord.js';

const yes = (o: Partial<Approval>): Approval => ({ id: 'a', kind: 'payment', botId: 'b', target: 'wallet', state: 'granted', intention: 'Pay for hosting', detail: 'To: Fly.io\nThis will pay 412.00 USDC to 0x1', detailJson: '{"payment":{"amountUsd":412}}', createdAt: '2026-12-20T10:00:00Z', decidedAt: '2026-12-20T10:01:00Z', decidedBy: 'person', irreversible: true, ...o }) as Approval;

describe('for your accountant', () => {
  it('is only what was paid, with who said yes and whether the paper is there', () => {
    const rows = paidFrom([yes({}), yes({ id: 'no', state: 'denied' }), yes({ id: 'mail', kind: 'mcp', detail: 'To: Priya', detailJson: '{}' })], () => 'Ledger');
    expect(rows).toEqual([{ id: 'a', at: '2026-12-20T10:01:00Z', to: 'Fly.io', usd: 412, kind: 'Hosting and software', by: 'Ledger', yes: 'You', invoice: null }]);
    expect(kindOf('Delta airline ticket')).toBe('Travel');
    expect(kindOf('Something')).toBe('Everything else');
    const book = bookOf(rows);
    expect(book.map((s) => s.name)).toEqual(['Payments', 'By category', 'Missing invoices']);
    expect(book[1]!.rows).toEqual([['Hosting and software', '1', 412]]);
    expect(bookOf(rows.map((r) => ({ ...r, invoice: 'fly.pdf' }))).length).toBe(2);
  });
  it('makes a file a spreadsheet opens, where a name can’t run as a formula', () => {
    const text = new TextDecoder().decode(xlsx([{ name: 'A/B', cols: ['Who', 'Amount'], rows: [['=1+1 & <b>', 12.5]] }]));
    expect(text).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1 &amp; &lt;b&gt;</t></is></c><c r="B2" s="2"><v>12.5</v></c>');
    expect(text).toContain('<sheet name="A B"');
    /* The checksum every reader looks at: "123456789" is the known one. */
    const z = zipOf([['a', '123456789']]);
    expect(new DataView(z.buffer).getUint32(14, true)).toBe(0xcbf43926);
  });
});

describe('what can’t be put back', () => {
  it('names the payment and the message, and nothing that was turned down', () => {
    const gone = goneFrom([yes({}), yes({ id: 'x', state: 'denied' })], 'Ledger');
    expect(gone).toHaveLength(1);
  });
});

describe('the pictures of a browser job', () => {
  it('are the steps that have one, in order', () => {
    const s = (screenshotSha: string | null): Step => ({ screenshotSha }) as Step;
    expect(picturesOf({ steps: [s('a'), s(null), s('b')] }).map((f) => ('sha256' in f ? [f.sha256, f.name] : null))).toEqual([['a', 'Step 1.jpg'], ['b', 'Step 3.jpg']]);
  });
});

describe('a line on Performance', () => {
  it('ends at now, on the right, and never leaves its box', () => {
    const at = points([0, 50, 200], 100, 100, 40).split(' ').map((x) => x.split(',').map(Number));
    expect(at.at(-1)![0]).toBe(100);
    for (const [, y] of at) expect(y! >= 0 && y! <= 40).toBe(true);
  });
});

describe('steps said together', () => {
  const s = (title: string, state = 'done'): { title: string; state: string } => ({ title, state });
  it('says the same thing once, with how often, and keeps what is happening now apart', () => {
    const list = [s('Read a file'), s('Edited a file'), s('Edited a file'), s('Edited a file'), s('Edited a file', 'failed'), s('Edited a file'), s('Edited a file', 'now')];
    expect(together(list).map((g) => [g[0]!.title, g[0]!.state, g.length])).toEqual([
      ['Read a file', 'done', 1],
      ['Edited a file', 'done', 3],
      ['Edited a file', 'failed', 1],
      ['Edited a file', 'done', 1],
      ['Edited a file', 'now', 1],
    ]);
  });
});

describe('a team’s job in words', () => {
  const steps: RelayStep[] = [
    { botId: 'a', part: 'Match the month', status: 'done', runId: null, messageId: null },
    { botId: 'b', part: 'Check the totals', status: 'done', runId: null, messageId: null, check: true, verdict: 'passed', sentBack: 1 },
    { botId: 'c', part: 'Check the wording', status: 'done', runId: null, messageId: null, check: true, verdict: 'back', yesAt: '2026-12-30T10:00:00.000Z' },
    { botId: 'a', part: 'Send it | today', status: 'done', runId: null, messageId: null, ask: false, yesAt: '2026-12-30T10:05:00.000Z' },
  ];
  const name = (id: string): string => ({ a: 'Ledger', b: 'Pipeline', c: 'Counsel' })[id] ?? 'Nobody';
  it('says whose work a check looks at, past the checks between', () => {
    expect(checksWhat(steps, 2)).toBe(0);
    expect(checksWhat(steps, 0)).toBe(-1);
  });
  it('says what came of each check and whose yes it was', () => {
    const relay: Relay = { state: 'done', plannedBy: 'order', steps };
    expect(steps.map((_, i) => stepNote(relay, i, name))).toEqual([null, 'Passed after one fix', 'Didn’t pass. You let it through', 'You said yes']);
  });
  it('keeps a record that never hides a check a person let through', () => {
    const text = jobRecord({ bodyMd: 'November', createdAt: '2026-12-30T09:00:00.000Z', relay: { state: 'done', plannedBy: 'order', play: { id: 'x', name: 'Month-End Close' }, spentUsd: 1.4, capUsd: 5, steps } }, name);
    expect(text).toContain('# Month-End Close: November');
    expect(text).toContain('Cost of models: $1.40, with a limit of $5.00');
    expect(text).toContain('Counsel (check)');
    expect(text).toContain('Didn’t pass. You let it through');
    expect(text).toContain('Send it / today');
  });
});
