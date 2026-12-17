import type { Approval } from '@harness/core';
import { useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { AgentOnRuntime } from '../../components/WhoDoesTheWork.js';
import { SpendLimit } from '../../components/SpendLimit.js';
import { Alert } from '../../components/Icon.js';
import { runtimeOf } from '../hooks.js';
import { Decide } from '../Decide.js';
import { BarHeader } from '../parts.js';
import { go, href } from '../router.js';
import { asksTo, paymentFacts, shortAgo, waitingOrder } from '../words.js';
import { Detail } from './Conversation.js';

/**
 * One approval, on a screen of its own: who is asking, what for, the facts,
 * and the two answers at the foot where a thumb reaches them.
 *
 * A payment leads with its amount and says where the money goes and from
 * which card, read from the card's own detail. Under the facts, the agent's
 * limit this month after this payment (components/SpendLimit.tsx, the
 * desktop's own). It always asks, its yes is Approve with Face ID, and a page
 * total that differs from what the agent said is a warning (amber), never
 * hidden. Not now and Ask <agent> sit side by side under the yes.
 *
 * After an answer the next waiting card opens, or Approvals when there is none.
 */
export function ApprovalScreen({ approvalId }: { approvalId: string }): JSX.Element {
  const state = useAppState();
  const waiting = waitingOrder(state.pendingApprovals);
  const index = waiting.findIndex((a) => a.id === approvalId);
  const approval = index >= 0 ? waiting[index]! : null;

  const next = (): void => {
    const rest = waiting.filter((a) => a.id !== approvalId);
    go(rest[0] ? { name: 'approval', id: rest[0].id } : { name: 'approvals' });
  };

  if (!approval) {
    const done = state.recentDecisions.find((a) => a.id === approvalId);
    return (
      <div className="ph-approval">
        <BarHeader from={{ name: 'approvals' }} close />
        <main className="ph-approval__body">
          <p className="ph-empty">
            {!state.approvalsLoaded ? 'Loading…' : done ? 'This was answered already.' : 'This is no longer waiting.'}{' '}
            {state.approvalsLoaded ? <a href={href({ name: 'approvals' })}>See Approvals</a> : null}
          </p>
        </main>
      </div>
    );
  }

  return (
    <div className="ph-approval">
      <BarHeader from={{ name: 'approvals' }} close>
        <span className="ph-bar__center">
          {index + 1} of {waiting.length} waiting
        </span>
        <span className="ph-bar__spacer" aria-hidden="true" />
      </BarHeader>
      <ApprovalBody approval={approval} />
      <footer className="ph-approval__foot">
        <Decide
          approval={approval}
          layout="stack"
          onDecided={next}
          extra={
            <a className="btn ph-decide__ask" href={href({ name: 'thread', id: approval.threadId })}>
              Ask {botById(state, approval.botId)?.name ?? 'the agent'}
            </a>
          }
        />
      </footer>
    </div>
  );
}

export function ApprovalBody({ approval }: { approval: Approval }): JSX.Element {
  const state = useAppState();
  const bot = botById(state, approval.botId);
  const money = paymentFacts(approval);
  return (
    <main className="ph-approval__body">
      <div className="ph-approval__who">
        <AgentOnRuntime bot={bot} botId={approval.botId} size={48} />
        <span className="ph-approval__names">
          <span className="ph-approval__name">{bot?.name ?? 'An agent'}</span>
          <span className="ph-approval__ask">
            {asksTo(approval)} · on {runtimeOf(state, approval.botId).name} · {shortAgo(approval.createdAt)} ago
          </span>
        </span>
      </div>

      {money ? (
        <>
          <div className="ph-approval__lead">
            <span className="ph-amount">{money.amount}</span>
            <p className="ph-approval__what">{approval.intention}</p>
          </div>
          <dl className="ph-facts">
            <div className="ph-facts__row">
              <dt>To</dt>
              <dd>{money.platform ? `${money.to} (${money.platform})` : money.to}</dd>
            </div>
            <div className="ph-facts__row">
              <dt>Pays with</dt>
              <dd>{money.method}</dd>
            </div>
            {money.pageDiffers ? (
              <div className="ph-facts__row is-warn">
                <dt>Page total</dt>
                <dd>{money.pageDiffers}</dd>
              </div>
            ) : null}
          </dl>
          <SpendLimit approval={approval} canChange={false} />
          <div className="ph-callout ph-callout--warn" role="note">
            <Alert size={16} />
            <p>
              {money.pageDiffers ? `The page shows ${money.pageDiffers}, not ${money.amount}. ` : ''}
              Payments always ask, and Lobstack can’t take one back.
            </p>
          </div>
        </>
      ) : (
        <>
          <p className="ph-approval__what ph-approval__what--big">{approval.intention}</p>
          <Detail approval={approval} />
        </>
      )}
    </main>
  );
}
