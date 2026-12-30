/**
 * The run ledger: every run in a period, who it was for, and what it cost --
 * the page somebody invoices their clients from.
 *
 * ONE SOURCE, SO IT RECONCILES
 *
 * Every figure here is the run's own `costUsd`, which is the column the Spend
 * view sums (`runs.spendByBot`). Nothing is re-priced, re-derived from steps
 * or rounded before it is added up, so the ledger for "this month" and Spend
 * for this month are the same number by construction, not by coincidence.
 *
 * MONEY IN MILLIONTHS
 *
 * The CSV writes each amount to six decimal places, and its totals are added
 * up from those same six-decimal amounts, as whole millionths of a dollar. A
 * spreadsheet that sums the run rows therefore arrives at exactly the total
 * row the file already carries -- no float drift in the last digit for an
 * accountant to ask about.
 */

import type { Id, RunStatus } from './domain.js';
import { clientTagFor } from './clients.js';
import { csvLine } from './tables.js';

export interface LedgerRun {
  runId: Id;
  botId: Id;
  botName: string;
  client: string | null;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  costUsd: number;
  /**
   * `metered` when every model call in the run was priced by the Gateway,
   * `local` when every one ran on this computer (a true $0), `estimated`
   * otherwise, `none` when the run made no model call.
   */
  costLabel: 'metered' | 'estimated' | 'local' | 'none';
  steps: number;
  /** What was asked, for a person scanning the list. First line only. */
  prompt: string;
  /** The conversation it ran in, and that conversation's title: what a receipt is called. Absent from an older daemon. */
  threadId?: Id;
  threadTitle?: string | null;
}

export interface LedgerClientTotal {
  /** Null is "no client". */
  client: string | null;
  runs: number;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  /** `metered` (or `local`) only if every run in the group was. */
  costLabel: 'metered' | 'estimated' | 'local' | 'none';
}

export interface LedgerFilter {
  /** Inclusive, ISO. Absent means from the beginning. */
  from?: string;
  /** Exclusive, ISO. Absent means up to now. */
  to?: string;
  botId?: Id;
  /** A client name; null means runs billed to nobody; absent means all. */
  client?: string | null;
  status?: RunStatus;
}

export interface LedgerSummary {
  runs: LedgerRun[];
  byClient: LedgerClientTotal[];
  totalUsd: number;
  totalRuns: number;
  /** Every client name any run in the workspace has been billed to. */
  clients: string[];
  /** True when there were more runs than the list carries; the totals still count them all. */
  truncated: boolean;
}

/** A dollar amount as whole millionths. */
export const toMicros = (usd: number): number => Math.round(usd * 1_000_000);
const fromMicros = (m: number): number => m / 1_000_000;
const usd6 = (micros: number): string => (micros / 1_000_000).toFixed(6);

function combineLabel(
  a: LedgerRun['costLabel'],
  b: LedgerRun['costLabel'],
): LedgerRun['costLabel'] {
  if (a === 'none') return b;
  if (b === 'none') return a;
  if (a === b && (a === 'metered' || a === 'local')) return a;
  return 'estimated';
}

/**
 * Totals per client, largest first, with "no client" last. Money is added up
 * in millionths so the totals equal the sum of the rounded run amounts.
 */
export function totalsByClient(runs: readonly LedgerRun[]): LedgerClientTotal[] {
  const groups = new Map<string, LedgerClientTotal & { micros: number }>();
  for (const r of runs) {
    const key = r.client === null ? '' : (clientTagFor(r.client) ?? r.client);
    const g = groups.get(key) ?? {
      client: r.client,
      runs: 0,
      costUsd: 0,
      micros: 0,
      tokensIn: 0,
      tokensOut: 0,
      costLabel: 'none' as const,
    };
    g.runs += 1;
    g.micros += toMicros(r.costUsd);
    g.tokensIn += r.tokensIn;
    g.tokensOut += r.tokensOut;
    g.costLabel = combineLabel(g.costLabel, r.costLabel);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ micros, ...g }) => ({ ...g, costUsd: fromMicros(micros) }))
    .sort((x, y) => {
      if (x.client === null) return 1;
      if (y.client === null) return -1;
      return y.costUsd - x.costUsd || x.client.localeCompare(y.client);
    });
}

export function summarizeLedger(
  runs: readonly LedgerRun[],
  opts: { clients?: readonly string[]; truncated?: boolean } = {},
): LedgerSummary {
  const byClient = totalsByClient(runs);
  const micros = runs.reduce((sum, r) => sum + toMicros(r.costUsd), 0);
  return {
    runs: [...runs],
    byClient,
    totalUsd: fromMicros(micros),
    totalRuns: runs.length,
    clients: [...(opts.clients ?? [])],
    truncated: opts.truncated ?? false,
  };
}

/** Does one run pass a filter? The daemon filters in SQL; fixtures use this. */
export function inLedger(r: LedgerRun, f: LedgerFilter): boolean {
  if (f.from && r.startedAt < f.from) return false;
  if (f.to && r.startedAt >= f.to) return false;
  if (f.botId && r.botId !== f.botId) return false;
  if (f.status && r.status !== f.status) return false;
  if (f.client !== undefined) {
    if (f.client === null ? r.client !== null : r.client !== f.client) return false;
  }
  return true;
}

export const LEDGER_CSV_HEADER = [
  'row',
  'date',
  'run_id',
  'bot',
  'client',
  'client_tag',
  'status',
  'runs',
  'tokens_in',
  'tokens_out',
  'tokens_cached',
  'cost_usd',
  'cost_basis',
] as const;

/**
 * The ledger as one CSV an invoice can be built from.
 *
 * One row per run (`row` = `run`), then one per client (`client total`), then
 * a grand `total` -- the same columns throughout, so a spreadsheet can filter
 * on `row` and every sum lines up. `cost_basis` says, per row, whether the
 * amount is the Gateway's metered figure or an estimate; a total is `metered`
 * only if everything in it was.
 */
export function ledgerCsv(runs: readonly LedgerRun[]): string {
  const lines: string[] = [csvLine([...LEDGER_CSV_HEADER])];
  const basis = (l: LedgerRun['costLabel']): string => (l === 'none' ? '' : l);

  for (const r of runs) {
    lines.push(
      csvLine([
        'run',
        r.startedAt.slice(0, 10),
        r.runId,
        r.botName,
        r.client ?? '',
        clientTagFor(r.client) ?? '',
        r.status,
        1,
        r.tokensIn,
        r.tokensOut,
        r.tokensCached,
        usd6(toMicros(r.costUsd)),
        basis(r.costLabel),
      ]),
    );
  }

  let allMicros = 0;
  let allIn = 0;
  let allOut = 0;
  let allCached = 0;
  let allLabel: LedgerRun['costLabel'] = 'none';
  for (const g of totalsByClient(runs)) {
    const inGroup = runs.filter((r) =>
      g.client === null ? r.client === null : r.client !== null && clientTagFor(r.client) === clientTagFor(g.client),
    );
    const micros = inGroup.reduce((s, r) => s + toMicros(r.costUsd), 0);
    const cached = inGroup.reduce((s, r) => s + r.tokensCached, 0);
    allMicros += micros;
    allIn += g.tokensIn;
    allOut += g.tokensOut;
    allCached += cached;
    allLabel = combineLabel(allLabel, g.costLabel);
    lines.push(
      csvLine([
        'client total',
        '',
        '',
        '',
        g.client ?? '(no client)',
        clientTagFor(g.client) ?? '',
        '',
        g.runs,
        g.tokensIn,
        g.tokensOut,
        cached,
        usd6(micros),
        basis(g.costLabel),
      ]),
    );
  }
  lines.push(
    csvLine(['total', '', '', '', '', '', '', runs.length, allIn, allOut, allCached, usd6(allMicros), basis(allLabel)]),
  );
  return `${lines.join('\r\n')}\r\n`;
}
