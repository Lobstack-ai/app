import type { CSSProperties } from 'react';
import { formatUsd, usdToCredits, UNPRICED_LABEL } from '@harness/core';
import type { ModelSpend, SpendSummary } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatTokens } from '../lib/format.js';
import './views.css';

/* ------------------------------------------------------------------ */
/* Bars                                                                */
/* ------------------------------------------------------------------ */

interface BarRow {
  key: string;
  label: string;
  usd: number;
  /**
   * What to print instead of the figure.
   *
   * Exists for one case: a row where every call was unpriced sums to zero, and
   * `$0.00` beside it says those calls were free rather than unknown. That is
   * the same substitution the nullable cost exists to prevent, and a chart is
   * no more entitled to make it than a step line is.
   */
  usdLabel?: string;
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
            <span className="bar__usd">{row.usdLabel ?? formatUsd(row.usd)}</span>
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
/* Provenance                                                          */
/* ------------------------------------------------------------------ */

function modelRow(m: ModelSpend): BarRow {
  const tokens = `${formatTokens(m.tokensIn)} in · ${formatTokens(m.tokensOut)} out`;
  return {
    key: m.model,
    label: m.model,
    usd: m.usd,
    // An unpriced call is named on the row rather than averaged into the bar,
    // where it would look like a cheap model instead of an unknown charge.
    note: m.unpriced > 0 ? `${tokens} · ${m.unpriced} ${UNPRICED_LABEL}` : tokens,
    ...(m.unpriced > 0 && m.usd <= 0 ? { usdLabel: UNPRICED_LABEL } : {}),
  };
}

/** True when at least one call was served by something other than what it asked for. */
function routingHappened(spend: SpendSummary): boolean {
  const served = new Set(spend.byModel.map((m) => m.model));
  return spend.byRequestedModel.some((m) => !served.has(m.model) || m.model === 'auto');
}

/** The three words under the headline figure. Which three depends on the source. */
function totalCaveat(spend: SpendSummary): string {
  if (spend.totalUsd <= 0) return 'nothing spent yet';
  if (spend.meteredUsd <= 0) return 'estimated, not a bill';
  if (spend.meteredUsd >= spend.totalUsd - 0.000005) return 'from the gateway’s receipts';
  return 'part receipts, part estimate';
}

/**
 * Where these numbers came from, in the number of sentences it actually takes.
 *
 * Three claims can be true at once -- some of this is a receipt, some of it is
 * our arithmetic, and some calls have no price at all -- so each is stated only
 * when it applies rather than collapsed into one sentence that is wrong about
 * two thirds of the screen.
 */
function Provenance({ spend }: { spend: SpendSummary }): JSX.Element {
  const estimated = Math.max(0, spend.totalUsd - spend.meteredUsd);
  return (
    <>
      {spend.meteredUsd > 0 ? (
        <p className="hint hint--strong">
          {formatUsd(spend.meteredUsd)} of this came back from the gateway as a receipt: the price
          the seller charged for each call, not a figure computed here.
        </p>
      ) : null}
      {estimated > 0.000005 ? (
        <p className="hint hint--strong">
          {spend.meteredUsd > 0 ? `The remaining ${formatUsd(estimated)} is` : 'Every figure here is'}{' '}
          an estimate, computed from published per-token rates at the time of the call. It is not a
          bill.
        </p>
      ) : null}
      {spend.unpricedCalls > 0 ? (
        <p className="hint hint--strong">
          {spend.unpricedCalls} model call{spend.unpricedCalls === 1 ? '' : 's'} could not be priced
          at all, so {spend.unpricedCalls === 1 ? 'it is' : 'they are'} counted above and added to
          nothing. The totals on this screen are lower than the bill by whatever those cost.
        </p>
      ) : null}
      {spend.savingsUsd > 0 ? (
        <p className="hint hint--strong">
          {spend.hasCeilingBaseline
            ? `${formatUsd(spend.savingsUsd)} of the reported saving is measured against the priciest model each plan allows, because those calls delegated the choice. It is a real comparison, and it is not one anybody asked to be measured against.`
            : `${formatUsd(spend.savingsUsd)} saved against the models that were actually asked for — like for like.`}
        </p>
      ) : null}
    </>
  );
}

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

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Spend</h1>
        <p className="page__sub">{month}, month to date.</p>
      </header>

      <div className="page__body">
        {nothing ? (
          <>
            <div className="empty empty--tight">
              <p className="empty__lead">Nothing spent yet.</p>
              <p className="empty__note">
                Every run is priced from the published per-token rates as it happens, and totals
                appear here broken down by bot and by model. Until a bot has actually done
                something, there is nothing to add up.
              </p>
            </div>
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
              <span className="total__caveat">{totalCaveat(spend)}</span>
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

            {/*
              Two charts, because routing makes them two questions.
              "Served" is where the money went. "Asked for" is what the policy
              requested. One chart keyed on one of them cannot answer the other,
              and this screen used to show only the second -- so it said `auto`
              while the charge landed somewhere else entirely.
            */}
            <section className="block">
              <h2 className="sect-title block__title">By model served</h2>
              <Bars total={spend.totalUsd} rows={spend.byModel.map(modelRow)} />
              <p className="empty__note budgets__lead">
                Where the money actually went. When an engine routes, this is not the same list as
                the one below.
              </p>
            </section>

            {routingHappened(spend) ? (
              <section className="block">
                <h2 className="sect-title block__title">By model asked for</h2>
                <Bars total={spend.totalUsd} rows={spend.byRequestedModel.map(modelRow)} />
                <p className="empty__note budgets__lead">
                  What each bot&rsquo;s policy requested. <code>auto</code> is the router being
                  trusted to choose; the gap between these two lists is the routing.
                </p>
              </section>
            ) : null}

            <section className="block">
              <h2 className="sect-title block__title">Budgets</h2>
              <p className="empty__note budgets__lead">
                A bot that reaches its cap pauses instead of spending more. Open one to change it.
              </p>
              <Budgets />
            </section>
          </>
        )}

        {/*
          The small print, per source rather than as a blanket claim.
          "Every figure here is an estimate" was true when every engine was
          Copilot and we multiplied tokens by our own rate card. It is not true
          of a call a metered gateway priced and sent back a receipt for --
          calling that an estimate understates it exactly as badly as calling an
          estimate a bill overstates it.
        */}
        <Provenance spend={spend} />
      </div>
    </div>
  );
}
