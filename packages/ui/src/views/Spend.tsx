import type { CSSProperties } from 'react';
import { describeSaving, isOutsideAgentModel, OWN_ACCOUNT_COST } from '@harness/core';
import type { SavingDescription, SpendSummary } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatCents, formatTokens, modelName } from '../lib/format.js';
import { Coins } from '../components/Icon.js';
import { EmptyState } from '../components/EmptyState.js';
import './views.css';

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

const SOURCE_LABEL = { turn: 'agents working', router: 'routing messages', taste: 'learning taste', review: 'looking back at work', replay: 'testing skill changes' } as const;

/**
 * What the figures are, decided by how each request was priced, not by which
 * engine is selected now: a month can mix engines, and one estimated request
 * makes the total an estimate.
 */
function caveatOf(spend: SpendSummary): { short: string; long: string } {
  const { metered, estimated, unpriced } = spend.basis;
  const all = metered + estimated + unpriced;
  if (all > 0 && metered === all) {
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
/* Budgets                                                             */
/* ------------------------------------------------------------------ */

/**
 * The actionable half of this screen.
 *
 * Spend that has already happened is history; a cap is the only thing on this
 * page that changes what happens next. A bot over its cap is paused -- it has
 * stopped, and it says so here rather than being quietly absent from your
 * threads.
 */
function Budgets(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);

  if (bots.length === 0) return <p className="empty__note">No agents yet.</p>;

  return (
    <ul className="budgets">
      {bots.map((bot) => {
        const p = presenceFor(state, bot.id);
        const capped = bot.budgetUsd > 0;
        const pct = capped ? Math.min(100, (p.spendMtdUsd / bot.budgetUsd) * 100) : 0;
        const near = capped && pct >= 80;
        return (
          <li key={bot.id} className="budget" style={botHueStyle(bot.id)}>
            <button
              type="button"
              className="budget__hit"
              onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'budget' })}
              aria-label={`Set ${bot.name}'s monthly cap`}
            >
              <span className="budget__name">{bot.name}</span>
              {p.budgetPaused ? <span className="chip chip--bad">paused</span> : null}
              <span className="budget__figures">
                {capped
                  ? `${formatCents(p.spendMtdUsd)} of ${formatCents(bot.budgetUsd)}`
                  : `${formatCents(p.spendMtdUsd)} — no cap`}
              </span>
              {capped ? (
                <span className="budget__track">
                  <span
                    className={`budget__fill${
                      p.budgetPaused ? ' is-over' : near ? ' is-near' : ''
                    }`}
                    style={{ width: `${Math.max(1.5, pct)}%` }}
                  />
                </span>
              ) : (
                <span className="budget__track budget__track--none" />
              )}
              <span className="budget__pct">{capped ? `${Math.round(pct)}%` : 'Set a cap'}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function Spend(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const spend = state.spend;

  if (!spend) {
    return (
      <div className="page">
        <header className="page__head">
          <h1 className="page__title">Spend</h1>
        </header>
        <div className="page__body">
          <p className="empty__note">Adding it up…</p>
        </div>
      </div>
    );
  }

  const month = new Date(spend.monthStart).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
  const nothing = spend.totalUsd <= 0 && spend.byBot.length === 0 && spend.requests === 0;
  const caveat = caveatOf(spend);
  const side = spend.bySource.filter((s) => s.source !== 'turn' && s.requests > 0);

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Spend</h1>
        <p className="page__sub">{month}, month to date.</p>
      </header>

      <div className="page__body">
        {nothing ? (
          <>
            <EmptyState
              tight
              glyph={<Coins />}
              title="Nothing spent yet."
              note="Every run is priced from the published per-token rates as it happens, and totals appear here broken down by agent and by model. Until an agent has actually done something, there is nothing to add up."
            />
            <Savings rows={spend.savings} />

            <section className="block">
              <h2 className="sect-title block__title">Budgets</h2>
              <p className="empty__note budgets__lead">
                A cap is worth setting before the first run rather than after a surprise. An agent that
                reaches its cap pauses instead of spending more.
              </p>
              <Budgets />
            </section>
          </>
        ) : (
          <>
            <section className="total">
              <span className="total__usd">{formatCents(spend.totalUsd)}</span>
              <span className="total__caveat">
                {spend.requests} request{spend.requests === 1 ? '' : 's'}
              </span>
              <span className="total__caveat">{caveat.short}</span>
            </section>

            <section className="block">
              <h2 className="sect-title block__title">By agent</h2>
              <Bars
                total={spend.totalUsd}
                rows={spend.byBot.map((b) => ({
                  key: b.botId,
                  label: b.botName,
                  usd: b.usd,
                  note: `${b.runs} run${b.runs === 1 ? '' : 's'} · ${b.requests} request${b.requests === 1 ? '' : 's'}`,
                  hue: botHueStyle(b.botId),
                  openLabel: `Open ${b.botName}'s budget`,
                  onOpen: () =>
                    actions.setDrawer({ kind: 'bot', botId: b.botId, focus: 'budget' }),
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
            </section>

            <section className="block">
              <h2 className="sect-title block__title">Tokens</h2>
              <Tokens spend={spend} />
              {spend.incompleteRequests > 0 ? (
                <p className="hint spend__side">
                  {spend.incompleteRequests} request{spend.incompleteRequests === 1 ? '' : 's'} stopped part-way (an
                  error, or stopped by you) and {spend.incompleteRequests === 1 ? 'is' : 'are'} counted anyway: the
                  vendor bills what it had already read.
                </p>
              ) : null}
            </section>

            <section className="block">
              <h2 className="sect-title block__title">Budgets</h2>
              <p className="empty__note budgets__lead">
                An agent that reaches its cap pauses instead of spending more. Open one to change it.
              </p>
              <Budgets />
            </section>
          </>
        )}

        {/* Who counted decides what this line may claim. On the Gateway the
            count is ours and it is the one the Console bills from; on Copilot or
            a vendor key it is our arithmetic on published rates, and saying
            more than that would be claiming someone else's invoice. */}
        <p className="hint hint--strong">{caveat.long}</p>
      </div>
    </div>
  );
}
