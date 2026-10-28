import { useEffect, useState } from 'react';
import type { SearchKeyProvider, SearchSettingsView } from '@harness/core';
import { useActions } from '../state/app.js';
import { Group, Pill, Row } from '../views/settings/ui.js';

/*
 * Settings › AI & Usage › Web search: where your agents' searches go, in order,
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
    <Group
      label="Web search"
      note="Agents never answer “are you human” checks: the app asks you to pass one, and a run nobody watches leaves a note under Home."
    >
      <Row name="Search order" hint={searchOrder(view).map((step, i) => `${i + 1}. ${step}`).join(' · ')} />
      {PROVIDERS.map((p) => {
        const stored = view?.[p.id];
        return (
          <Row
            key={p.id}
            name={`${p.name} key`}
            hint={stored?.hasKey ? `Saved ${stored.keyHint} · billed by ${p.name} to you` : `Optional · from ${p.where}`}
            control={
              <>
                <input
                  className="field field--mono sx-field"
                  type="password"
                  aria-label={`${p.name} key`}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={stored?.hasKey ? `Saved ${stored.keyHint}` : p.placeholder}
                  value={drafts[p.id]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
                />
                <Pill
                  busy={busy === p.id}
                  disabled={busy !== null || !drafts[p.id].trim()}
                  onClick={() => void save(p.id, drafts[p.id].trim())}
                >
                  Save
                </Pill>
                {stored?.hasKey ? (
                  <Pill disabled={busy !== null} onClick={() => void save(p.id, '')}>
                    Forget it
                  </Pill>
                ) : null}
              </>
            }
          />
        );
      })}
      {error ? <p className="err sx-card__msg">{error}</p> : null}
    </Group>
  );
}
