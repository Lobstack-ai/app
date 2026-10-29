import { useState } from 'react';
import type { Routine } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { cronToEnglish, describeWhen, localTimeZone } from '../lib/cron.js';
import { formatRelative } from '../lib/format.js';
import { canvasState } from '../lib/canvasState.js';
import { ArrowOut, Pencil, Play, Plus, Spinner, Trash, Clock } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { BotSigil } from '../components/Sigil.js';
import { EmptyState } from '../components/EmptyState.js';
import { TopBarActions } from '../components/TopBar.js';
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
  // The name opens the recipe in the canvas beside whatever is on screen; Edit keeps the drawer.
  const openInCanvas = (): void => {
    actions.setDrawer(null);
    canvasState.openRoutine(routine.id);
  };

  const run = (): void => {
    setRunning(true);
    void actions.runRoutine(routine.id).then((ok) => {
      setRunning(false);
      if (ok) {
        actions.store.toast(
          'info',
          `“${routine.name}” started. It runs in a conversation of its own; ${
            bot?.name ?? 'the agent'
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
          confirmLabel="Delete schedule"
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
      <button type="button" className="rtn__name" onClick={openInCanvas} title="Open in the canvas">
        {routine.name}
      </button>

      <span className="rtn__bot" style={botHueStyle(routine.botId)}>
        <BotSigil id={routine.botId} name={bot?.name} size={20} />
        {bot && !bot.archived ? bot.name : 'Agent deleted'}
      </span>

      <span className="rtn__when">
        <span className="rtn__sched">
          {cronToEnglish(routine.scheduleCron)}
          {/* Only when it is not this window's own zone: then "09:00" needs saying whose. */}
          {routine.scheduleCron && routine.timezone && routine.timezone !== localTimeZone()
            ? ` (${routine.timezone.replace(/_/g, ' ')})`
            : ''}
        </span>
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
          { label: 'Open in Canvas', glyph: <ArrowOut />, onSelect: openInCanvas },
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
      <TopBarActions>
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => actions.setDrawer({ kind: 'routine_new' })}
        >
          <Plus />
          New schedule
        </button>
      </TopBarActions>
      <header className="page__head">
        <h1 className="page__title">Schedules</h1>
        <p className="page__sub">
          One instruction, carried out on a clock. Write one, or save a conversation that worked.
          Schedules also appear on{' '}
          <button type="button" className="btn btn--inline" onClick={() => actions.setView({ kind: 'triggers' })}>
            Events
          </button>
          , with everything else that wakes an agent.
        </p>
      </header>

      <div className="page__body">
        {routines.length === 0 ? (
          <EmptyState
            glyph={<Clock />}
            title="No schedules yet."
            note="An agent doing one job on a schedule — a morning inbox sweep, a Friday report, a nightly check. It asks for approval the same way it does when you’re talking to it."
            extra={
              <ol className="ways">
                <li>
                  <strong>Write one:</strong> press <em>New schedule</em>, pick an agent, say what and when.
                </li>
                <li>
                  <strong>Or save a conversation that worked:</strong> <em>Save as schedule</em> in its
                  header turns what actually happened into the instruction, limited to the tools it used.
                </li>
              </ol>
            }
            action={
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => actions.setDrawer({ kind: 'routine_new' })}
              >
                <Plus />
                New schedule
              </button>
            }
          />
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
