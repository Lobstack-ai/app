import { useEffect, useRef, useState } from 'react';
import { formatUsd } from '@harness/core';
import { applyTheme, readTheme, useActions, useAppState, type ThemeChoice } from '../state/app.js';
import { Check, Refresh, Spinner } from '../components/Icon.js';
import { hasUpdateChannel, runUpdate, type UpdateState } from '../lib/platform.js';
import './views.css';

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/* ------------------------------------------------------------------ */
/* Save on blur                                                        */
/* ------------------------------------------------------------------ */

type SaveState = 'idle' | 'saving' | 'saved';

/**
 * The quiet acknowledgement beside a field's own label.
 *
 * Settings has no Save button: a field saves when you leave it, which is what
 * people already expect, and the alternative -- a form-wide submit -- means
 * every visit ends with wondering whether you pressed it. So the field has to
 * say for itself that it landed.
 */
function Saved({ state }: { state: SaveState }): JSX.Element | null {
  if (state === 'idle') return null;
  if (state === 'saving') {
    return (
      <span className="saved saved--working">
        <Spinner size={12} />
        Saving
      </span>
    );
  }
  return (
    <span className="saved" role="status">
      <Check size={12} />
      Saved
    </span>
  );
}

/**
 * One field that saves itself.
 *
 * `value` is the committed value from the workspace; the draft is local until
 * blur. Saving only fires when something actually changed, so tabbing through
 * a settings page does not write four times.
 */
function useSaveOnBlur(
  value: string,
  save: (next: string) => Promise<boolean>,
): {
  draft: string;
  setDraft: (v: string) => void;
  state: SaveState;
  commit: () => void;
} {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<SaveState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setDraft(value), [value]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const commit = (): void => {
    if (draft === value) return;
    setState('saving');
    void save(draft).then((ok) => {
      setState(ok ? 'saved' : 'idle');
      if (!ok) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 2500);
    });
  };

  return { draft, setDraft, state, commit };
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

/**
 * Updates, when this build has a channel.
 *
 * Absent entirely in a development build and in a browser tab, because there
 * is nothing there to check: the endpoint and the signing key are written at
 * release time. A button that always fails is worse than no button.
 *
 * Nothing happens without a press. An app that installs a new version of
 * itself while somebody is halfway through approving a write is not being
 * helpful.
 */
function UpdateSection(): JSX.Element | null {
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });

  useEffect(() => {
    void hasUpdateChannel().then(setAvailable);
  }, []);

  if (!available) return null;

  const busy = state.kind === 'checking' || state.kind === 'installing';

  return (
    <section className="sect">
      <h2 className="sect__title">Updates</h2>
      <div className="gate__actions">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void runUpdate(setState)}
        >
          {busy ? <Spinner /> : <Refresh />}
          {state.kind === 'checking'
            ? 'Checking…'
            : state.kind === 'installing'
              ? 'Installing…'
              : 'Check for updates'}
        </button>
      </div>
      {state.kind === 'current' ? (
        <p className="hint hint--strong">You are on the latest version.</p>
      ) : null}
      {state.kind === 'available' ? (
        <p className="hint hint--strong">Version {state.version} is available.</p>
      ) : null}
      {state.kind === 'restart' ? (
        <p className="hint hint--strong">
          Installed. Close and reopen the app to finish.
        </p>
      ) : null}
      {state.kind === 'failed' ? (
        <p className="hint err">Could not check for updates: {state.message}</p>
      ) : null}
    </section>
  );
}

export function Settings(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  const [theme, setTheme] = useState<ThemeChoice>(readTheme());

  const name = useSaveOnBlur(workspace?.name ?? '', (next) =>
    actions.updateWorkspace({ name: next }),
  );
  const knowledge = useSaveOnBlur(workspace?.knowledgeMd ?? '', (next) =>
    actions.updateWorkspace({ knowledgeMd: next }),
  );

  const storage = state.storage;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Settings</h1>
        <p className="page__sub">
          Everything here is workspace-wide. A bot&rsquo;s own instructions, models and budget live
          on the bot.
        </p>
      </header>

      <div className="page__body page__body--narrow">
        <section className="sect">
          <h2 className="sect__title">Workspace</h2>

          <label className="stack">
            <span className="label">
              Name
              <Saved state={name.state} />
            </span>
            <input
              className="field field--short"
              value={name.draft}
              onChange={(e) => name.setDraft(e.target.value)}
              onBlur={name.commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
          </label>

          <label className="stack">
            <span className="label">
              Shared knowledge
              <Saved state={knowledge.state} />
            </span>
            <textarea
              className="field field--measure field--knowledge"
              rows={14}
              spellCheck
              value={knowledge.draft}
              onChange={(e) => knowledge.setDraft(e.target.value)}
              onBlur={knowledge.commit}
            />
          </label>
          <p className="hint hint--strong">
            Markdown, prepended to every request every bot makes. That is the whole point of it —
            and the whole cost of it: these tokens are paid for on every turn of every thread, so
            keep it to facts that would otherwise be repeated in each bot&rsquo;s instructions, and
            delete anything that stopped being true.
          </p>
          <p className="hint">Saves when you click away.</p>
        </section>

        <section className="sect">
          <h2 className="sect__title">Appearance</h2>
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
          <p className="hint">
            System follows your operating system. The choice is kept in this browser, not in the
            workspace.
          </p>
        </section>

        <section className="sect">
          <h2 className="sect__title">Engine</h2>
          <table className="args">
            <tbody>
              <tr>
                <th scope="row">engine</th>
                <td className="args__plain">{state.engine || 'unknown'}</td>
              </tr>
              <tr>
                <th scope="row">signed in</th>
                <td className="args__plain">
                  {state.auth?.authenticated ? 'yes' : 'no'}
                  {state.auth?.method ? ` · ${state.auth.method}` : ''}
                </td>
              </tr>
              {state.auth?.detail ? (
                <tr>
                  <th scope="row">detail</th>
                  <td className="args__plain">{state.auth.detail}</td>
                </tr>
              ) : null}
              <tr>
                <th scope="row">daemon</th>
                <td className="args__plain">{actions.transport.status()}</td>
              </tr>
            </tbody>
          </table>

          <h3 className="sect__sub">Models</h3>
          <div className="table-scroll">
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
                {state.models.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="table__empty">
                      The engine has not reported a model catalogue.
                    </td>
                  </tr>
                ) : (
                  state.models.map((model) => (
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
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="hint hint--strong">
            These are the rates every figure on the Spend screen is computed from: published prices
            per million tokens, applied as each step finishes. Cached input is charged at about a
            tenth of fresh input, which is why a stable prompt prefix is worth real money.
          </p>
        </section>

        <UpdateSection />

        <section className="sect">
          <h2 className="sect__title">Data</h2>
          {/* Paths are paths: mono, and the real ones. */}
          <table className="args">
            <tbody>
              <tr>
                <th scope="row">database</th>
                <td>{storage?.dbFile ?? 'unknown'}</td>
              </tr>
              <tr>
                <th scope="row">data directory</th>
                <td>{storage?.dataDir ?? 'unknown'}</td>
              </tr>
              <tr>
                <th scope="row">log file</th>
                <td>{storage?.logFile ?? 'not writing to disk'}</td>
              </tr>
              <tr>
                <th scope="row">reachable</th>
                <td className="args__plain">
                  {storage?.remote ? 'over the network' : 'this machine only'}
                </td>
              </tr>
            </tbody>
          </table>
          {storage?.remote ? (
            <p className="hint err">
              This daemon accepts connections from the network, not only from this machine. Anyone
              who can reach that address and holds the token can read every thread and act as every
              bot. Keep it behind a network you trust.
            </p>
          ) : (
            <p className="hint hint--strong">
              The daemon listens on this machine only. Nothing outside it can reach the workspace.
            </p>
          )}
          <p className="hint hint--strong">
            If something goes wrong, the log file above is the thing to send. It records what
            happened — runs, failures, refused connections — and not what was said: no message
            bodies, no instructions, no tool arguments.
          </p>
          <p className="hint hint--strong">
            Credentials are not in that database. Every secret you give a connector is encrypted
            into a separate vault file, and only a pointer to it is written to the workspace — so a
            database that is copied, synced or backed up carries no keys with it. The encryption
            key sits beside that vault in a file only your account can read, which means anything
            able to read your home directory can read both. Moving these into your
            operating system&rsquo;s own credential store is real remaining work.
          </p>
        </section>
      </div>
    </div>
  );
}
