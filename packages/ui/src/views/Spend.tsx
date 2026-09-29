import type { CSSProperties } from 'react';
import { describeSaving, formatUsd, usdToCredits } from '@harness/core';
import type { SavingDescription, SpendSummary } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatTokens } from '../lib/format.js';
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
}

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
            <span className="bar__usd">{formatUsd(row.usd)}</span>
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
            <span className="saving__usd">{formatUsd(d.usd)}</span>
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

  if (bots.length === 0) return <p className="empty__note">No bots yet.</p>;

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
                  ? `${formatUsd(p.spendMtdUsd)} of ${formatUsd(bot.budgetUsd)}`
                  : `${formatUsd(p.spendMtdUsd)} — no cap`}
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
          <p className="empty__note">Reading the ledger…</p>
        </div>
      </div>
    );
  }

  const month = new Date(spend.monthStart).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
  const nothing = spend.totalUsd <= 0 && spend.byBot.length === 0;
  const metered = state.engine === 'lobstack';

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
              note="Every run is priced from the published per-token rates as it happens, and totals appear here broken down by bot and by model. Until a bot has actually done something, there is nothing to add up."
            />
            <Savings rows={spend.savings} />

            <section className="block">
              <h2 className="sect-title block__title">Budgets</h2>
              <p className="empty__note budgets__lead">
                A cap is worth setting before the first run rather than after a surprise. A bot that
                reaches its cap pauses instead of spending more.
              </p>
              <Budgets />
            </section>
          </>
        ) : (
          <>
            <section className="total">
              <span className="total__usd">{formatUsd(spend.totalUsd)}</span>
              <span className="total__credits">{usdToCredits(spend.totalUsd)} credits</span>
              <span className="total__caveat">{metered ? 'metered by the Lobstack Gateway' : 'estimated, not a bill'}</span>
            </section>

            <section className="block">
              <h2 className="sect-title block__title">By bot</h2>
              <Bars
                total={spend.totalUsd}
                rows={spend.byBot.map((b) => ({
                  key: b.botId,
                  label: b.botName,
                  usd: b.usd,
                  note: `${b.runs} run${b.runs === 1 ? '' : 's'}`,
                  hue: botHueStyle(b.botId),
                  openLabel: `Open ${b.botName}'s budget`,
                  onOpen: () =>
                    actions.setDrawer({ kind: 'bot', botId: b.botId, focus: 'budget' }),
                }))}
              />
            </section>

            <section className="block">
              <h2 className="sect-title block__title">By model</h2>
              <Bars
                total={spend.totalUsd}
                rows={spend.byModel.map((m) => ({
                  key: m.model,
                  label: m.model,
                  usd: m.usd,
                  note: `${formatTokens(m.tokensIn)} in · ${formatTokens(m.tokensOut)} out`,
                }))}
              />
            </section>

            <section className="block">
              <h2 className="sect-title block__title">Budgets</h2>
              <p className="empty__note budgets__lead">
                A bot that reaches its cap pauses instead of spending more. Open one to change it.
              </p>
              <Budgets />
            </section>
          </>
        )}

        {/* Who is counting decides what this line may claim. On the Gateway the
            count is ours and it is the one the Console bills from; on Copilot or
            a vendor key it is our arithmetic on published rates, and saying
            more than that would be claiming someone else's invoice. */}
        <p className="hint hint--strong">
          {metered
            ? 'Metered by the Lobstack Gateway; the same figures are in your Console.'
            : 'Every figure here is an estimate, computed from published per-token rates at the time of the call. It is not a bill.'}
        </p>
      </div>
    </div>
  );
}
