import { useState } from 'react';
import { MISSED_COUNT_CAP, type RoutineMiss } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatDay, formatClock } from '../lib/format.js';
import { Cross, Spinner } from './Icon.js';
import './updatebanner.css';

/**
 * "N routines were missed while the app was closed."
 *
 * Routines only fire while the app runs. The scheduler used to paper over a
 * closed laptop by firing an overdue routine once, unattended, on launch --
 * which both hid how much was missed and ran a burst of work nobody was there
 * to approve. Now the daemon records what was missed and this says so.
 *
 * Non-blocking, like the update notice, and never acts on its own: "Run now"
 * starts one ordinary run with the person watching, so it asks for approval
 * like anything else they start; "Dismiss" just closes the record.
 */
export function MissedRoutines(): JSX.Element | null {
  const state = useAppState();
  const misses = state.missedRoutines;
  if (misses.length === 0) return null;

  return (
    <div className="upd upd--left" role="status" aria-live="polite">
      <div className="upd__body">
        <span className="upd__title">
          {misses.length === 1
            ? '1 schedule was missed while the app was closed'
            : `${misses.length} schedules were missed while the app was closed`}
        </span>
        <ul className="missed">
          {misses.map((m) => (
            <MissRow key={m.id} miss={m} name={state.routines.find((r) => r.id === m.routineId)?.name} />
          ))}
        </ul>
        <span className="upd__notes">
          Nothing was run for them. Run now starts one run, which asks for approval as usual.
        </span>
      </div>
    </div>
  );
}

export function describeMiss(miss: RoutineMiss): string {
  const times =
    miss.occurrences >= MISSED_COUNT_CAP
      ? `${MISSED_COUNT_CAP.toLocaleString()} or more times`
      : miss.occurrences === 1
        ? 'once'
        : `${miss.occurrences} times`;
  const at = (iso: string): string => `${formatDay(iso)} ${formatClock(iso)}`;
  return miss.occurrences === 1
    ? `Missed ${times}, ${at(miss.firstAt)}`
    : `Missed ${times}, ${at(miss.firstAt)} – ${at(miss.lastAt)}`;
}

function MissRow({ miss, name }: { miss: RoutineMiss; name: string | undefined }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  return (
    <li className="missed__row">
      <span className="missed__what">
        <span className="missed__name">{name ?? 'A schedule'}</span>
        <span className="upd__notes">{describeMiss(miss)}</span>
      </span>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void actions.catchUpRoutine(miss.id).finally(() => setBusy(false));
        }}
      >
        {busy ? <Spinner /> : null}
        Run now
      </button>
      <button
        type="button"
        className="upd__dismiss"
        title="Dismiss"
        aria-label={`Dismiss the missed ${name ?? 'schedule'}`}
        onClick={() => void actions.dismissMissedRoutine(miss.id)}
      >
        <Cross />
      </button>
    </li>
  );
}
