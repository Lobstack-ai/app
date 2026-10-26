import { useEffect, useMemo, useState } from 'react';
import {
  CONNECTOR_BLOCKER_LABELS,
  CONNECTOR_CATEGORIES,
  CONNECTOR_RISK_LABELS,
  CONNECTOR_USE_CASES,
  type Connector,
  type ConnectorCatalogEntry,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botsUsingConnector } from '../state/store.js';
import { Plus, Refresh, Search, Spinner, Trash, Plug } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { matchesQuery, readConnector, toolLabel, whoseAccount } from '../lib/connector.js';
import { SkeletonRows } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import './views.css';
import { scrollMotion } from '../lib/presence.js';

/* ------------------------------------------------------------------ */
/* Connected                                                           */
/* ------------------------------------------------------------------ */

/**
 * A connector you already have, as a row.
 *
 * Three things, in reading order: which service, whether it works, and who can
 * use it. The last one is not decoration -- adding a connector gives it to
 * nobody, and a screen that does not say so leaves people waiting for a bot to
 * use a tool it was never given.
 *
 * The state never speaks in one word alone. "Ready" over "Set up. Not
 * contacted yet." is a different fact from "Ready" over "Connected. 26 tools.",
 * and Check is what turns the first into the second: it starts the server and
 * asks it, rather than re-reading the form.
 */
function InstalledRow({ connector }: { connector: Connector }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const shared = state.access?.shared === true;
  const [checking, setChecking] = useState(false);
  const [tools, setTools] = useState<string[] | null>(null);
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
                  {users.length === 1 ? 'One agent uses it' : `${users.length} agents use it`} (
                  {users.map((b) => b.name).join(', ')}) and will lose these tools on its next run.{' '}
                </>
              ) : null}
              The stored credential is deleted from this computer too. There is no undo.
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

  // The store is the authority on state: a check writes its verdict back
  // through `connector.updated`, so this reads the row rather than a local copy
  // of what the last press happened to return.
  const reading = readConnector(connector);

  return (
    <li className="conn">
      <ConnectorTile kind={connector.kind} size={28} />

      <button
        type="button"
        className="conn__name"
        onClick={() => actions.setDrawer({ kind: 'connector', connectorId: connector.id })}
      >
        {connector.label}
      </button>

      <span className={`state state--${reading.tone} conn__state`}>
        <span className="state__dot" aria-hidden="true" />
        {reading.headline}
      </span>

      <div className="conn__actions">
        {/* A connector that is not working gets the way to fix it, in words,
            right beside the words that say what is wrong. */}
        {reading.tone === 'bad' ? (
          <button
            type="button"
            className="btn"
            onClick={() => actions.setDrawer({ kind: 'connector', connectorId: connector.id })}
          >
            {connector.checkOutcome === 'auth_failed' ? 'Fix sign-in' : 'Open settings'}
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          disabled={checking}
          onClick={() => {
            setChecking(true);
            void actions.testConnector(connector.id, { deep: true }).then((r) => {
              setChecking(false);
              setTools(r?.tools ?? null);
            });
          }}
        >
          {checking ? <Spinner /> : <Refresh />}
          {checking ? 'Testing…' : 'Test'}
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
      </div>

      <p className={`conn__detail${reading.tone === 'bad' ? ' is-bad' : ''}`}>
        {checking ? 'Testing…' : reading.fix ?? reading.detail}
      </p>
      <p className="conn__tested">{reading.tested}</p>

      <p className="conn__bots">
        {users.length === 0 ? (
          <>No agent has it yet.</>
        ) : (
          <>Used by {users.map((b) => b.name).join(', ')}.</>
        )}
      </p>

      {/* On a server several people use, whose account this acts as. */}
      {shared ? <p className="conn__account">{whoseAccount(connector)}</p> : null}

      {tools && tools.length > 0 ? (
        <span className="tool-list conn__tools">
          {tools.slice(0, 8).map((tool) => (
            <span key={tool} title={tool}>
              {toolLabel(tool)}
            </span>
          ))}
          {tools.length > 8 ? <span className="tool-list__more">+{tools.length - 8} more</span> : null}
        </span>
      ) : null}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* The directory                                                       */
/* ------------------------------------------------------------------ */

/**
 * What you would be getting, before you commit to it.
 *
 * The example tools are the point of this row: "GitHub" tells you nothing, and
 * `search_issues, create_issue, get_file_contents` tells you roughly what a bot
 * would be able to do. Roughly is the honest word -- they are the catalogue's
 * examples, and the row says so, because the only list that is not a guess is
 * the one the server itself gives after it starts.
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
  const coming = entry.status === 'requested';

  return (
    <li className="cat">
      <ConnectorTile kind={entry.kind} size={34} />
      <button type="button" className="cat__hit" onClick={add}>
        <span className="cat__head">
          <span className="cat__title">{entry.label}</span>
          {installed ? <span className="chip chip--ok">added</span> : null}
          {/* Who it waits on, not just "coming": three of twenty were actionable the day this was added. */}
          {coming ? (
            <span className="chip">{entry.blocker ? CONNECTOR_BLOCKER_LABELS[entry.blocker] : 'coming'}</span>
          ) : null}
          {/* The two risks the app enforces, said before anyone adds it. */}
          {entry.risk === 'publishes' || entry.risk === 'money' ? (
            <span className="chip" title="Every change asks you first, even on an agent set to never ask, and a scheduled run cannot do it.">
              {CONNECTOR_RISK_LABELS[entry.risk]}
            </span>
          ) : null}
        </span>
        <span className="cat__blurb">{entry.blurb}</span>
        {entry.sampleTools.length > 0 ? (
          <>
            <span className="tool-list tool-list--plain cat__tools">
              {entry.sampleTools.slice(0, 4).map((tool) => (
                <span key={tool} title={tool}>
                  {toolLabel(tool)}
                </span>
              ))}
            </span>
          </>
        ) : null}
      </button>
      {coming ? (
        <button type="button" className="btn btn--quiet cat__add" onClick={add}>
          What’s pending
        </button>
      ) : (
        <button type="button" className="btn cat__add" onClick={add}>
          <Plus />
          {installed ? 'Add another' : 'Add'}
        </button>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function Connectors(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [query, setQuery] = useState('');
  /* One shelf at a time, or all of them: twenty shelves is a long scroll (Brandon, 2026-10-07). */
  const [shelf, setShelf] = useState<string>('all');
  /* Or by the kind of work: "what do I connect to run Sales?" (2026-10-20). */
  const [useCase, setUseCase] = useState<string>('all');

  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);

  const installedKinds = new Set(state.connectors.map((c) => c.kind));
  const none = state.connectors.length === 0;

  /*
   * Two directories, not one list of eleven.
   *
   * Nine of these are a service with a name somebody is looking for. The other
   * two are "any MCP server", which is the answer to a question the first nine
   * cannot answer -- and which, sitting in the same alphabetical run as
   * Postgres and Slack, read as two more obscure services rather than as the
   * way out. They get their own section and their own sentence.
   */
  const { services, custom } = useMemo(
    () => ({
      // Legacy kinds are only for rows added before their replacement.
      services: state.catalog.filter(
        (entry) =>
          !entry.custom &&
          !entry.legacy &&
          matchesQuery(entry, query) &&
          (useCase === 'all' || (entry.useCases ?? []).includes(useCase as ConnectorCatalogEntry['useCases'][number])),
      ),
      // Never filtered. A search that finds nothing is the moment somebody most
      // needs the way out, and a section that disappears exactly then is worse
      // than one that was never there.
      custom: state.catalog.filter((entry) => entry.custom),
    }),
    [state.catalog, query, useCase],
  );

  const nothingFound = query.trim().length > 0 && services.length === 0;

  return (
    <div className="page">
      <header className="page__head">
        {/* Simple mode calls them what a person connects: apps. */}
        <h1 className="page__title">{state.simple ? 'Apps' : 'Connectors'}</h1>
        <p className="page__sub">
          The apps and services your agents can use — GitHub, Slack, a database, a folder. Add one
          here, then give it to the agents that need it.
        </p>
      </header>

      <div className="page__body">
        {none ? (
          <EmptyState
            tight
            glyph={<Plug />}
            title="Nothing connected yet."
            note="A connector lets your agents work in one of your apps — your CRM, your support inbox, your code. Until you add one, they can still search and read the web."
            action={
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => document.getElementById('connectors-browse')?.scrollIntoView({ behavior: scrollMotion() })}
              >
                See what you can connect
              </button>
            }
          />
        ) : (
          <section className="block">
            <h2 className="sect-title block__title">
              Connected
              <span className="block__count">{state.connectors.length}</span>
            </h2>
            <ul className="conn-list">
              {state.connectors.map((connector) => (
                <InstalledRow key={connector.id} connector={connector} />
              ))}
            </ul>
          </section>
        )}

        <section className="block" id="connectors-browse">
          <div className="block__bar">
            <h2 className="sect-title block__title">Browse</h2>
            <div className="findfield">
              <Search />
              <input
                type="search"
                className="findfield__input"
                placeholder="Search connectors and tools…"
                aria-label="Search connectors"
                value={query}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {state.catalog.length === 0 ? (
            <SkeletonRows rows={5} lead="tile" label="Reading the catalogue" />
          ) : nothingFound ? (
            <p className="empty__note">
              Nothing matches “{query.trim()}”. If it isn’t listed, you can still connect it —
              see below.
            </p>
          ) : query.trim() ? (
            <ul className="cat-list">
              {services.map((entry) => (
                <CatalogueRow
                  key={entry.kind}
                  entry={entry}
                  installed={installedKinds.has(entry.kind)}
                />
              ))}
            </ul>
          ) : (
            /* Shelves by category, available first on each, then what is coming. */
            <>
            <div className="shelfbar" role="radiogroup" aria-label="Show what it is for">
              {[{ id: 'all', label: 'Any work' }, ...CONNECTOR_USE_CASES].map((u) => (
                <button
                  key={u.id}
                  type="button"
                  role="radio"
                  aria-checked={useCase === u.id}
                  className={`shelfbar__btn${useCase === u.id ? ' is-on' : ''}`}
                  onClick={() => setUseCase(u.id)}
                >
                  {u.label}
                </button>
              ))}
            </div>
            <div className="shelfbar" role="radiogroup" aria-label="Show a category">
              {[{ id: 'all', label: 'All' }, ...CONNECTOR_CATEGORIES.filter((c) => services.some((e) => (e.category ?? 'other') === c.id))].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={shelf === c.id}
                  className={`shelfbar__btn${shelf === c.id ? ' is-on' : ''}`}
                  onClick={() => setShelf(c.id)}
                >
                  {c.label}
                  <span className="shelfbar__count">
                    {c.id === 'all' ? services.length : services.filter((e) => (e.category ?? 'other') === c.id).length}
                  </span>
                </button>
              ))}
            </div>
            {CONNECTOR_CATEGORIES.filter((category) => shelf === 'all' || shelf === category.id).map((category) => {
              const shelf = services
                .filter((e) => (e.category ?? 'other') === category.id)
                .sort((a, b) => Number(a.status === 'requested') - Number(b.status === 'requested'));
              if (shelf.length === 0) return null;
              return (
                <div key={category.id} className="cat-shelf">
                  <h3 className="label cat-shelf__title">{category.label}</h3>
                  <ul className="cat-list">
                    {shelf.map((entry) => (
                      <CatalogueRow
                        key={entry.kind}
                        entry={entry}
                        installed={installedKinds.has(entry.kind)}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
            </>
          )}
        </section>

        {custom.length > 0 ? (
          <section className="block">
            <h2 className="sect-title block__title">Not in the list? Add a custom tool</h2>
            <p className="empty__note block__lede">
              A custom tool is any server that speaks MCP — the open standard most AI tools use —
              listed here or not.
            </p>
            <ul className="cat-list">
              {custom.map((entry) => (
                <CatalogueRow
                  key={entry.kind}
                  entry={entry}
                  installed={installedKinds.has(entry.kind)}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
