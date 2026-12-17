import { useEffect, useState } from 'react';
import type { Approval, HomeOverview } from '@harness/core';
import { useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { LobstackMark } from '../../components/LobstackMark.js';
import { NotNowButton } from '../Decide.js';
import { useOverview } from '../hooks.js';
import { href } from '../router.js';
import { formatClock } from '../../lib/format.js';
import { asksTo, isPayment, waitingOrder } from '../words.js';

/**
 * The lock-screen notification, as the phone will show it.
 *
 * The real one is drawn by iOS from a push, opened by the notification
 * extension (N3, N4); this is its design, filled from the same approval, so
 * the words are checked here first. What it may say is the rule: "Ledger
 * wants to pay $48.00" and no more -- the payee, the card and the reason stay
 * off the lock screen. Review opens the approval. Not now answers from here; a
 * yes never does, because a yes to a payment needs Face ID.
 */
export function LockScreen(): JSX.Element {
  const state = useAppState();
  const data = useOverview();
  const now = useNow();
  const first = waitingOrder(state.pendingApprovals)[0] ?? null;
  return <LockView approval={first} recent={data?.recent ?? []} now={now} />;
}

export function LockView({ approval, recent, now }: { approval: Approval | null; recent: HomeOverview['recent']; now: Date }): JSX.Element {
  const state = useAppState();
  const bot = approval ? botById(state, approval.botId) : undefined;
  const done = recent.find((r) => r.run.status === 'done') ?? null;
  const doneBot = done ? botById(state, done.run.botId) : undefined;
  return (
    <div className="ph-lock">
      <p className="ph-lock__date">{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      <p className="ph-lock__time">{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: false })}</p>

      <div className="ph-lock__stack" role="list" aria-label="Notifications">
        {approval ? (
          <div className="ph-note" role="listitem">
            <div className="ph-note__top">
              <BotSigil id={approval.botId} name={bot?.name} size={38} />
              <span className="ph-note__text">
                <span className="ph-note__app">
                  <span>{bot?.name ?? 'Lobstack'}</span>
                  <span className="ph-note__when">now</span>
                </span>
                <span className="ph-note__title">
                  {bot?.name ?? 'An agent'} {asksTo(approval)}
                </span>
                <span className="ph-note__sub">
                  {isPayment(approval) ? 'Open to review. Details stay off the lock screen.' : 'Open to review.'}
                </span>
              </span>
            </div>
            <div className="ph-note__actions">
              <a className="ph-note__btn" href={href({ name: 'approval', id: approval.id })}>
                Review
              </a>
              <NotNowButton approval={approval} className="ph-note__btn" />
            </div>
          </div>
        ) : null}
        {done ? (
          <div className="ph-note ph-note--quiet" role="listitem">
            <div className="ph-note__top">
              <span className="ph-note__mark" aria-hidden="true">
                <LobstackMark size={22} />
              </span>
              <span className="ph-note__text">
                <span className="ph-note__app">
                  <span>Lobstack</span>
                  <span className="ph-note__when">{formatClock(done.run.endedAt)}</span>
                </span>
                <span className="ph-note__body">
                  {doneBot?.name ?? 'An agent'} finished “{done.threadTitle}”.
                </span>
              </span>
            </div>
          </div>
        ) : null}
        {!approval && !done ? <p className="ph-lock__none">No notifications</p> : null}
      </div>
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
