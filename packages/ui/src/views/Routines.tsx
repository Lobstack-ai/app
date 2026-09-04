import { useState } from 'react';
import type { Routine } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { cronToEnglish, describeWhen } from '../lib/cron.js';
import { formatRelative } from '../lib/format.js';
import { Pencil, Play, Plus, Spinner, Trash } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { Avatar } from '../components/Rail.js';
import './views.css';

/* ------------------------------------------------------------------ */
/* One row                                                             */
/* ------------------------------------------------------------------ */

/**
 * A routine as a row.
 *
 * Everything a person checks at a glance is on the line -- who runs it, when,
 * whether it is on, when it last went and when it goes next -- and the two
 * things you do to a routine that are not "run it" live behind the overflow,
 * because a row with five buttons is a toolbar.
 */
function Row({ routine }: { routine: Routine }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [running, setRunning] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bot = botById(state, routine.botId);

  const open = (): void => actions.setDrawer({ kind: 'routine', routineId: routine.id });

  const run = (): void => {
    setRunning(true);
    void actions.runRoutine(routine.id).then((ok) => {
      setRunning(false);
      if (ok) {
        actions.store.toast(
          'info',
          `“${routine.name}” started. It runs in a thread of its own; ${
            bot?.name ?? 'the bot'
          } will ask if it needs you.`,
        );
      }
    });
  };

  if (confirming) {
    return (
      <li className="rtn rtn--confirming">
        <Confirm
          text={
            <>
              Delete <strong>{routine.name}</strong>? The schedule stops and the instruction is
              gone. Threads it already ran stay where they are. There is no undo.
            </>
          }
          confirmLabel="Delete routine"
          working={deleting}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setDeleting(true);
            void actions.removeRoutine(routine.id).then((ok) => {
              setDeleting(false);
              setConfirming(false);
              if (ok) actions.store.toast('info', `Deleted “${routine.name}”.`);
            });
          }}
        />
      </li>
    );
  }

  return (
    <li className="rtn">
      <button type="button" className="rtn__name" onClick={open}>
        {routine.name}
      </button>

      <span className="rtn__bot" style={botHueStyle(routine.botId)}>
        <Avatar label={bot?.avatar ?? '??'} size={20} id={routine.botId} />
        {bot?.name ?? 'Unknown'}
      </span>

      <span className="rtn__when">
        <span className="rtn__sched">{cronToEnglish(routine.scheduleCron)}</span>
        <span className="rtn__runs">
          {`Last run ${formatRelative(routine.lastRunAt)}`}
          {routine.enabled && routine.nextRunAt
            ? ` · next ${describeWhen(new Date(routine.nextRunAt))}`
            : routine.enabled
              ? ''
              : ' · paused'}
        </span>
      </span>

      <button
        type="button"
        className={`toggle${routine.enabled ? ' is-on' : ''}${toggling ? ' is-busy' : ''}`}
        role="switch"
        aria-checked={routine.enabled}
        aria-busy={toggling}
        aria-label={`${routine.name} enabled`}
        disabled={toggling}
        onClick={() => {
          setToggling(true);
          void actions
            .updateRoutine(routine.id, { enabled: !routine.enabled })
            .finally(() => setToggling(false));
        }}
      >
        <span className="toggle__knob" />
      </button>

      <button type="button" className="btn rtn__run" disabled={running} onClick={run}>
        {running ? <Spinner /> : <Play />}
        {running ? 'Starting…' : 'Run now'}
      </button>

      <OverflowMenu
        label={`More actions for ${routine.name}`}
        items={[
          { label: 'Edit', glyph: <Pencil />, onSelect: open },
          {
            label: 'Delete',
            glyph: <Trash />,
            danger: true,
            onSelect: () => setConfirming(true),
          },
        ]}
      />
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function Routines(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const routines = [...state.routines].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="page">
      <header className="page__head page__head--action">
        <div>
          <h1 className="page__title">Routines</h1>
          <p className="page__sub">
            One instruction, carried out on a clock. Write one, or save a thread that worked.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => actions.setDrawer({ kind: 'routine_new' })}
        >
          <Plus />
          New routine
        </button>
      </header>

      <div className="page__body">
        {routines.length === 0 ? (
          <div className="empty">
            <p className="empty__lead">No routines yet.</p>
            <p className="empty__note">
              A routine is one instruction a bot carries out on a schedule — a morning sweep of the
              inbox, a Friday summary, a nightly check that something is still true. It runs in a
              thread of its own, under the same approval policy the bot has when you are talking to
              it, so nothing happens behind your back.
            </p>
            <p className="empty__note">There are two ways to make one, and neither is the poor
              relation.</p>
            <ol className="ways">
              <li>
                <strong>Write one here.</strong> Press <em>New routine</em>: name it, pick the bot,
                say what should happen and when. It can reach whatever that bot can reach.
              </li>
              <li>
                <strong>Save a thread that worked.</strong> When a conversation produced the
                outcome you wanted, use <em>Save as routine</em> in its header. The instruction is
                distilled from what actually happened, and the routine is held to the tools that
                run actually used — narrower than the bot itself, which is the point of doing it
                this way.
              </li>
            </ol>
            <div className="row-gap">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => actions.setDrawer({ kind: 'routine_new' })}
              >
                <Plus />
                New routine
              </button>
            </div>
          </div>
        ) : (
          <ul className="rtn-list">
            {routines.map((routine) => (
              <Row key={routine.id} routine={routine} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
