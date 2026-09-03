import { useActions, useAppState } from '../state/app.js';
import { Alert, Cross } from './Icon.js';
import './toasts.css';

/**
 * Notices from the daemon.
 *
 * Info and warnings clear themselves after six seconds; errors stay, because an
 * error that vanished before it was read may as well not have been sent.
 */
export function Toasts(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (state.toasts.length === 0) return null;

  return (
    <div className="toasts" role="status" aria-live="polite">
      {state.toasts.map((toast) => (
        <div key={toast.id} className={`toast toast--${toast.level}`}>
          {toast.level !== 'info' ? (
            <span className="toast__icon">
              <Alert />
            </span>
          ) : null}
          <span className="toast__text">{toast.message}</span>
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
