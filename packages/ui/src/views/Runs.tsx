import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatUsd, ledgerCsv } from '@harness/core';
import type { LedgerFilter, LedgerRun, LedgerSummary, RunStatus } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatTokens } from '../lib/format.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { Select, type SelectOption } from '../components/Select.js';
import { STATUS } from '../components/RunCard.js';
import { EmptyState } from '../components/EmptyState.js';
import { Timeline } from '../components/Icon.js';
import './views.css';
import './runs.css';

/** Runs fetched per request when exporting; the export keeps asking until it has them all. */
const EXPORT_PAGE = 2000;

/**
 * Every run, what it cost and who it was for.
 *
 * The page somebody invoices from. The totals come from the same `cost_usd`
 * the Spend view adds up (see core/ledger.ts), so "this month" here and Spend
 * for this month are one number. "Export CSV" writes one row per run, one per
 * client and a grand total, in the same columns, so a spreadsheet can filter
 * on the first and every sum lines up.
 */

type Period = 'month' | 'last_month' | 'week' | 'all';

const PERIODS: Array<SelectOption<Period>> = [
  { value: 'month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'all', label: 'All time' },
];

/** In UTC months, which is the period Spend and the Console both use. */
function periodRange(p: Period, now = new Date()): { from: string; to?: string } {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (p === 'month') return { from: monthStart.toISOString() };
  if (p === 'last_month') {
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return { from: prev.toISOString(), to: monthStart.toISOString() };
  }
  if (p === 'week') return { from: new Date(now.getTime() - 7 * 86_400_000).toISOString() };
  return { from: new Date(0).toISOString() };
}

const STATUSES: RunStatus[] = ['done', 'failed', 'cancelled', 'blocked', 'awaiting_approval', 'running'];

/** "Acme" for a client, and something readable for none. */
const clientLabel = (c: string | null): string => c ?? 'No client';

/** A select's value for "no client", which a string field cannot otherwise say. */
const NO_CLIENT = '\u0000none';
const ALL = '';

export function Runs(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const initialClient = state.view.kind === 'runs' ? state.view.client : undefined;

  const [period, setPeriod] = useState<Period>('month');
  const [botId, setBotId] = useState<string>(ALL);
  const [client, setClient] = useState<string>(
    initialClient === undefined ? ALL : initialClient === null ? NO_CLIENT : initialClient,
  );
  const [status, setStatus] = useState<string>(ALL);
  const [ledger, setLedger] = useState<LedgerSummary | null>(null);
  const [exporting, setExporting] = useState(false);

  const filter = useMemo((): LedgerFilter => {
    const f: LedgerFilter = { ...periodRange(period) };
    if (botId) f.botId = botId;
    if (client === NO_CLIENT) f.client = null;
    else if (client) f.client = client;
    if (status) f.status = status as RunStatus;
    return f;
  }, [period, botId, client, status]);

  const load = useCallback(async () => {
    const got = await actions.ask('runs.ledger', filter);
    if (got) setLedger(got);
  }, [actions, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  // A run finishing, or costing more, changes the figures on screen.
  useEffect(() => actions.listen('run.updated', () => void load()), [actions, load]);

  async function exportCsv(): Promise<void> {
    setExporting(true);
    try {
      // Page by page, so every run that matches is exported however many there
      // are. It used to stop at 2,000 and ask for a narrower filter (#84).
      const runs: LedgerRun[] = [];
      for (;;) {
        const page = await actions.ask('runs.ledger', { ...filter, limit: EXPORT_PAGE, offset: runs.length });
        if (!page) return;
        runs.push(...page.runs);
        if (!page.truncated || page.runs.length === 0) break;
      }
      const stamp = (filter.from ?? '').slice(0, 7) || 'all';
      const name = `runs-${period === 'all' ? 'all-time' : stamp}${client && client !== NO_CLIENT ? `-${client}` : ''}.csv`;
      await saveBytesAs(name.replace(/[^\w.-]+/g, '-'), new TextEncoder().encode(ledgerCsv(runs)), 'text/csv');
    } finally {
      setExporting(false);
    }
  }

  const bots = state.bots;
  const botOptions: Array<SelectOption<string>> = [
    { value: ALL, label: 'All agents' },
    ...bots.map((b) => ({ value: b.id, label: b.name })),
  ];
  const clientOptions: Array<SelectOption<string>> = [
    { value: ALL, label: 'All clients' },
    ...(ledger?.clients ?? []).map((c) => ({ value: c, label: c })),
    { value: NO_CLIENT, label: 'No client' },
  ];
  const statusOptions: Array<SelectOption<string>> = [
    { value: ALL, label: 'Any status' },
    ...STATUSES.map((s) => ({ value: s, label: STATUS[s].label })),
  ];

  const nothing = ledger !== null && ledger.totalRuns === 0;
  const maxClient = Math.max(0.000001, ...(ledger?.byClient ?? []).map((c) => c.costUsd));
  const anyEstimated = (ledger?.runs ?? []).some((r) => r.costLabel === 'estimated');

  return (
    <div className="page page--wide">
      <header className="page__head">
        <h1 className="page__title">Runs</h1>
        <p className="page__sub">
          Every run, what it cost and who it was for. The figures are the ones Spend adds up.
        </p>
      </header>

      <div className="page__body">
        <div className="runs__bar">
          <Select value={period} options={PERIODS} onChange={setPeriod} ariaLabel="Period" className="runs__filter" />
          <Select value={botId} options={botOptions} onChange={setBotId} ariaLabel="Agent" className="runs__filter" />
          <Select value={client} options={clientOptions} onChange={setClient} ariaLabel="Client" className="runs__filter" />
          <Select value={status} options={statusOptions} onChange={setStatus} ariaLabel="Status" className="runs__filter" />
          <span className="runs__spacer" />
          <button
            type="button"
            className="btn btn--sm"
            disabled={exporting || !ledger || ledger.totalRuns === 0}
            onClick={() => void exportCsv()}
          >
            Export CSV
          </button>
        </div>

        {!ledger ? (
          <p className="empty__note">Reading the runs…</p>
        ) : nothing ? (
          <EmptyState
            tight
            glyph={<Timeline />}
            title="No runs match."
            note="Change the period or the filters. A run appears here the moment an agent starts working, with its cost and the client it was billed to."
          />
        ) : (
          <>
            <section className="block">
              <div className="runs__totals-head">
                <h2 className="sect-title block__title">By client</h2>
                <span className="runs__grand">
                  <span className="runs__grand-usd">{formatUsd(ledger.totalUsd)}</span>
                  <span className="runs__grand-note">
                    {ledger.totalRuns} run{ledger.totalRuns === 1 ? '' : 's'}
                    {anyEstimated ? ' · includes estimates' : ''}
                  </span>
                </span>
              </div>
              <ul className="runs__clients">
                {ledger.byClient.map((c) => (
                  <li key={c.client ?? NO_CLIENT} className="bar bar--link">
                    <button
                      type="button"
                      className="bar__hit"
                      onClick={() => setClient(c.client === null ? NO_CLIENT : c.client)}
                      title={`Show only ${clientLabel(c.client)}`}
                    >
                      <span className={`bar__label${c.client === null ? ' runs__none' : ''}`}>{clientLabel(c.client)}</span>
                      <span className="bar__track">
                        <span className="bar__fill" style={{ width: `${Math.max(1.5, (c.costUsd / maxClient) * 100)}%` }} />
                      </span>
                      <span className="bar__note">
                        {c.runs} run{c.runs === 1 ? '' : 's'}
                        {c.costLabel === 'estimated' ? ' · estimated' : ''}
                      </span>
                      <span className="bar__pct">
                        {ledger.totalUsd > 0 ? `${Math.round((c.costUsd / ledger.totalUsd) * 100)}%` : '—'}
                      </span>
                      <span className="bar__usd">{formatUsd(c.costUsd)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="block">
              <h2 className="sect-title block__title">Runs</h2>
              <div className="runs__table" role="table" aria-label="Runs">
                <div className="runs__row runs__row--head" role="row">
                  <span role="columnheader">When</span>
                  <span role="columnheader">Agent</span>
                  <span role="columnheader">Client</span>
                  <span role="columnheader">What was asked</span>
                  <span role="columnheader">Status</span>
                  <span role="columnheader" className="runs__num">Tokens</span>
                  <span role="columnheader" className="runs__num">Cost</span>
                </div>
                {ledger.runs.map((r) => (
                  <RunRow key={r.runId} run={r} onOpen={() => actions.setView({ kind: 'run', runId: r.runId })} />
                ))}
              </div>
              {ledger.truncated ? (
                <p className="hint">Showing the newest {ledger.runs.length}. The totals above count all {ledger.totalRuns}.</p>
              ) : null}
            </section>
          </>
        )}

        <p className="hint hint--strong">
          {state.engine === 'lobstack'
            ? 'Runs on the Lobstack Gateway are metered and tagged with their client, so the same split is in your Console. A cost marked estimated was worked out from published rates.'
            : 'These costs are estimated from published per-token rates, not a bill. The client is recorded here; only the Lobstack Gateway also tags it on its own ledger.'}{' '}
          Set who a workspace&rsquo;s runs are billed to in Settings, or per agent in its profile.
        </p>
      </div>
    </div>
  );
}

function RunRow({ run, onOpen }: { run: LedgerRun; onOpen: () => void }): JSX.Element {
  const status = STATUS[run.status];
  const d = new Date(run.startedAt);
  const when = d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <button type="button" className="runs__row" role="row" onClick={onOpen} style={botHueStyle(run.botId)}>
      <span role="cell" className="runs__when">{when}</span>
      <span role="cell" className="runs__bot">
        <span className="runs__dot" aria-hidden="true" />
        {run.botName}
      </span>
      <span role="cell" className={run.client ? '' : 'runs__none'}>{clientLabel(run.client)}</span>
      <span role="cell" className="runs__prompt">{run.prompt || '—'}</span>
      <span role="cell">
        <span className={`chip${status.tone === 'bad' ? ' chip--bad' : status.tone === 'wait' ? ' chip--wait' : ''}`}>
          {status.label}
        </span>
      </span>
      <span role="cell" className="runs__num">
        {formatTokens(run.tokensIn + run.tokensOut)}
      </span>
      <span role="cell" className="runs__num runs__cost">
        {formatUsd(run.costUsd)}
        {run.costLabel === 'estimated' ? <span className="tl__basis tl__basis--estimated">estimated</span> : null}
      </span>
    </button>
  );
}
