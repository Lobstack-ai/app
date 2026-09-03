import { useEffect, useState } from 'react';
import type { ConnectorCatalogEntry } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Plus, Refresh } from '../components/Icon.js';
import './views.css';

function AddForm({ entry, onDone }: { entry: ConnectorCatalogEntry; onDone: () => void }): JSX.Element {
  const actions = useActions();
  const [values, setValues] = useState<Record<string, string>>({});
  const missing = entry.fields.filter((f) => f.required && !values[f.key]?.trim());
  const hasSecret = entry.fields.some((f) => f.secret);

  const submit = (): void => {
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const field of entry.fields) {
      const value = values[field.key] ?? '';
      if (!value) continue;
      if (field.secret) secrets[field.key] = value;
      else config[field.key] = value;
    }
    void actions.addConnector(entry.kind, config, secrets, entry.label);
    onDone();
  };

  return (
    <form
      className="cat__form"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing.length === 0) submit();
      }}
    >
      {entry.fields.map((field) => (
        <label key={field.key} className="stack">
          <span className="label">
            {field.label}
            {field.required ? '' : ' (optional)'}
          </span>
          <input
            className={`field${field.secret ? ' field--mono' : ''}`}
            type={field.secret ? 'password' : 'text'}
            placeholder={field.placeholder ?? ''}
            autoComplete={field.secret ? 'new-password' : 'off'}
            value={values[field.key] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
          />
          {field.help ? <span className="hint">{field.help}</span> : null}
        </label>
      ))}
      {hasSecret ? (
        <p className="hint hint--strong">
          Secrets go straight to the OS credential store. Only a pointer to them is written to the
          database, never the value.
        </p>
      ) : null}
      <div className="row-gap">
        <button type="submit" className="btn btn--primary" disabled={missing.length > 0}>
          Add {entry.label}
        </button>
        <button type="button" className="btn btn--quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Connectors(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [catalog, setCatalog] = useState<ConnectorCatalogEntry[]>([]);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void actions.transport
      .request('connector.catalog', {})
      .then((list) => {
        if (live) setCatalog(list);
      })
      .catch(() => {
        /* the store already toasted */
      });
    return () => {
      live = false;
    };
  }, [actions]);

  const installedKinds = new Set(state.connectors.map((c) => c.kind));

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Connectors</h1>
        <p className="page__sub">
          The tools your bots can reach. Each one is an MCP server the daemon runs or calls.
        </p>
      </header>

      <div className="page__body">
        <section className="block">
          <h2 className="sect-title block__title">Installed</h2>
          {state.connectors.length === 0 ? (
            <p className="empty__note">None yet. Add one from the catalogue below.</p>
          ) : (
            <ul className="conn-list">
              {state.connectors.map((connector) => (
                <li key={connector.id} className="conn">
                  <span className={`dot dot--${connector.status}`} aria-hidden="true" />
                  <button
                    type="button"
                    className="conn__name"
                    onClick={() => actions.setDrawer({ kind: 'connector', connectorId: connector.id })}
                  >
                    {connector.label}
                  </button>
                  <span className="conn__kind mono">{connector.kind}</span>
                  <span className={`conn__status${connector.status === 'error' ? ' is-bad' : ''}`}>
                    {connector.statusMessage ?? connector.status}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void actions.testConnector(connector.id)}
                  >
                    <Refresh />
                    Test
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="block">
          <h2 className="sect-title block__title">Catalogue</h2>
          <div className="cat-grid">
            {catalog.map((entry) => (
              <article key={entry.kind} className={`cat${adding === entry.kind ? ' is-open' : ''}`}>
                <header className="cat__head">
                  <h3 className="cat__title">{entry.label}</h3>
                  <span className="chip">{entry.transport}</span>
                  {installedKinds.has(entry.kind) ? (
                    <span className="chip chip--ok">installed</span>
                  ) : null}
                  <span className="cat__spacer" />
                  {adding === entry.kind ? null : (
                    <button
                      type="button"
                      className="btn cat__add"
                      onClick={() => setAdding(entry.kind)}
                    >
                      <Plus />
                      Add
                    </button>
                  )}
                </header>
                <p className="cat__blurb">{entry.blurb}</p>
                <ul className="tool-list cat__tools">
                  {entry.sampleTools.slice(0, 4).map((tool) => (
                    <li key={tool}>{tool}</li>
                  ))}
                </ul>
                {adding === entry.kind ? (
                  <AddForm entry={entry} onDone={() => setAdding(null)} />
                ) : null}
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
