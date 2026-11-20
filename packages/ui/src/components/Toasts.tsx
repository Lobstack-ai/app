import { useActions, useAppState } from '../state/app.js';
import type { Toast } from '../state/store.js';
import { usePresenceList } from '../lib/presence.js';
import { Alert, Check, Cross } from './Icon.js';
import './toasts.css';

const toastKey = (t: Toast): string => t.id;

/**
 * Notices from the daemon.
 *
 * Info and warnings clear themselves after six seconds; errors stay, because an
 * error that vanished before it was read may as well not have been sent. A
 * toast leaves the way it came, and one that is taken away (dismissed, timed
 * out) keeps its place until it has faded, so the stack does not jump first.
 */
export function Toasts(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const { items, gone } = usePresenceList(state.toasts, toastKey);
  if (items.length === 0) return null;

  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map(({ item: toast, state: presence }) => (
        <div
          key={toast.id}
          className={`toast toast--${toast.level}`}
          data-state={presence}
          aria-hidden={presence === 'closed' ? true : undefined}
          onAnimationEnd={(e) => {
            if (presence === 'closed' && e.target === e.currentTarget) gone(toast.id);
          }}
        >
          {/* A check, not the mascot (A-24): the mascot is not a status icon. */}
          {toast.mark === 'approved' ? (
            <span className="toast__icon toast__icon--done">
              <Check />
            </span>
          ) : toast.level !== 'info' ? (
            <span className="toast__icon">
              <Alert />
            </span>
          ) : null}
          <span className="toast__text">{toast.message}</span>
          {toast.action ? (
            <button
              type="button"
              className="toast__action"
              onClick={() => {
                toast.action?.run();
                actions.store.dismissToast(toast.id);
              }}
            >
              {toast.action.label}
            </button>
          ) : null}
          <button
            type="button"
            className="toast__close"
            aria-label="Dismiss"
            onClick={() => actions.store.dismissToast(toast.id)}
          >
            <Cross size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
