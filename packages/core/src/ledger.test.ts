import { describe, expect, it } from 'vitest';
import { inLedger, ledgerCsv, summarizeLedger, toMicros, type LedgerRun } from './ledger.js';
import { parseCsv } from './tables.js';

const run = (id: string, client: string | null, costUsd: number, over: Partial<LedgerRun> = {}): LedgerRun => ({
  runId: id,
  botId: 'bot_1',
  botName: 'Scout',
  client,
  status: 'done',
  startedAt: '2026-09-10T09:00:00.000Z',
  endedAt: '2026-09-10T09:01:00.000Z',
  tokensIn: 1000,
  tokensOut: 100,
  tokensCached: 0,
  costUsd,
  costLabel: 'metered',
  steps: 3,
  prompt: 'x',
  ...over,
});

// Float sums that do not add up exactly in binary: 0.1 + 0.2 and friends.
const RUNS = [
  run('r1', 'Acme', 0.1),
  run('r2', 'Acme', 0.2, { costLabel: 'estimated' }),
  run('r3', 'Globex', 0.0000015),
  run('r4', null, 0.3333333),
  run('r5', 'acme', 0.05), // same client, typed differently: one tag
];

describe('the ledger', () => {
  it('totals per client, largest first, no client last', () => {
    const s = summarizeLedger(RUNS);
    expect(s.byClient.map((g) => [g.client, g.runs, g.costUsd, g.costLabel])).toEqual([
      ['Acme', 3, 0.35, 'estimated'],
      ['Globex', 1, 0.000002, 'metered'],
      [null, 1, 0.333333, 'metered'],
    ]);
    expect(s.totalRuns).toBe(5);
  });

  it('writes a CSV whose rows add up to its totals exactly', () => {
    const rows = parseCsv(ledgerCsv(RUNS));
    const [header, ...body] = rows;
    const col = (name: string) => header!.indexOf(name);
    const micros = (r: string[]) => Math.round(Number(r[col('cost_usd')]) * 1e6);

    const runRows = body.filter((r) => r[0] === 'run');
    const clientRows = body.filter((r) => r[0] === 'client total');
    const total = body.find((r) => r[0] === 'total')!;
    expect(runRows).toHaveLength(5);

    const sumRuns = runRows.reduce((s, r) => s + micros(r), 0);
    const sumClients = clientRows.reduce((s, r) => s + micros(r), 0);
    expect(sumRuns).toBe(micros(total));
    expect(sumClients).toBe(micros(total));
    expect(micros(total)).toBe(toMicros(summarizeLedger(RUNS).totalUsd));
    expect(total[col('runs')]).toBe('5');

    const acme = clientRows.find((r) => r[col('client')] === 'Acme')!;
    expect(acme[col('client_tag')]).toBe('acme');
    expect(acme[col('runs')]).toBe('3');
    expect(acme[col('cost_basis')]).toBe('estimated');
    expect(clientRows.find((r) => r[col('client')] === '(no client)')).toBeDefined();
  });

  it('says estimated on every row whose cost is not the Gateway figure', () => {
    const rows = parseCsv(ledgerCsv(RUNS));
    const basis = rows[0]!.indexOf('cost_basis');
    const r2 = rows.find((r) => r[2] === 'r2')!;
    expect(r2[basis]).toBe('estimated');
    expect(rows.find((r) => r[0] === 'total')![basis]).toBe('estimated');
  });

  it('filters by client, including "no client"', () => {
    expect(RUNS.filter((r) => inLedger(r, { client: null })).map((r) => r.runId)).toEqual(['r4']);
    expect(RUNS.filter((r) => inLedger(r, { client: 'Globex' })).map((r) => r.runId)).toEqual(['r3']);
    expect(RUNS.filter((r) => inLedger(r, { from: '2026-09-11T00:00:00.000Z' }))).toEqual([]);
  });
});
