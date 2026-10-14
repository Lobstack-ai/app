import { useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import './views.css';

/**
 * Make a workspace.
 *
 * One field, and a paragraph that earns its place. A workspace is not a folder
 * or a tag: it is a separate database with its own bots, channels, connectors,
 * skills, routines and history, and nothing crosses between them. That is
 * worth saying before someone makes their fourth one expecting a filter.
 *
 * The new workspace arrives seeded, exactly as a first run does -- starter bots
 * and a #general -- because a workspace with nothing in it is the dead end the
 * seed exists to prevent, and being empty is not more honest when it is the
 * second one.
 */
export function NewWorkspace(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const taken = state.workspaces.some((w) => w.name.toLowerCase() === trimmed.toLowerCase());
  const ready = trimmed.length > 0 && !taken && !busy;

  const create = async (): Promise<void> => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const result = await actions.createWorkspace(trimmed);
    setBusy(false);
    if (!result.ok) setError(result.message);
  };

  const leave = (): void => {
    const first = state.bots[0];
    if (first) void actions.openBot(first.id);
    else actions.setView({ kind: 'first_bot' });
  };

  return (
    <div className="page page--calm">
      <header className="page__head first__head">
        <h1 className="page__title first__title">New workspace</h1>
        <p className="first__lead">
          A workspace is a separate world: its own agents, channels, connectors, skills, routines and
          history, in its own database. Nothing in one can see anything in another.
        </p>
      </header>

      <div className="page__body page__body--narrow first__body">
        <section className="block">
          <label className="stack">
            <span className="label">Name</span>
            <input
              className={`field${taken ? ' is-bad' : ''}`}
              value={name}
              autoFocus
              maxLength={60}
              placeholder="Lobstack LLC"
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void create();
              }}
            />
          </label>
          {taken ? (
            <span className="err">There is already a workspace called {trimmed}.</span>
          ) : (
            <p className="hint">You can rename it later; the files on disk do not move.</p>
          )}
        </section>

        <section className="block">
          <h2 className="sect-title block__title">What you get</h2>
          <p className="hint">
            It starts the way this one did — a few starter agents and a <strong>#general</strong> —
            so there is something to talk to immediately. Your connectors and skills do not come
            with it: they belong to the workspace they were added to.
          </p>
          {/*
            * The thing a user will otherwise discover by being surprised.
            *
            * The daemon keeps every workspace open and every scheduler ticking,
            * so routines you write here go on firing after you switch away.
            * That is the behaviour people want and the one they do not expect,
            * which is exactly the combination worth printing.
            */}
          <p className="hint">
            Both workspaces keep running. A routine in one still fires while you are working in the
            other, and the switcher shows a count when something there is waiting on you.
          </p>
        </section>

        {error ? <p className="err">{error}</p> : null}

        <div className="row-gap">
          <button
            type="button"
            className="btn btn--primary btn--tall"
            disabled={!ready}
            onClick={() => void create()}
          >
            {busy ? 'Creating…' : 'Create workspace'}
          </button>
          <button type="button" className="btn btn--tall" disabled={busy} onClick={leave}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
