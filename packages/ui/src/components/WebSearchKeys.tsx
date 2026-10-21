import { useEffect, useState } from 'react';
import type { SearchKeyProvider, SearchSettingsView } from '@harness/core';
import { useActions } from '../state/app.js';
import { Spinner } from './Icon.js';

/*
 * Settings › Engine › Web search: where your agents' searches go, in order,
 * and your own keys for the two search APIs that come first.
 *
 * A key is write-only from here. The daemon answers with whether one is
 * saved and its last four characters, never the key (server/src/rpc.ts
 * `search.get`).
 */

const PROVIDERS: Array<{ id: SearchKeyProvider; name: string; placeholder: string; where: string }> = [
  { id: 'brave', name: 'Brave Search', placeholder: 'BSA…', where: 'api-dashboard.search.brave.com' },
  { id: 'tavily', name: 'Tavily', placeholder: 'tvly-…', where: 'app.tavily.com' },
];

/** The order in words, from what is set up. Exported for the test. */
export function searchOrder(view: SearchSettingsView | null): string[] {
  const order: string[] = [];
  if (view?.brave.hasKey) order.push('Brave Search, on your key');
  if (view?.tavily.hasKey) order.push('Tavily, on your key');
  if (view?.lobstack.signedIn) order.push('Lobstack search, on your Lobstack credit');
  order.push('your agent’s own browser (DuckDuckGo, then Bing)');
  return order;
}

export function WebSearchKeys(): JSX.Element {
  const actions = useActions();
  const [view, setView] = useState<SearchSettingsView | null>(null);
  const [drafts, setDrafts] = useState<Record<SearchKeyProvider, string>>({ brave: '', tavily: '' });
  const [busy, setBusy] = useState<SearchKeyProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void actions.transport.request('search.get', {}).then(
      (v) => {
        if (live) setView(v);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions]);

  const save = async (provider: SearchKeyProvider, apiKey: string): Promise<void> => {
    setBusy(provider);
    setError(null);
    try {
      setView(await actions.transport.request('search.set', { provider, apiKey }));
      setDrafts((d) => ({ ...d, [provider]: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="sect" aria-label="Web search">
      <h3 className="sect__title">Web search</h3>
      <p className="hint">
        Your agents try these in order and use the first that answers:{' '}
        {searchOrder(view).map((step, i, all) => (
          <span key={step}>
            {i + 1}. {step}
            {i < all.length - 1 ? '; ' : '.'}
          </span>
        ))}
      </p>
      {PROVIDERS.map((p) => {
        const stored = view?.[p.id];
        return (
          <div key={p.id} className="searchkey">
            <label className="stack">
              <span className="label">
                {p.name} key<span className="label__opt"> optional</span>
              </span>
              <input
                className="field field--mono field--short"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                placeholder={stored?.hasKey ? `Saved ${stored.keyHint}` : p.placeholder}
                value={drafts[p.id]}
                onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
              />
            </label>
            <div className="searchkey__actions">
              <button
                type="button"
                className="btn btn--sm"
                disabled={busy !== null || !drafts[p.id].trim()}
                onClick={() => void save(p.id, drafts[p.id].trim())}
              >
                {busy === p.id ? <Spinner /> : null}
                Save
              </button>
              {stored?.hasKey ? (
                <button type="button" className="btn btn--sm btn--quiet" disabled={busy !== null} onClick={() => void save(p.id, '')}>
                  Forget it
                </button>
              ) : null}
            </div>
            <p className="hint">
              Get one at {p.where}. Searches on it are billed by {p.name} to you, not by Lobstack.
            </p>
          </div>
        );
      })}
      {error ? <p className="err">{error}</p> : null}
      <p className="hint">
        <strong>When a site asks to check you are human.</strong> Your agents never answer these checks. When one appears
        while an agent searches or reads, the agent waits and the app asks you: open the page in the agent’s browser,
        complete the check, then press Continue — or Skip, and the agent uses another source. A run nobody is watching
        does not wait; it leaves a note under Home › Needs you so you can pass the check once for next time. After you
        pass a check, that agent’s browser opens in a window, because the site’s pass belongs to a visible browser.
      </p>
    </section>
  );
}
