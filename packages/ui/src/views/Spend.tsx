import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { describeSaving, isOutsideAgentModel, LOCAL_COST_LABEL, OWN_ACCOUNT_COST, type Id, type WorkspacePerformance } from '@harness/core';
import type { SavingDescription, SpendSummary } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { presenceFor } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatCents, formatTokens, modelName } from '../lib/format.js';
import { Coins } from '../components/Icon.js';
import { EmptyState } from '../components/EmptyState.js';
import { Collapsible } from '../components/Collapsible.js';
import { PerformanceView } from '../components/Performance.js';
import { AgentsTable } from './AgentsTable.js';
import { RunList } from './Runs.js';
import { PlanUsage } from './PlanUsage.js';
import { monthSoFar } from '../components/SpendLimit.js';
import '../components/performance.css';
import './views.css';

/*
 * SPEND: what your agents did, and what it cost.
 *
 * One page where there were four (2026-12 sweep, P0-3). Runs repeated Spend's
 * split by client; Spend had By agent and, further down, Budgets -- the same
 * agents twice; Performance had the same costs again as medians; Background
 * tasks repeated Approvals. So, top to bottom:
 *
 *   1. the month's total, and what that figure is (metered or estimated);
 *   2. each agent: what it spent against its cap, one row, opening the cap;
 *   3. every run, filterable, with Export CSV (the invoicing list);
 *   4. Details, folded and only with Show advanced: by model, tokens, savings,
 *      performance (medians, denials). Nothing was deleted; it is one fold away;
 *   5. Plan and usage: the Lobstack allowance, bought credit and the plan
 *      (moved from Settings, 2026-12-13; views/PlanUsage.tsx).
 */

/* ------------------------------------------------------------------ */
/* Bars                                                                */
/* ------------------------------------------------------------------ */

interface BarRow {
  key: string;
  label: string;
  usd: number;
  note: string;
  hue?: CSSProperties;
  onOpen?: () => void;
  openLabel?: string;
  /** Said in place of the figure: an outside agent's usage, on the person's own account. */
  usdText?: string;
}

/** An outside agent's row with no figure: it ran on the person's own account, which "$0.00" would call free. */
const ownAccountRow = (model: string, usd: number): boolean => isOutsideAgentModel(model) && usd === 0;

function Bars({ rows, total }: { rows: BarRow[]; total: number }): JSX.Element {
  const max = Math.max(total, ...rows.map((r) => r.usd), 0.0001);
  return (
    <ul className="bars">
      {rows.map((row) => {
        const body = (
          <>
            <span className="bar__label">{row.label}</span>
            <span className="bar__track">
              <span
                className="bar__fill"
                style={{ width: `${Math.max(1.5, (row.usd / max) * 100)}%` }}
              />
            </span>
            <span className="bar__note">{row.note}</span>
            <span className="bar__pct">
              {total > 0 ? `${Math.round((row.usd / total) * 100)}%` : '—'}
            </span>
            <span className="bar__usd">{row.usdText ?? formatCents(row.usd)}</span>
          </>
        );
        return (
          <li key={row.key} className={`bar${row.onOpen ? ' bar--link' : ''}`} style={row.hue}>
            {row.onOpen ? (
              <button
                type="button"
                className="bar__hit"
                onClick={row.onOpen}
                title={row.openLabel}
                aria-label={row.openLabel}
              >
                {body}
              </button>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Savings                                                             */
/* ------------------------------------------------------------------ */

/**
 * What the router saved, kept apart by what it was measured against.
 *
 * One combined "saved $X" is the number a person would quote, and it is the one
 * this view may not print: most of it is usually `plan_ceiling`, where the bot
 * sent `auto` and the Gateway compared against the priciest model the plan
 * allows. `describeSaving` -- the same function the run trace uses -- decides
 * the wording for each group, so a ceiling comparison cannot come to read as
 * money saved in one view and not the other.
 */
function Savings({ rows }: { rows: SpendSummary['savings'] }): JSX.Element | null {
  const described = rows
    .map((row) => ({
      key: `${row.baselineReason ?? 'unnamed'}:${row.baselineModel ?? ''}`,
      d: describeSaving(row),
    }))
    .filter((r): r is { key: string; d: SavingDescription } => r.d !== null);

  if (described.length === 0) return null;

  return (
    <section className="block">
      <h2 className="sect-title block__title">Savings</h2>
      <ul className="savings">
        {described.map(({ key, d }) => (
          <li key={key} className={`saving saving--${d.label === 'saved' ? 'named' : 'ceiling'}`}>
            <span className="saving__usd">{formatCents(d.usd)}</span>
            <span className="saving__label">{d.label}</span>
            <span className="saving__note">
              {d.note ?? 'Against the models that were actually asked for — like for like.'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Tokens                                                              */
/* ------------------------------------------------------------------ */

/**
 * Every kind of token the vendor bills, by model, in the columns a vendor's
 * own dashboard uses -- requests, input, cache read, cache write, output -- so
 * the two can be read side by side. Cache writes are the column that was
 * missing, and on a long agent turn usually the largest line of the bill.
 */
function Tokens({ spend }: { spend: SpendSummary }): JSX.Element | null {
  const models = useAppState().models;
  const rows = spend.byModel;
  if (rows.length === 0) return null;
  const sum = (k: 'requests' | 'tokensIn' | 'tokensCached' | 'tokensCacheWrite' | 'tokensOut') =>
    rows.reduce((n, r) => n + r[k], 0);
  return (
    <div className="usage-table__wrap">
      <table className="usage-table">
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col">Requests</th>
            <th scope="col">Input</th>
            <th scope="col">Cache read</th>
            <th scope="col">Cache write</th>
            <th scope="col">Output</th>
            <th scope="col">Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.model}>
              <th scope="row" title={m.model}>
                {modelName(models, m.model)}
              </th>
              <td>{m.requests}</td>
              <td>{formatTokens(m.tokensIn)}</td>
              <td>{formatTokens(m.tokensCached)}</td>
              <td>{formatTokens(m.tokensCacheWrite)}</td>
              <td>{formatTokens(m.tokensOut)}</td>
              <td>{ownAccountRow(m.model, m.usd) ? OWN_ACCOUNT_COST : formatCents(m.usd)}</td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 ? (
          <tfoot>
            <tr>
              <th scope="row">All models</th>
              <td>{sum('requests')}</td>
              <td>{formatTokens(sum('tokensIn'))}</td>
              <td>{formatTokens(sum('tokensCached'))}</td>
              <td>{formatTokens(sum('tokensCacheWrite'))}</td>
              <td>{formatTokens(sum('tokensOut'))}</td>
              <td>{formatCents(rows.reduce((n, r) => n + r.usd, 0))}</td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

const SOURCE_LABEL = { turn: 'agents working', router: 'routing messages', taste: 'learning taste', review: 'looking back at work', replay: 'testing skill changes', writing: 'writing for you' } as const;

/**
 * What the figures are, decided by how each request was priced, not by which
 * engine is selected now: a month can mix engines, and one estimated request
 * makes the total an estimate.
 */
function caveatOf(spend: SpendSummary): { short: string; long: string } {
  const { metered, estimated, unpriced } = spend.basis;
  // Absent from a daemon from before the local engine.
  const local = spend.basis.local ?? 0;
  const all = metered + estimated + unpriced + local;
  if (all > 0 && local === all) {
    return {
      short: LOCAL_COST_LABEL,
      long: 'Every request ran on a model on this computer, so nothing was billed.',
    };
  }
  // A request on this computer adds a true $0, so it leaves a metered total metered.
  if (metered > 0 && metered + local === all) {
    return {
      short: 'metered by your Lobstack account',
      long: 'Metered by your Lobstack account; the same figures are on lobstack.ai.',
    };
  }
  const missing =
    unpriced > 0
      ? ` ${unpriced} request${unpriced === 1 ? '' : 's'} used a model with no published rate here, so ${unpriced === 1 ? 'its' : 'their'} tokens are counted and ${unpriced === 1 ? 'its' : 'their'} cost is not.`
      : '';
  return {
    short: unpriced > 0 ? `estimated · ${unpriced} unpriced` : 'estimated, not a bill',
    long:
      'Estimated from the tokens each vendor reported and its published per-token rates, cache reads and writes included. It is not a bill: a key bought through a reseller is billed at the reseller’s own rates, which can differ.' +
      missing,
  };
}

/* ------------------------------------------------------------------ */
/* Each agent: what it spent, against its cap                           */
/* ------------------------------------------------------------------ */

/**
 * The actionable half of this screen, and By agent with it (they listed the
 * same agents twice). Spend that has already happened is history; a cap is
 * the only thing here that changes what happens next. An agent over its cap is
 * paused -- it has stopped, and it says so here.
 */
function EachAgent({ spend }: { spend: SpendSummary | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [all, setAll] = useState(false);
  const bots = state.bots.filter((b) => !b.archived);
  const runsOf = new Map((spend?.byBot ?? []).map((b) => [b.botId, b.runs]));

  if (bots.length === 0) return <p className="empty__note">No agents yet.</p>;

  // The busiest first: the one a person came here to check is usually at the top.
  const sorted = [...bots].sort((a, b) => presenceFor(state, b.id).spendMtdUsd - presenceFor(state, a.id).spendMtdUsd);
  /* The ones that spent something, or are paused, first; the idle rest one press away. */
  const busy = sorted.filter((b) => presenceFor(state, b.id).spendMtdUsd > 0 || presenceFor(state, b.id).budgetPaused);
  const quiet = sorted.length - busy.length;
  const shown = all || busy.length === 0 ? sorted : busy;
  return (
    <>
    <ul className="budgets">
      {shown.map((bot) => {
        const p = presenceFor(state, bot.id);
        const capped = bot.budgetUsd > 0;
        /* Against the cap: its work and the money it paid, as the cap is held (core spendLimit.ts). */
        const month = monthSoFar(state, bot.id);
        const pct = capped ? Math.min(100, (month / bot.budgetUsd) * 100) : 0;
        const near = capped && pct >= 80;
        const runs = runsOf.get(bot.id) ?? 0;
        return (
          <li key={bot.id} className="budget" style={botHueStyle(bot.id)}>
            <button
              type="button"
              className="budget__hit"
              onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'budget' })}
              aria-label={`${bot.name}: ${formatCents(month)} this month. Change its monthly cap`}
            >
              <span className="budget__name">{bot.name}</span>
              {p.budgetPaused ? <span className="chip chip--bad">paused</span> : <span className="budget__runs">{runs === 1 ? '1 run' : `${runs} runs`}</span>}
              {capped ? (
                <span className="budget__track">
                  <span
                    className={`budget__fill${p.budgetPaused ? ' is-over' : near ? ' is-near' : ''}`}
                    style={{ width: `${Math.max(1.5, pct)}%` }}
                  />
                </span>
              ) : (
                <span className="budget__track budget__track--none" />
              )}
              <span className="budget__figures">
                {capped ? `${formatCents(month)} of ${formatCents(bot.budgetUsd)}` : formatCents(month)}
              </span>
              <span className="budget__pct">{capped ? `${Math.round(pct)}%` : 'Set a cap'}</span>
            </button>
          </li>
        );
      })}
    </ul>
    {quiet > 0 && busy.length > 0 ? (
      <button type="button" className="linkish budgets__more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
        {all ? 'Show only the agents that spent something' : `${quiet} more with nothing spent this month`}
      </button>
    ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Details (Show advanced): by model, tokens, savings, performance      */
/* ------------------------------------------------------------------ */

function usePerformance(): WorkspacePerformance | null {
  const actions = useActions();
  const [perf, setPerf] = useState<WorkspacePerformance | null>(null);
  const reload = useCallback(() => {
    void actions.ask('metrics.workspace', {}).then((p) => p && setPerf(p));
  }, [actions]);
  useEffect(() => {
    reload();
    const offRun = actions.listen('run.updated', (p) => {
      if (p.run.endedAt) reload();
    });
    const offApproval = actions.listen('approval.resolved', () => reload());
    return () => {
      offRun();
      offApproval();
    };
  }, [actions, reload]);
  return perf;
}

function Details({ spend }: { spend: SpendSummary }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const perf = usePerformance();
  const side = spend.bySource.filter((s) => s.source !== 'turn' && s.requests > 0);
  const nameOf = (botId: Id): string => state.bots.find((b) => b.id === botId)?.name ?? 'A deleted agent';
  return (
    <Collapsible label="Details" summary="by model, tokens, savings and how each agent performs" className="spend__details">
      {spend.byModel.length > 0 ? (
        <section className="block">
          <h2 className="sect-title block__title">By model</h2>
          <Bars
            total={spend.totalUsd}
            rows={spend.byModel.map((m) => ({
              key: m.model,
              label: modelName(state.models, m.model),
              usd: m.usd,
              note: `${m.requests} request${m.requests === 1 ? '' : 's'}`,
              ...(ownAccountRow(m.model, m.usd) ? { usdText: OWN_ACCOUNT_COST } : {}),
            }))}
          />
          {side.length > 0 ? (
            <p className="hint spend__side">
              Includes the app's own model calls for these agents:{' '}
              {side
                .map((s) => `${SOURCE_LABEL[s.source]}, ${s.requests} request${s.requests === 1 ? '' : 's'} (${formatCents(s.usd)})`)
                .join('; ')}
              .
            </p>
          ) : null}
        </section>
      ) : null}

      {spend.byModel.length > 0 ? (
        <section className="block">
          <h2 className="sect-title block__title">Tokens</h2>
          <Tokens spend={spend} />
          {spend.incompleteRequests > 0 ? (
            <p className="hint spend__side">
              {spend.incompleteRequests} request{spend.incompleteRequests === 1 ? '' : 's'} stopped part-way (an error,
              or stopped by you) and {spend.incompleteRequests === 1 ? 'is' : 'are'} counted anyway: the vendor bills what
              it had already read.
            </p>
          ) : null}
        </section>
      ) : null}

      <Savings rows={spend.savings} />

      {perf ? (
        <>
          {perf.agents.length > 0 ? (
            <section className="block">
              <h2 className="sect-title block__title">How each agent performs</h2>
              <p className="hint">The last eight weeks.</p>
              <AgentsTable perf={perf} nameOf={nameOf} onOpen={(botId) => actions.setDrawer({ kind: 'bot', botId, focus: 'performance' })} />
            </section>
          ) : null}
          <section className="block">
            <h2 className="sect-title block__title">All agents, week by week</h2>
            <PerformanceView perf={perf} who="your agents" botName={nameOf} onOpenRun={(runId) => actions.setView({ kind: 'run', runId })} />
          </section>
        </>
      ) : null}
    </Collapsible>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function Spend(): JSX.Element {
  const state = useAppState();
  const simple = useSimple();
  const spend = state.spend;
  const view = state.view;
  const client = view.kind === 'spend' ? view.client : undefined;
  const botId = view.kind === 'spend' ? view.botId : undefined;

  const month = spend
    ? new Date(spend.monthStart).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : null;
  const nothing = spend ? spend.totalUsd <= 0 && spend.byBot.length === 0 && spend.requests === 0 : false;
  const caveat = spend ? caveatOf(spend) : null;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Work</h1>
        <p className="page__sub">
          {month ? `What your agents did in ${month}, and what it cost.` : 'What your agents did, and what it cost.'}
        </p>
      </header>

      <div className="page__body">
        {!spend ? (
          <p className="empty__note">Adding it up…</p>
        ) : nothing ? (
          <EmptyState
            tight
            glyph={<Coins />}
            title="Nothing spent yet."
            note="Every run is priced as it happens, and lands here with its agent and what it cost. A cap is worth setting before the first run: an agent that reaches its cap pauses instead of spending more."
          />
        ) : (
          <section className="total">
            <span className="total__usd">{formatCents(spend.totalUsd)}</span>
            <span className="total__caveat">this month</span>
            {caveat ? <span className="total__caveat">{caveat.short}</span> : null}
          </section>
        )}

        <section className="block">
          <h2 className="sect-title block__title">Each agent</h2>
          <p className="empty__note budgets__lead">
            An agent that reaches its monthly cap pauses instead of spending more. Open one to change its cap.
          </p>
          <EachAgent spend={spend} />
        </section>

        <RunList initialClient={client} initialBotId={botId} />

        {spend && !nothing && !simple ? <Details spend={spend} /> : null}

        <PlanUsage />

        {/* Who counted decides what this line may claim: on a Lobstack account
            the count is the one lobstack.ai bills from; on another account it is
            arithmetic on published rates, and saying more would be claiming
            someone else's invoice. */}
        {caveat ? <p className="hint hint--strong">{caveat.long}</p> : null}
      </div>
    </div>
  );
}
