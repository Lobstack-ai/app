import { useEffect, useState } from 'react';
import type { Trigger, TriggerCatalogInfo, TriggerEvent } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatRelative } from '../lib/format.js';
import { Check, Plus, Spinner, Trash, Bolt } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { BotSigil } from '../components/Sigil.js';
import { Collapsible } from '../components/Collapsible.js';
import { Select } from '../components/Select.js';
import { SkeletonRows } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import { TopBarActions } from '../components/TopBar.js';
import './views.css';

/**
 * Triggers: something outside the workspace waking a bot. M3.
 *
 * Built on the Routines idiom, because a trigger is the same shape of thing --
 * a stored instruction with its own tool allowlist, fired by something that is
 * not a person. Two pieces of copy on this screen are doing more work than the
 * controls, and they are the reason it reads as working rather than broken:
 *
 * THE ALLOWLIST SENTENCE. A trigger made here has an empty allowlist, and an
 * event run is unattended -- so `applyApprovalPolicy` auto-denies every
 * non-read-only call and denies `shell` outright. That is the correct default
 * and it means the first three triggers anybody makes can read and report and
 * nothing else. Without saying so, the honest behaviour looks like a bug.
 *
 * THE UNREACHABLE-URL SENTENCE. On a loopback daemon there IS no URL that
 * GitHub could post to, and `trigger.create` returns null rather than inventing
 * one. Printing `http://127.0.0.1:8787/events/...` next to "paste this into
 * GitHub" would be a control that cannot work, offered as though it could.
 */

/* ------------------------------------------------------------------ */
/* The secret, shown once                                              */
/* ------------------------------------------------------------------ */

/**
 * A secret and its URL, on screen for exactly as long as this component is.
 *
 * Held in the component that received it and never put into the store: the
 * secret is in one RPC result and nowhere else -- `Trigger` has no field for it,
 * so no later read can carry it -- and keeping it in state would mean a
 * re-render, a view switch or a devtools snapshot outliving the moment.
 */
function Issued({
  secret,
  url,
  onDone,
}: {
  secret: string;
  url: string | null;
  onDone: () => void;
}): JSX.Element {
  const actions = useActions();
  const [copied, setCopied] = useState<'url' | 'secret' | null>(null);

  const copy = (what: 'url' | 'secret', value: string): void => {
    void navigator.clipboard
      .writeText(value)
      .then(() => setCopied(what))
      .catch(() => actions.store.toast('warn', 'Could not reach the clipboard.'));
  };

  return (
    <div className="issued">
      <p className="hint hint--strong">
        This is the only time you will see this secret. Put it in the webhook now.
      </p>

      {url ? (
        <label className="stack">
          <span className="label">Payload URL</span>
          <div className="row-gap">
            <input className="field" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn" onClick={() => copy('url', url)}>
              {copied === 'url' ? <Check /> : null}
              Copy
            </button>
          </div>
        </label>
      ) : (
        <p className="hint err">
          This daemon only listens on this machine, so GitHub cannot deliver to it. Start it with{' '}
          <code>--host</code> and <code>--public-url</code>, or put it behind a tunnel, and the
          address will appear here.
        </p>
      )}

      <label className="stack">
        <span className="label">Secret</span>
        <div className="row-gap">
          <input
            className="field"
            readOnly
            value={secret}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className="btn" onClick={() => copy('secret', secret)}>
            {copied === 'secret' ? <Check /> : null}
            Copy
          </button>
        </div>
      </label>

      <p className="hint">
        In GitHub: Settings → Webhooks → Add webhook. Content type must be{' '}
        <code>application/json</code>.
      </p>

      <div className="gate__actions">
        <button type="button" className="btn btn--primary" onClick={onDone}>
          I have saved it
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Deliveries                                                          */
/* ------------------------------------------------------------------ */

/**
 * What has actually arrived.
 *
 * The attributability half of a webhook, and the reason `trigger_event` exists
 * at all: without this, an event either produced a thread or produced nothing,
 * and "nothing" has a dozen causes a person cannot distinguish. `unmatched` --
 * by far the most common -- is not a fault, and reads very differently from
 * `signature`.
 */
function Deliveries({ triggerId }: { triggerId: string }): JSX.Element {
  const actions = useActions();
  const [rows, setRows] = useState<TriggerEvent[] | null>(null);

  useEffect(() => {
    void actions.triggerEvents(triggerId).then((r) => setRows(r ?? []));
  }, [actions, triggerId]);

  if (rows === null) return <SkeletonRows rows={2} lead="none" label="Loading deliveries" />;
  if (rows.length === 0) {
    return <p className="hint">Nothing has arrived yet.</p>;
  }

  return (
    <ul className="deliveries">
      {rows.map((row) => (
        <li key={row.id} className="deliveries__row">
          <span className={`deliveries__what${row.outcome === 'ran' ? ' is-ran' : ''}`}>
            {OUTCOME[row.outcome] ?? row.outcome}
          </span>
          <span className="deliveries__meta">
            {row.eventName} · {formatRelative(row.receivedAt)}
          </span>
          {row.injectionJson ? (
            <span className="deliveries__flag" title="A value in this event read like an instruction">
              flagged
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Why nothing happened, in words.
 *
 * `unmatched` is the one worth spelling out: a repository sends every event type
 * to every hook it has, so most deliveries are legitimately not this trigger's
 * business, and a person who reads it as a failure will go looking for a fault
 * that is not there.
 */
const OUTCOME: Record<string, string> = {
  ran: 'Started a run',
  unmatched: 'Not this trigger’s event',
  duplicate: 'A repeat of one already handled',
  signature: 'Signature did not verify',
  malformed: 'Body was not readable',
  rate: 'Too many, too fast',
  daily: 'Over the daily limit',
  paused: 'The bot could not run',
  disabled: 'This trigger is off',
};

/* ------------------------------------------------------------------ */
/* One row                                                             */
/* ------------------------------------------------------------------ */

function Row({ trigger }: { trigger: Trigger }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [rotated, setRotated] = useState<string | null>(null);
  const bot = botById(state, trigger.botId);
  const entry = state.triggerCatalog.find((e) => e.kind === trigger.kind);

  if (confirming) {
    return (
      <li className="rtn rtn--confirming">
        <Confirm
          text={
            <>
              Remove <strong>{trigger.name}</strong>? Its secret goes with it, so the webhook in
              GitHub will start failing until you delete it there too.
            </>
          }
          confirmLabel="Remove trigger"
          working={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setBusy(true);
            void actions.removeTrigger(trigger.id).then((ok) => {
              setBusy(false);
              setConfirming(false);
              if (ok) actions.store.toast('info', `${trigger.name} removed.`);
            });
          }}
        />
      </li>
    );
  }

  return (
    <li className="rtn">
      <div className="rtn__head">
        <span className="rtn__who" style={botHueStyle(trigger.botId)}>
          <BotSigil id={trigger.botId} name={bot?.name} size={22} />
          {bot?.name ?? 'a bot'}
        </span>
        <span className="rtn__name">{trigger.name}</span>
        <span className="rtn__when">{entry?.title ?? trigger.kind}</span>

        <button
          type="button"
          className="btn btn--inline"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void actions
              .updateTrigger(trigger.id, { enabled: !trigger.enabled })
              .finally(() => setBusy(false));
          }}
        >
          {trigger.enabled ? 'On' : 'Off'}
        </button>

        <OverflowMenu
          items={[
            {
              label: 'New secret',
              onSelect: () => {
                setBusy(true);
                void actions
                  .rotateTriggerSecret(trigger.id)
                  .then((secret) => {
                    if (secret) setRotated(secret);
                  })
                  .finally(() => setBusy(false));
              },
            },
            {
              label: 'Remove',
              glyph: <Trash />,
              danger: true,
              onSelect: () => setConfirming(true),
            },
          ]}
        />
      </div>

      <p className="rtn__meta">
        {trigger.repoFilter ? `${trigger.repoFilter} · ` : ''}
        {trigger.actorLogin ? `for ${trigger.actorLogin} · ` : ''}
        {trigger.lastRunAt
          ? `last ran ${formatRelative(trigger.lastRunAt)}`
          : trigger.lastEventAt
            ? `last event ${formatRelative(trigger.lastEventAt)}`
            : 'nothing has arrived yet'}
      </p>

      {/*
        The refusal, said out loud.
        A cap that engages silently looks exactly like a broken product, and there
        is no thread to put this in -- the whole point is that no run started.
      */}
      {trigger.lastRefusal && trigger.lastRefusalAt ? (
        <p className="rtn__meta is-bad">
          {OUTCOME[trigger.lastRefusal] ?? trigger.lastRefusal} ·{' '}
          {formatRelative(trigger.lastRefusalAt)}
        </p>
      ) : null}

      {/*
        WHAT IT CAN AND CANNOT DO, which decides whether this screen reads as
        working. An event run is unattended, so an empty allowlist means read and
        report only -- and a trigger made from scratch always has an empty one.
      */}
      <p className="rtn__meta">
        {trigger.toolAllowlist.length === 0
          ? 'Runs with nobody watching, so it can read and report but cannot run commands, write, or post a file. To give it those, save a trigger from a thread where it already did them with you there.'
          : `Allowed ${trigger.toolAllowlist.length} tool(s) it earned in the thread it was saved from.`}
      </p>

      {rotated ? (
        <Issued secret={rotated} url={null} onDone={() => setRotated(null)} />
      ) : null}

      <Collapsible label="Deliveries" summary="what has arrived, and what came of it">
        <Deliveries triggerId={trigger.id} />
      </Collapsible>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Making one                                                          */
/* ------------------------------------------------------------------ */

function New({ onDone }: { onDone: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  const [kind, setKind] = useState<string>('');
  const [botId, setBotId] = useState<string>(bots[0]?.id ?? '');
  const [name, setName] = useState('');
  const [repoFilter, setRepoFilter] = useState('');
  const [actorLogin, setActorLogin] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ secret: string; url: string | null } | null>(null);

  const entry: TriggerCatalogInfo | undefined = state.triggerCatalog.find((e) => e.kind === kind);

  if (issued) {
    return (
      <div className="block">
        <Issued secret={issued.secret} url={issued.url} onDone={onDone} />
      </div>
    );
  }

  /* Which connectors the job is weak without, resolved against THIS workspace --
     the same warning `FirstBot` gives about a template, and a warning rather than
     a form, because a trigger with no connector still runs and still reports. */
  const missing = (entry?.connectorKinds ?? []).filter(
    (k) => !state.connectors.some((c) => c.kind === k),
  );

  return (
    <div className="block">
      <h2 className="sect-title block__title">New trigger</h2>

      <label className="stack">
        <span className="label">What should wake it</span>
        <Select<string>
          value={kind}
          onChange={setKind}
          placeholder="Choose…"
          options={state.triggerCatalog.map((e) => ({ value: e.kind, label: e.title }))}
        />
      </label>
      {entry ? <p className="hint">{entry.blurb}</p> : null}

      {entry ? (
        <>
          <label className="stack">
            <span className="label">Which bot</span>
            <Select<string>
              value={botId}
              onChange={setBotId}
              options={bots.map((b) => ({
                value: b.id,
                label: b.name,
                glyph: <BotSigil id={b.id} name={b.name} size={16} />,
                ...(b.role ? { note: b.role } : {}),
              }))}
            />
          </label>

          <label className="stack">
            <span className="label">Name</span>
            <input
              className="field"
              value={name}
              placeholder={entry.title}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </label>

          <label className="stack">
            <span className="label">
              Repository{entry.requires.repoFilter ? '' : ' (optional)'}
            </span>
            <input
              className="field"
              value={repoFilter}
              placeholder="owner/name"
              spellCheck={false}
              onChange={(e) => setRepoFilter(e.currentTarget.value)}
            />
          </label>

          {entry.requires.actorLogin ? (
            <>
              <label className="stack">
                <span className="label">GitHub username this is about</span>
                <input
                  className="field"
                  value={actorLogin}
                  placeholder="your-login"
                  spellCheck={false}
                  onChange={(e) => setActorLogin(e.currentTarget.value)}
                />
              </label>
              {/*
                Not optional, and the reason is worth a sentence rather than an
                asterisk: a bot has no identity on GitHub, so without a login this
                cannot tell your issues from everybody else's and would fire on all
                of them.
              */}
              <p className="hint">
                A bot has no GitHub account of its own, so it cannot work out whose issues these
                are. Without this it would wake for everybody’s.
              </p>
            </>
          ) : null}

          {missing.length > 0 ? (
            <p className="hint">
              This works better with {missing.join(' and ')} connected — it will still run and
              report, but it cannot read the thing the event points at.
            </p>
          ) : null}

          <div className="gate__actions">
            <button type="button" className="btn" onClick={onDone}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || !botId || !name.trim()}
              onClick={() => {
                setBusy(true);
                void actions
                  .createTrigger({
                    botId,
                    name: name.trim(),
                    kind: entry.kind,
                    repoFilter: repoFilter.trim() || null,
                    actorLogin: actorLogin.trim() || null,
                  })
                  .then((made) => {
                    if (made) setIssued({ secret: made.secret, url: made.url });
                  })
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? <Spinner /> : null}
              Create
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The screen                                                          */
/* ------------------------------------------------------------------ */

export function Triggers(): JSX.Element {
  const state = useAppState();
  const [adding, setAdding] = useState(false);
  const triggers = state.triggers;

  return (
    <div className="page">
      {triggers.length > 0 && !adding ? (
        <TopBarActions>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setAdding(true)}>
            <Plus />
            New trigger
          </button>
        </TopBarActions>
      ) : null}
      <header className="page__head">
        <h1 className="page__title">Triggers</h1>
      </header>

      <div className="page__body">
        {adding ? <New onDone={() => setAdding(false)} /> : null}

        {triggers.length === 0 && !adding ? (
          <EmptyState
            glyph={<Bolt />}
            title="No triggers yet."
            note="A routine fires on a clock. A trigger fires when something happens somewhere else — a build goes red, an issue lands on your plate, a review is asked of you. The bot runs in a thread of its own and reports there."
            extra={
              <p className="empty__note">
                Two things are true of every trigger, and both are on purpose.{' '}
                <strong>It runs with nobody watching</strong>, so it can read and report and nothing
                else until you give it more — which you do by saving a trigger from a thread where
                the work already happened with you there. And{' '}
                <strong>it is handed an address, not a story</strong>: an issue’s own text never
                reaches the bot through the event. The bot goes and reads it, the way it reads
                anything else, so what a stranger wrote arrives marked as what it is.
              </p>
            }
            action={
              <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
                <Plus />
                New trigger
              </button>
            }
          />
        ) : null}

        {triggers.length > 0 ? (
          <ul className="rtn-list">
            {triggers.map((trigger) => (
              <Row key={trigger.id} trigger={trigger} />
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
