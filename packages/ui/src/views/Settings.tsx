import { useEffect, useState } from 'react';
import { formatUsd } from '@harness/core';
import { applyTheme, readTheme, useActions, useAppState, type ThemeChoice } from '../state/app.js';
import './views.css';

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function Settings(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  const [name, setName] = useState(workspace?.name ?? '');
  const [knowledge, setKnowledge] = useState(workspace?.knowledgeMd ?? '');
  const [theme, setTheme] = useState<ThemeChoice>(readTheme());

  useEffect(() => {
    setName(workspace?.name ?? '');
    setKnowledge(workspace?.knowledgeMd ?? '');
  }, [workspace]);

  const dirty = workspace ? name !== workspace.name || knowledge !== workspace.knowledgeMd : false;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Settings</h1>
        <p className="page__sub">Workspace, engine and models.</p>
      </header>

      <div className="page__body page__body--narrow">
        <section className="block">
          <h2 className="sect-title block__title">Workspace</h2>
          <label className="stack">
            <span className="label">Name</span>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="stack">
            <span className="label">Shared knowledge</span>
            <textarea
              className="field field--mono"
              rows={12}
              value={knowledge}
              onChange={(e) => setKnowledge(e.target.value)}
            />
          </label>
          <p className="hint">
            Markdown every bot reads before it acts. Keep it to facts that would otherwise be
            repeated in each bot&rsquo;s instructions.
          </p>
          <div className="row-gap">
            <button
              type="button"
              className="btn btn--primary"
              disabled={!dirty}
              onClick={() => void actions.updateWorkspace({ name, knowledgeMd: knowledge })}
            >
              Save
            </button>
            <button
              type="button"
              className="btn"
              disabled={!dirty}
              onClick={() => {
                setName(workspace?.name ?? '');
                setKnowledge(workspace?.knowledgeMd ?? '');
              }}
            >
              Revert
            </button>
          </div>
        </section>

        <section className="block">
          <h2 className="sect-title block__title">Appearance</h2>
          <div className="segmented" role="radiogroup" aria-label="Colour scheme">
            {THEMES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={theme === t.value}
                className={`segmented__btn${theme === t.value ? ' is-on' : ''}`}
                onClick={() => {
                  setTheme(t.value);
                  applyTheme(t.value);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </section>

        <section className="block">
          <h2 className="sect-title block__title">Engine</h2>
          <table className="args">
            <tbody>
              <tr>
                <th scope="row" className="mono">
                  engine
                </th>
                <td className="mono">{state.engine || 'unknown'}</td>
              </tr>
              <tr>
                <th scope="row" className="mono">
                  auth
                </th>
                <td className="mono">
                  {state.auth?.authenticated ? 'signed in' : 'not signed in'} · {state.auth?.method}
                </td>
              </tr>
              <tr>
                <th scope="row" className="mono">
                  detail
                </th>
                <td className="mono">{state.auth?.detail ?? ''}</td>
              </tr>
              <tr>
                <th scope="row" className="mono">
                  daemon
                </th>
                <td className="mono">{actions.transport.status()}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="block">
          <h2 className="sect-title block__title">Models</h2>
          <table className="table table--dense">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Tier</th>
                <th scope="col" className="table__right">
                  In / Mtok
                </th>
                <th scope="col" className="table__right">
                  Out / Mtok
                </th>
                <th scope="col" className="table__right">
                  Cached in
                </th>
              </tr>
            </thead>
            <tbody>
              {state.models.map((model) => (
                <tr key={model.id}>
                  <td>
                    <span className="cell-model">{model.name}</span>
                    <span className="cell-id mono">{model.id}</span>
                  </td>
                  <td>
                    <span className="chip">{model.tier}</span>
                  </td>
                  <td className="table__right num">{formatUsd(model.inputUsdPerMTok)}</td>
                  <td className="table__right num">{formatUsd(model.outputUsdPerMTok)}</td>
                  <td className="table__right num">{formatUsd(model.cachedInputUsdPerMTok)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            Published rates, per million tokens. Cached input is charged at about a tenth of fresh
            input, which is why a stable prompt prefix is worth real money.
          </p>
        </section>
      </div>
    </div>
  );
}
