import { paymentOnCard, spendLimitLine, type Approval } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, presenceFor, type AppState } from '../state/store.js';
import './spendLimit.css';

/*
 * "<Agent>'s limit this month" on a card that spends money (approved design,
 * 2026-12-15): where the month will be after this, as "$412 of $500 after
 * this" and a thin bar. Over 90% it turns amber and says what is left, with
 * a way to change the limit. With no limit set, or a card whose amount is not
 * in dollars, it shows nothing at all (core spendLimit.ts).
 */

/** What already counts against the limit this month: the agent's work and the money it paid. */
export function monthSoFar(state: AppState, botId: string): number {
  const p = presenceFor(state, botId);
  return p.spendMtdUsd + (p.paidMtdUsd ?? 0);
}

export function SpendLimit({
  approval,
  canChange = true,
}: {
  approval: Pick<Approval, 'botId' | 'kind' | 'target' | 'detail'>;
  /** False on the phone, which has no agent drawer to change the limit in. */
  canChange?: boolean;
}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const bot = botById(state, approval.botId);
  const pays = paymentOnCard(approval);
  if (!bot || !pays) return null;
  const line = spendLimitLine({ botName: bot.name, budgetUsd: bot.budgetUsd, monthUsd: monthSoFar(state as AppState, bot.id), amountUsd: pays.amountUsd });
  if (!line) return null;
  return (
    <div className={`spend-limit${line.near ? ' is-near' : ''}`}>
      <div className="spend-limit__row">
        <span className="spend-limit__label">{line.label}</span>
        <span className="spend-limit__amounts num">{line.amounts}</span>
      </div>
      <div
        className="spend-limit__bar"
        role="meter"
        aria-label={line.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(line.share * 100)}
        aria-valuetext={line.amounts}
      >
        <span className="spend-limit__fill" style={{ width: `${Math.round(line.share * 1000) / 10}%` }} />
      </div>
      {line.note ? (
        <p className="spend-limit__note">
          {line.note}
          {canChange ? (
            <>
              {' '}
              <button type="button" className="linkish spend-limit__change" onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'budget' })}>
                Change the limit
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
