import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { cronToEnglish } from '../lib/cron.js';
import { formatRelative } from '../lib/format.js';
import { Play } from '../components/Icon.js';
import { Avatar } from '../components/Rail.js';
import './views.css';

export function Routines(): JSX.Element {
  const state = useAppState();
  const actions = useActions();

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Routines</h1>
        <p className="page__sub">
          Work that already went well once, distilled and put on a clock. Save one from any thread.
        </p>
      </header>

      <div className="page__body">
        {state.routines.length === 0 ? (
          <div className="empty">
            <p className="empty__lead">No routines yet.</p>
            <p className="empty__note">
              When a thread produces the outcome you wanted, use <em>Save as routine</em> in its
              header. The instruction is distilled from what actually happened, and the routine is
              limited to the tools that run used.
            </p>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Routine</th>
                <th scope="col">Bot</th>
                <th scope="col">Schedule</th>
                <th scope="col">Last run</th>
                <th scope="col">On</th>
                <th scope="col" className="table__right">
                  Run
                </th>
              </tr>
            </thead>
            <tbody>
              {state.routines.map((routine) => {
                const bot = botById(state, routine.botId);
                return (
                  <tr key={routine.id}>
                    <td>
                      <button
                        type="button"
                        className="table__link"
                        onClick={() => actions.setDrawer({ kind: 'routine', routineId: routine.id })}
                      >
                        {routine.name}
                      </button>
                    </td>
                    <td>
                      <span className="cell-bot">
                        <Avatar label={bot?.avatar ?? '??'} size={18} />
                        {bot?.name ?? 'Unknown'}
                      </span>
                    </td>
                    <td>{cronToEnglish(routine.scheduleCron)}</td>
                    <td className="num">{formatRelative(routine.lastRunAt)}</td>
                    <td>
                      <button
                        type="button"
                        className={`toggle${routine.enabled ? ' is-on' : ''}`}
                        role="switch"
                        aria-checked={routine.enabled}
                        aria-label={`${routine.name} enabled`}
                        onClick={() =>
                          void actions.updateRoutine(routine.id, { enabled: !routine.enabled })
                        }
                      >
                        <span className="toggle__knob" />
                      </button>
                    </td>
                    <td className="table__right">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void actions.runRoutine(routine.id)}
                      >
                        <Play />
                        Run now
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
