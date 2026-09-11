import { useEffect, useRef, useState } from 'react';
import { formatUsd } from '@harness/core';
import type { RuntimeEngine } from '@harness/core';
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

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

/**
 * What each engine is, in one line, at the moment of choosing it.
 *
 * The same three sentences `describeEngine` gives a log, because a user picking
 * between them is asking the same question an operator reading a banner is.
 */
const ENGINE_BLURB: Record<RuntimeEngine, { label: string; blurb: string }> = {
  copilot: {
    label: 'GitHub Copilot',
    blurb: 'Uses your Copilot subscription. Sign in with GitHub. Runs MCP connectors.',
  },
  gateway: {
    label: 'Lobstack Gateway',
    blurb:
      'One API key, every model, and a receipt for each call — what it cost, which model served it, and what routing saved. No MCP connectors.',
  },
  mock: {
    label: 'Mock',
    blurb: 'Deterministic and offline. No credentials, no model, no charges. For trying things out.',
  },
};

/**
 * The engine, the gateway it points at, and the key.
 *
 * Three fields with three different lifetimes, and the section says so rather
 * than implying they are alike: the base URL and the key take effect on the next
 * request, the engine on the next start. A picker that silently did nothing
 * until a restart would be worse than one that says so.
 */
function EngineSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const settings = state.engineSettings;
  const [key, setKey] = useState('');
  const [keyState, setKeyState] = useState<SaveState>('idle');

  const baseUrl = useSaveOnBlur(settings?.gatewayBaseUrl ?? '', (next) =>
    actions.configureEngine({ gatewayBaseUrl: next }),
  );

  const engines = settings?.available ?? [];
  const live = settings?.engine;
  const chosen = settings?.chosenEngine ?? live;
  const pendingRestart = chosen !== undefined && live !== undefined && chosen !== live;

  const saveKey = (): void => {
    if (!key.trim()) return;
    setKeyState('saving');
    void actions.configureEngine({ gatewayApiKey: key }).then((ok) => {
      setKeyState(ok ? 'saved' : 'idle');
      // Cleared either way. The field is an input, not a display: there is no
      // reason for a credential to sit in the DOM after it has been stored.
      setKey('');
      if (ok) setTimeout(() => setKeyState('idle'), 2500);
    });
  };

  return (
    <section className="sect">
      <h2 className="sect__title">Engine</h2>

      <div className="engines" role="radiogroup" aria-label="Agent engine">
        {engines.map((e) => (
          <label key={e} className={`engine${chosen === e ? ' is-on' : ''}`}>
            <input
              type="radio"
              name="engine"
              checked={chosen === e}
              onChange={() => void actions.configureEngine({ engine: e })}
            />
            <span className="engine__body">
              <span className="engine__name">
                {ENGINE_BLURB[e]?.label ?? e}
                {live === e ? <span className="chip">running</span> : null}
              </span>
              <span className="engine__blurb">{ENGINE_BLURB[e]?.blurb ?? ''}</span>
            </span>
          </label>
        ))}
      </div>

      {pendingRestart ? (
        // Not an error: a fact about when the choice lands. Red is reserved for
        // something having gone wrong, and nothing has.
        <p className="hint hint--strong">
          {ENGINE_BLURB[chosen as RuntimeEngine]?.label ?? chosen} is saved but not running yet.
          Close and reopen the app to switch. A live engine is holding this workspace&rsquo;s
          sessions, and handing a thread to a different one mid-conversation would start a new one
          without saying so.
        </p>
      ) : null}

      {chosen === 'gateway' ? (
        <>
          <label className="stack">
            <span className="label">
              Gateway URL
              <Saved state={baseUrl.state} />
            </span>
            <input
              className="field"
              value={baseUrl.draft}
              onChange={(e) => baseUrl.setDraft(e.target.value)}
              onBlur={baseUrl.commit}
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <p className="hint">
            Keep the <code>www</code>. The bare domain redirects, every HTTP client drops the
            Authorization header when a redirect changes host, and the gateway then answers a
            perfectly good key with &ldquo;missing credentials&rdquo;.
          </p>

          <label className="stack">
            <span className="label">
              API key
              <Saved state={keyState} />
            </span>
            <input
              className="field"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                settings?.gatewayKeySet
                  ? settings.gatewayKeySource === 'environment'
                    ? 'Set by LOBSTACK_API_KEY in the environment'
                    : 'A key is stored — type a new one to replace it'
                  : 'lsk_live_…'
              }
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onBlur={saveKey}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <p className="hint hint--strong">
            The key never goes in the workspace database. It is encrypted into the same vault every
            connector secret uses, under a key your operating system&rsquo;s credential store holds
            — so a copied, synced or backed-up data directory carries the ciphertext and not the key.
            It is also never sent back to this screen: the field above is write-only.
          </p>
          {settings?.gatewayKeySource === 'environment' ? (
            <p className="hint">
              <code>LOBSTACK_API_KEY</code> is set in the environment and wins over anything stored
              here, which is what makes a container work without a credential store.
            </p>
          ) : null}
          {settings?.gatewayKeySet ? (
            <div className="gate__actions">
              <button
                type="button"
                className="btn"
                onClick={() => void actions.configureEngine({ gatewayApiKey: '' })}
              >
                Forget the stored key
              </button>
            </div>
          ) : null}
        </>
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

        <EngineSection />

        <section className="sect">
          <h2 className="sect__title">Engine status</h2>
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
            {state.engine === 'gateway'
              ? 'These are the prices the gateway publishes, and they are here to be read rather than to be multiplied: on this engine every figure on the Spend screen comes back on the response as a receipt, so a stale local copy of a rate card cannot make the totals wrong.'
              : 'These are the rates every figure on the Spend screen is computed from: published prices per million tokens, applied as each step finishes. Cached input is charged at about a tenth of fresh input, which is why a stable prompt prefix is worth real money.'}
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
            Credentials are not in that database. Every secret you give a connector — and the
            gateway API key above — is encrypted into a separate vault file, and only a pointer to
            it is written to the workspace, so a database that is copied, synced or backed up
            carries no keys with it. In the installed app the encryption key comes from your
            operating system&rsquo;s credential store and never touches the disk. Under{' '}
            <code>pnpm dev</code> and in the container it falls back to a file beside the vault,
            readable by anything that can read your home directory.
          </p>
        </section>
      </div>
    </div>
  );
}
