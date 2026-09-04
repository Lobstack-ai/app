import { useEffect, useState } from 'react';
import type { Connector, ConnectorCatalogEntry } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botsUsingConnector } from '../state/store.js';
import { Plus, Refresh, Spinner, Trash } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import './views.css';

/* ------------------------------------------------------------------ */
/* Installed                                                           */
/* ------------------------------------------------------------------ */

/**
 * An installed connector, as a row.
 *
 * The status dot never speaks alone: the message beside it is what the daemon
 * last said, and pressing Test replaces it with what the daemon says now.
 */
function InstalledRow({ connector }: { connector: Connector }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const users = botsUsingConnector(state, connector.id);

  if (confirming) {
    return (
      <li className="conn conn--confirming">
        <Confirm
          text={
            <>
              Remove <strong>{connector.label}</strong>?{' '}
              {users.length > 0 ? (
                <>
                  {users.length === 1 ? 'One bot uses it' : `${users.length} bots use it`} (
                  {users.map((b) => b.name).join(', ')}) and will lose these tools on its next run.{' '}
                </>
              ) : null}
              The stored credential is deleted from your credential store too. There is no undo.
            </>
          }
          confirmLabel="Remove connector"
          working={removing}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setRemoving(true);
            void actions.removeConnector(connector.id).then((ok) => {
              setRemoving(false);
              setConfirming(false);
              if (ok) actions.store.toast('info', `${connector.label} removed.`);
            });
          }}
        />
      </li>
    );
  }

  const status = result?.message ?? connector.statusMessage ?? connector.status;
  const bad = result ? !result.ok : connector.status === 'error';

  return (
    <li className="conn">
      <ConnectorTile kind={connector.kind} size={28} />
      <span className={`dot dot--${connector.status}`} aria-hidden="true" />
      <button
        type="button"
        className="conn__name"
        onClick={() => actions.setDrawer({ kind: 'connector', connectorId: connector.id })}
      >
        {connector.label}
      </button>
      <span className="conn__kind">{connector.kind}</span>
      <span className={`conn__status${bad ? ' is-bad' : ''}`} title={status}>
        {status}
      </span>
      <button
        type="button"
        className="btn"
        disabled={testing}
        onClick={() => {
          setTesting(true);
          void actions.testConnector(connector.id).then((r) => {
            setTesting(false);
            setResult(r);
          });
        }}
      >
        {testing ? <Spinner /> : <Refresh />}
        {testing ? 'Testing…' : 'Test'}
      </button>
      <OverflowMenu
        label={`More actions for ${connector.label}`}
        items={[
          {
            label: 'Remove',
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
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */

/**
 * What you would be getting, before you commit to it.
 *
 * The sample tools are the point of this row: "GitHub" tells you nothing, and
 * `search_issues, create_issue, get_file_contents` tells you exactly what a
 * bot would be able to do the moment you add it.
 */
function CatalogueRow({
  entry,
  installed,
}: {
  entry: ConnectorCatalogEntry;
  installed: boolean;
}): JSX.Element {
  const actions = useActions();
  const add = (): void => actions.setDrawer({ kind: 'connector_add', connectorKind: entry.kind });

  return (
    <li className="cat">
      <ConnectorTile kind={entry.kind} size={34} />
      <button type="button" className="cat__hit" onClick={add}>
        <span className="cat__head">
          <span className="cat__title">{entry.label}</span>
          <span className="chip">{entry.transport}</span>
          {installed ? <span className="chip chip--ok">installed</span> : null}
        </span>
        <span className="cat__blurb">{entry.blurb}</span>
        <span className="tool-list cat__tools">
          {entry.sampleTools.slice(0, 5).map((tool) => (
            <span key={tool}>{tool}</span>
          ))}
        </span>
      </button>
      <button type="button" className="btn cat__add" onClick={add}>
        <Plus />
        {installed ? 'Add another' : 'Add'}
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function Connectors(): JSX.Element {
  const state = useAppState();
  const actions = useActions();

  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);

  const installedKinds = new Set(state.connectors.map((c) => c.kind));
  const none = state.connectors.length === 0;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Connectors</h1>
        <p className="page__sub">
          A connector is one place your bots can reach — a folder, a repository, a mailbox. Each is
          an MCP server the daemon runs for them, with credentials you hold.
        </p>
      </header>

      <div className="page__body">
        {none ? (
          <div className="empty empty--tight">
            <p className="empty__lead">Nothing connected yet.</p>
            <p className="empty__note">
              Until you add one, your bots can think and write but cannot touch anything. Pick one
              below — you can see what tools it brings before you commit, and you can remove it
              again at any time.
            </p>
          </div>
        ) : (
          <section className="block">
            <h2 className="sect-title block__title">Installed</h2>
            <ul className="conn-list">
              {state.connectors.map((connector) => (
                <InstalledRow key={connector.id} connector={connector} />
              ))}
            </ul>
          </section>
        )}

        <section className="block">
          <h2 className="sect-title block__title">{none ? 'Available' : 'Add another'}</h2>
          {state.catalog.length === 0 ? (
            <p className="empty__note">Reading the catalogue…</p>
          ) : (
            <ul className="cat-list">
              {state.catalog.map((entry) => (
                <CatalogueRow
                  key={entry.kind}
                  entry={entry}
                  installed={installedKinds.has(entry.kind)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
