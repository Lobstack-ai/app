import { useAppState } from '../state/app.js';
import { ApprovalCard } from '../components/ApprovalCard.js';
import './views.css';

export function ApprovalInbox(): JSX.Element {
  const state = useAppState();
  const pending = [...state.pendingApprovals].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Approvals</h1>
        <p className="page__sub">
          {pending.length === 0
            ? 'Nothing is waiting on you.'
            : `${pending.length} decision${pending.length === 1 ? '' : 's'} waiting, newest first.`}
        </p>
      </header>

      <div className="page__body page__body--inbox">
        {pending.length === 0 ? (
          <div className="empty">
            <p className="empty__lead">All clear.</p>
            <p className="empty__note">
              Bots pause here when they want to change something. Approve once, approve the shape of
              the call for the session, or deny with a reason the bot will read.
            </p>
          </div>
        ) : (
          pending.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} showContext />
          ))
        )}
      </div>
    </div>
  );
}
