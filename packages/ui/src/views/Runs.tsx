import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatUsd, ledgerCsv, LOCAL_COST_LABEL } from '@harness/core';
import type { LedgerFilter, LedgerRun, LedgerSummary, RunStatus } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatTokens } from '../lib/format.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { Select, type SelectOption } from '../components/Select.js';
import { STATUS, chipClass } from '../components/StatusChip.js';
import { EmptyState } from '../components/EmptyState.js';
import { Timeline } from '../components/Icon.js';
import './views.css';
import './runs.css';

/** Rows drawn before "Show all": the newest, which is what a person checks; Export CSV has every one. */
const RUNS_SHOWN = 20;

/** Runs fetched per request when exporting; the export keeps asking until it has them all. */
const EXPORT_PAGE = 2000;

/**
 * Every run, what it cost and who it was for.
 *
 * The list somebody invoices from, in Spend. The totals come from the same `cost_usd`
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

/**
 * Every run, filterable, with Export CSV: the list somebody invoices from.
 * Part of Spend (it was the Runs page). `initialClient` and `initialBotId`
 * come from a link -- an old Runs link with its client, or an agent's
 * "this month" line.
 *
 * Columns are what a person reads: when, which agent, what was asked, how it
 * ended, what it cost. Client shows only once a run has one (billing clients
 * is an agency's feature); tokens only with Show advanced.
 */
export function RunList({ initialClient, initialBotId }: { initialClient?: string | null; initialBotId?: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();

  const [period, setPeriod] = useState<Period>('month');
  const [botId, setBotId] = useState<string>(initialBotId ?? ALL);
  const [client, setClient] = useState<string>(
    initialClient === undefined ? ALL : initialClient === null ? NO_CLIENT : initialClient,
  );
  const [status, setStatus] = useState<string>(ALL);
  const [ledger, setLedger] = useState<LedgerSummary | null>(null);
  const [exporting, setExporting] = useState(false);
  const [everyRow, setEveryRow] = useState(false);
  useEffect(() => {
    if (initialBotId !== undefined) setBotId(initialBotId);
  }, [initialBotId]);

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
  const clients = ledger?.clients ?? [];
  const showClients = clients.length > 0 || client !== ALL;
  const clientOptions: Array<SelectOption<string>> = [
    { value: ALL, label: 'All clients' },
    ...clients.map((c) => ({ value: c, label: c })),
    { value: NO_CLIENT, label: 'No client' },
  ];
  const statusOptions: Array<SelectOption<string>> = [
    { value: ALL, label: 'Any status' },
    ...STATUSES.map((s) => ({ value: s, label: STATUS[s].label })),
  ];

  const nothing = ledger !== null && ledger.totalRuns === 0;
  const byClient = (ledger?.byClient ?? []).filter((c) => c.client !== null || clients.length > 0);
  const maxClient = Math.max(0.000001, ...byClient.map((c) => c.costUsd));
  const anyEstimated = (ledger?.runs ?? []).some((r) => r.costLabel === 'estimated');
  const cols: RunCols = { client: showClients, tokens: !simple };

  return (
    <section className="block runs" aria-labelledby="runs-title">
      <div className="runs__totals-head">
        <h2 className="sect-title block__title" id="runs-title">
          Runs
        </h2>
        {ledger && !nothing ? (
          <span className="runs__grand">
            <span className="runs__grand-usd">{formatUsd(ledger.totalUsd)}</span>
            <span className="runs__grand-note">
              for {ledger.totalRuns} run{ledger.totalRuns === 1 ? '' : 's'} matching these filters
              {anyEstimated ? ' · includes estimates' : ''}
            </span>
          </span>
        ) : null}
      </div>
      <div className="runs__bar">
        <Select value={period} options={PERIODS} onChange={setPeriod} ariaLabel="Period" className="runs__filter" />
        <Select value={botId} options={botOptions} onChange={setBotId} ariaLabel="Agent" className="runs__filter" />
        {showClients ? (
          <Select value={client} options={clientOptions} onChange={setClient} ariaLabel="Client" className="runs__filter" />
        ) : null}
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
          note="Change the period or the filters. A run appears here the moment an agent starts working, with what it cost."
        />
      ) : (
        <>
          {showClients && byClient.length > 0 ? (
            <ul className="bars runs__clients" aria-label="By client">
              {byClient.map((c) => (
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
                      {c.costLabel === 'estimated' ? ' · estimated' : c.costLabel === 'local' ? ` · ${LOCAL_COST_LABEL}` : ''}
                    </span>
                    <span className="bar__pct">
                      {ledger.totalUsd > 0 ? `${Math.round((c.costUsd / ledger.totalUsd) * 100)}%` : '—'}
                    </span>
                    <span className="bar__usd">{formatUsd(c.costUsd)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="runs__table" role="table" aria-label="Runs" style={{ ['--runs-cols' as string]: runColumns(cols) }}>
            <div className="runs__row runs__row--head" role="row">
              <span role="columnheader">When</span>
              <span role="columnheader">Agent</span>
              {cols.client ? <span role="columnheader">Client</span> : null}
              <span role="columnheader">What was asked</span>
              <span role="columnheader">Status</span>
              {cols.tokens ? (
                <span role="columnheader" className="runs__num">
                  Tokens
                </span>
              ) : null}
              <span role="columnheader" className="runs__num">
                Cost
              </span>
            </div>
            {(everyRow ? ledger.runs : ledger.runs.slice(0, RUNS_SHOWN)).map((r) => (
              <RunRow key={r.runId} run={r} cols={cols} onOpen={() => actions.setView({ kind: 'run', runId: r.runId })} />
            ))}
          </div>
          {!everyRow && ledger.runs.length > RUNS_SHOWN ? (
            <button type="button" className="linkish runs__more" onClick={() => setEveryRow(true)}>
              Show all {ledger.runs.length}
            </button>
          ) : null}
          {ledger.truncated ? (
            <p className="hint">Showing the newest {ledger.runs.length}. The total above counts all {ledger.totalRuns}.</p>
          ) : null}
        </>
      )}
    </section>
  );
}

interface RunCols {
  client: boolean;
  tokens: boolean;
}

/**
 * The table's columns for what it shows. Flexible where text is (agent, what
 * was asked) and fixed where numbers are, so the Cost column ends on the
 * page's right edge at 1280px instead of running past it (it did, with the
 * side panel open and seven fixed columns adding up to more than the page).
 */
export function runColumns(cols: RunCols): string {
  return [
    'minmax(84px, 112px)',
    'minmax(96px, 150px)',
    cols.client ? 'minmax(72px, 120px)' : null,
    'minmax(120px, 1fr)',
    '108px',
    cols.tokens ? '64px' : null,
    'minmax(72px, 112px)',
  ]
    .filter(Boolean)
    .join(' ');
}

function RunRow({ run, cols, onOpen }: { run: LedgerRun; cols: RunCols; onOpen: () => void }): JSX.Element {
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
      {cols.client ? <span role="cell" className={run.client ? '' : 'runs__none'}>{clientLabel(run.client)}</span> : null}
      <span role="cell" className="runs__prompt">{run.prompt || '—'}</span>
      <span role="cell">
        <span className={chipClass(status.tone)}>{status.label}</span>
      </span>
      {cols.tokens ? <span role="cell" className="runs__num">{formatTokens(run.tokensIn + run.tokensOut)}</span> : null}
      <span role="cell" className="runs__num runs__cost">
        {run.costLabel === 'local' ? <span className="tl__basis tl__basis--local">{LOCAL_COST_LABEL}</span> : formatUsd(run.costUsd)}
        {run.costLabel === 'estimated' ? <span className="tl__basis tl__basis--estimated">estimated</span> : null}
      </span>
    </button>
  );
}
