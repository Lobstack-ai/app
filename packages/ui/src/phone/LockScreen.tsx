import { useEffect, useState } from 'react';
import type { Approval, HomeOverview } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { decideFromPhone } from '../mobile/Approve.js';
import { m } from '../mobile/m.js';
import { formatClock } from '../lib/format.js';
import { useOverview } from './hooks.js';
import { go } from './router.js';
import { asksTo, isPayment, waitingOrder } from './words.js';

/**
 * The lock screen's notifications, as the phone will show them.
 *
 * The real ones are drawn by iOS from a push (N3, N4); this is their design,
 * filled from the same approval, so the words are checked here first. What
 * they may say is the rule: "Ledger wants to pay $48.00" and no more -- the
 * payee, the card and the reason stay off the lock screen. Review opens the
 * approval. Decline answers from here; a yes never does, because a yes to a
 * payment needs Face ID.
 */
export function LockScreen(): JSX.Element {
  const state = useAppState();
  const data = useOverview();
  const now = useNow();
  return <LockView approval={waitingOrder(state.pendingApprovals)[0] ?? null} recent={data?.recent ?? []} now={now} />;
}

const Top = ({ when }: { when: string }): JSX.Element => (
  <div className={m('top')}>
    <img src="/icon.png" alt="" />
    <span>Lobstack</span>
    <small>{when}</small>
  </div>
);

export function LockView({ approval, recent, now }: { approval: Approval | null; recent: HomeOverview['recent']; now: Date }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const bot = approval ? botById(state, approval.botId) : undefined;
  const done = recent.find((r) => r.run.status === 'done') ?? null;
  return (
    <div className={`${m('view lock on')} mob-lock`} id="m-v-lock">
      <div className={m('shade')} />
      <div className={m('clock')}>
        <div className={m('d')}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <div className={m('t num')}>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: false })}</div>
      </div>
      <div className={m('notifs')} role="list" aria-label="Notifications">
        {approval ? (
          <div className={m('nt open')} role="listitem">
            <Top when="now" />
            <b>
              {bot?.name ?? 'An agent'} {asksTo(approval)}
            </b>
            <p>{isPayment(approval) ? 'Open to review. Details stay off the lock screen.' : 'Open to review.'}</p>
            <div className={m('acts')}>
              <button type="button" className={m('btn')} onClick={() => go({ name: 'approval', id: approval.id })}>
                Review
              </button>
              <button
                type="button"
                className={m('btn')}
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void decideFromPhone(actions, approval.id, 'deny').finally(() => setBusy(false));
                }}
              >
                Decline
              </button>
            </div>
          </div>
        ) : null}
        {done ? (
          <button type="button" className={m('nt')} style={{ opacity: 0.92 }} onClick={() => go({ name: 'today' })}>
            <Top when={formatClock(done.run.endedAt)} />
            <p>
              {botById(state, done.run.botId)?.name ?? 'An agent'} finished “{done.threadTitle}”.
            </p>
          </button>
        ) : null}
      </div>
      <div className={m('lockbar')} />
    </div>
  );
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}
