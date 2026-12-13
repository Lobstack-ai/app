import { useEffect, useMemo, useState } from 'react';
import {
  CHECK_EVERY,
  defaultTemplate,
  describeFilter,
  describeSource,
  fieldNames,
  fillTemplate,
  FILTER_OP_WORDS,
  normaliseFilter,
  normaliseTriggerConfig,
  sampleEvent,
  SOURCE_BLURBS,
  SOURCE_TITLES,
  TRIGGER_CAPS,
  type Id,
  type Routine,
  type Trigger,
  type TriggerCondition,
  type TriggerEvent,
  type TriggerFilter,
  type TriggerSource,
} from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { cronToEnglish, describeWhen, localTimeZone } from '../lib/cron.js';
import { formatRelative, roleLine } from '../lib/format.js';
import { canvasState } from '../lib/canvasState.js';
import { ArrowOut, Bolt, Check, Pencil, Play, Plus, Spinner, Trash } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { BotSigil } from '../components/Sigil.js';
import { Collapsible } from '../components/Collapsible.js';
import { Select } from '../components/Select.js';
import { SkeletonRows } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import { TopBarActions } from '../components/TopBar.js';
import { displayChannelName } from '../lib/channel.js';
import './views.css';
import './triggers.css';

/**
 * Automations: something happens or a clock strikes, an agent gets to work.
 *
 * One page for every way an agent is woken by something other than a person
 * typing: the event sources (webhook, GitHub, a folder, a table, the app
 * itself, a connector, a web page) and the schedules, in one list.
 *
 * Two sentences on this page do more work than any control, and they are why
 * it reads as working rather than broken:
 *
 *   - A trigger runs with nobody watching: no commands, no clicks on websites,
 *     no payments. Said on the page and on the approval card.
 *   - What arrives is marked untrusted before the bot reads it. The preview
 *     shows exactly which parts of the prompt came from the event.
 */

type Source = TriggerSource;

const OUTCOME: Record<string, string> = {
  ran: 'Started the agent',
  unmatched: 'Not the kind this one listens for',
  duplicate: 'A repeat of one already handled',
  signature: 'Could not confirm who sent it',
  malformed: 'Could not read what arrived',
  rate: 'Too many, too fast',
  daily: 'Over the daily limit',
  paused: 'The agent could not run',
  disabled: 'This event is off',
  filtered: 'Did not pass the filter',
  error: 'Could not check',
  baseline: 'First look',
};

const ORDER: Source[] = ['webhook', 'github', 'folder', 'table', 'app', 'connector', 'web'];

/* ------------------------------------------------------------------ */
/* An address, shown once                                              */
/* ------------------------------------------------------------------ */

function copy(value: string, done: () => void, fail: () => void): void {
  void navigator.clipboard.writeText(value).then(done).catch(fail);
}

/**
 * A lobstack.ai address (or a GitHub secret), on screen for as long as this
 * component is. Never put into the store: the token is in the URL, and a
 * re-render, a view switch or a devtools snapshot must not outlive the moment.
 */
function Issued({
  url,
  secret,
  source,
  onDone,
}: {
  url: string | null;
  secret?: string | null;
  source: Source;
  onDone: () => void;
}): JSX.Element {
  const actions = useActions();
  const [copied, setCopied] = useState<'url' | 'secret' | null>(null);
  const fail = (): void => actions.store.toast('warn', 'Could not reach the clipboard.');

  return (
    <div className="issued" role="region" aria-label="Shown once">
      <p className="hint hint--strong">
        {secret ? 'This is the only time you will see this address and secret.' : 'This is the only time you will see this address.'}{' '}
        Copy it now. You can make a new one later, which switches this one off.
      </p>
      {url ? (
        <label className="stack">
          <span className="label">Webhook address</span>
          <div className="row-gap">
            <input className="field" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn" onClick={() => copy(url, () => setCopied('url'), fail)}>
              {copied === 'url' ? <Check /> : null}
              {copied === 'url' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </label>
      ) : (
        <p className="hint err">
          This daemon only listens on this computer, so GitHub cannot deliver to it directly. Make the event with
          “Receive through lobstack.ai” on, or start the daemon with <code>--host</code> and <code>--public-url</code>.
        </p>
      )}
      {secret ? (
        <label className="stack">
          <span className="label">Secret</span>
          <div className="row-gap">
            <input className="field" readOnly value={secret} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn" onClick={() => copy(secret, () => setCopied('secret'), fail)}>
              {copied === 'secret' ? <Check /> : null}
              {copied === 'secret' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </label>
      ) : null}
      <p className="hint">
        {source === 'github'
          ? 'In GitHub: Settings → Webhooks → Add webhook. Content type application/json.'
          : 'Paste it wherever the sender asks for a webhook URL. In the Lobstack Console, Webhooks → Send to my Lobstack app fills it in for you.'}
      </p>
      <div className="gate__actions">
        <button type="button" className="btn btn--primary" onClick={onDone}>
          I have copied it
        </button>
      </div>
    </div>
  );
}

/** Addresses for triggers a bot set up -- never shown to the bot, shown here once. */
function IssuedByBots(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (state.issuedUrls.length === 0) return null;
  return (
    <div className="trg-issued">
      {state.issuedUrls.map((i) => (
        <div key={i.triggerId} className="block">
          <h2 className="sect-title">An agent set up “{i.name}”</h2>
          <p className="hint">It starts off unless you chose to turn it on. The agent was not told this address.</p>
          <Issued url={i.url} source="webhook" onDone={() => actions.dismissIssued(i.triggerId)} />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Event log                                                           */
/* ------------------------------------------------------------------ */

function EventLog({ triggerId, refresh }: { triggerId: Id; refresh: number }): JSX.Element {
  const actions = useActions();
  const [rows, setRows] = useState<TriggerEvent[] | null>(null);

  useEffect(() => {
    let live = true;
    void actions.triggerEvents(triggerId).then((r) => {
      if (live) setRows(r ?? []);
    });
    return () => {
      live = false;
    };
  }, [actions, triggerId, refresh]);

  if (rows === null) return <SkeletonRows rows={2} lead="none" label="Loading the event log" />;
  if (rows.length === 0) return <p className="hint">Nothing has happened yet. Press Test to try it with a sample event.</p>;

  return (
    <ol className="trg-log">
      {rows.slice(0, 50).map((row) => (
        <li key={row.id} className={`trg-log__row${row.outcome === 'ran' ? ' is-ran' : ''}`}>
          <span className="trg-log__what">{OUTCOME[row.outcome] ?? row.outcome}</span>
          <span className="trg-log__summary">{row.summary ?? row.eventName}</span>
          <span className="trg-log__meta">
            {row.test ? <span className="chip">test</span> : null}
            {row.injectionJson ? (
              <span className="chip chip--wait" title="Something in this event read like an instruction to the agent">
                flagged
              </span>
            ) : null}
            <time dateTime={row.receivedAt}>{formatRelative(row.receivedAt)}</time>
          </span>
          {row.threadId ? (
            <button type="button" className="btn btn--inline trg-log__open" onClick={() => void actions.openThread(row.threadId!)}>
              Open the run
              <ArrowOut size={11} />
            </button>
          ) : (
            <span />
          )}
          {row.detail ? <span className="trg-log__detail">{row.detail}</span> : null}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/* One trigger                                                         */
/* ------------------------------------------------------------------ */

function names(state: ReturnType<typeof useAppState>, t: Pick<Trigger, 'config'>, tables: Array<{ id: Id; name: string }>) {
  const c = t.config;
  return {
    ...(typeof c.tableId === 'string' ? { table: tables.find((x) => x.id === c.tableId)?.name ?? 'a table' } : {}),
    ...(typeof c.connectorId === 'string'
      ? { connector: state.connectors.find((x) => x.id === c.connectorId)?.label ?? 'a connector' }
      : {}),
    ...(typeof c.watchBotId === 'string' && c.watchBotId ? { watchBot: botById(state, c.watchBotId)?.name ?? 'an agent' } : {}),
  };
}

function TriggerRow({
  trigger,
  tables,
  onEdit,
}: {
  trigger: Trigger;
  tables: Array<{ id: Id; name: string }>;
  onEdit: (t: Trigger) => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [issued, setIssued] = useState<{ url: string | null; secret?: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const bot = botById(state, trigger.botId);
  const entry = state.triggerCatalog.find((e) => e.kind === trigger.kind);
  const botGone = !bot || bot.archived;

  const when =
    trigger.source === 'github'
      ? `${entry?.title ?? 'A GitHub event'}${trigger.repoFilter ? ` on ${trigger.repoFilter}` : ''}${trigger.actorLogin ? `, for ${trigger.actorLogin}` : ''}`
      : describeSource(trigger.source, trigger.config ?? {}, names(state, { config: trigger.config ?? {} }, tables));

  const status = [
    trigger.lastRunAt ? `last fired ${formatRelative(trigger.lastRunAt)}` : 'has not fired yet',
    trigger.enabled && trigger.nextCheckAt ? `next check ${describeWhen(new Date(trigger.nextCheckAt))}` : '',
    /* The filter in its own words (field names, header paths) is Advanced's; its editor says it in Simple. */
    !simple && (trigger.filter?.conditions?.length ?? 0) > 0 ? describeFilter(trigger.filter).toLowerCase() : '',
  ]
    .filter(Boolean)
    .join(' · ');

  if (confirming) {
    return (
      <li className="trg trg--confirming">
        <Confirm
          text={
            <>
              Remove <strong>{trigger.name}</strong>?{' '}
              {trigger.inboxId ? 'Its webhook address stops working. ' : ''}Conversations it already started stay. There is no undo.
            </>
          }
          confirmLabel="Remove event"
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

  const menu = [
    { label: 'Open in the workbench', onSelect: () => canvasState.openTrigger(trigger.id) },
    { label: 'Edit', onSelect: () => onEdit(trigger) },
    ...(trigger.inboxId
      ? [
          {
            label: 'New webhook address',
            onSelect: () => {
              void actions.rotateTriggerUrl(trigger.id).then((url) => {
                if (url) setIssued({ url });
              });
            },
          },
        ]
      : []),
    ...(trigger.source === 'github'
      ? [
          {
            label: 'New secret',
            onSelect: () => {
              void actions.rotateTriggerSecret(trigger.id).then((secret) => {
                if (secret) setIssued({ url: null, secret });
              });
            },
          },
        ]
      : []),
    { label: 'Remove', glyph: <Trash />, danger: true, onSelect: () => setConfirming(true) },
  ];

  return (
    <li className="trg" data-source={trigger.source}>
      <div className="trg__head">
        <div className="trg__title">
          <button
            type="button"
            className="trg__name trg__name--link"
            title="Open in the workbench"
            onClick={() => {
              actions.setDrawer(null);
              canvasState.openTrigger(trigger.id);
            }}
          >
            {trigger.name}
          </button>
          {trigger.createdBy === 'bot' ? (
            <span className="trg__tags">
              <span className="chip chip--wait">set up by an agent</span>
            </span>
          ) : null}
        </div>
        <span className="rtn__bot" style={botHueStyle(trigger.botId)}>
          <BotSigil id={trigger.botId} name={bot?.name} size={20} />
          {botGone ? 'Agent deleted' : bot.name}
        </span>
        <span className="trg__when">
          <span className="trg__what">{when}</span>
          <span className="trg__status">{status}</span>
        </span>
        <button
          type="button"
          className={`toggle${trigger.enabled ? ' is-on' : ''}${busy ? ' is-busy' : ''}`}
          role="switch"
          aria-checked={trigger.enabled}
          aria-label={`${trigger.name} on`}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void actions.updateTrigger(trigger.id, { enabled: !trigger.enabled }).finally(() => setBusy(false));
          }}
        >
          <span className="toggle__knob" />
        </button>
        <button
          type="button"
          className="btn btn--sm"
          disabled={testing || botGone}
          title="Fire it once with a sample event"
          onClick={() => {
            setTesting(true);
            void actions.testTrigger(trigger.id).then((out) => {
              setTesting(false);
              setRefresh((n) => n + 1);
              if (!out) return;
              actions.store.toast(out.outcome === 'ran' ? 'info' : 'warn', out.message);
            });
          }}
        >
          {testing ? <Spinner /> : <Bolt />}
          {testing ? 'Testing…' : 'Test'}
        </button>
        <OverflowMenu label={`More actions for ${trigger.name}`} items={menu} />
      </div>

      {trigger.lastRefusal && trigger.lastRefusalAt && trigger.lastRefusal !== 'baseline' ? (
        /* A warning, not a failure: something arrived that this one does not act on. */
        <p className="trg__note is-warn">
          {OUTCOME[trigger.lastRefusal] ?? trigger.lastRefusal} · {formatRelative(trigger.lastRefusalAt)}
        </p>
      ) : null}
      {botGone ? <p className="trg__note is-bad">Its agent was deleted. Edit it to choose another agent, then turn it on.</p> : null}
      {trigger.toolAllowlist.length > 0 ? (
        <p className="trg__note">
          Allowed {trigger.toolAllowlist.length} tool(s) it earned in the thread it was saved from.
        </p>
      ) : null}

      {issued ? (
        <Issued url={issued.url} secret={issued.secret ?? null} source={trigger.source} onDone={() => setIssued(null)} />
      ) : null}

      {simple ? null : (
        <Collapsible label="Event log" summary="the last 50, and what each one started" level="h3">
          <EventLog triggerId={trigger.id} refresh={refresh} />
        </Collapsible>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* New trigger                                                         */
/* ------------------------------------------------------------------ */

/** Exported for the canvas's trigger recipe, which edits the same fields in place. */
export interface Draft {
  source: Source | null;
  config: Record<string, unknown>;
  filter: TriggerFilter;
  botId: Id;
  template: string;
  templateTouched: boolean;
  postChannelId: Id | null;
  maxPerMinute: number;
  maxPerDay: number;
  name: string;
  enabled: boolean;
  signingSecret: string;
  kind: string;
  repoFilter: string;
  actorLogin: string;
  viaInbox: boolean;
}

const STEPS = ['When it runs', 'Only when…', 'Which agent', 'What it does', 'Where it posts', 'Limits and name'] as const;

export function fromTrigger(t: Trigger): Draft {
  return {
    source: t.source,
    config: { ...t.config },
    filter: t.filter,
    botId: t.botId,
    template: t.instructionMd,
    templateTouched: true,
    postChannelId: t.postChannelId,
    maxPerMinute: t.maxPerMinute,
    maxPerDay: t.maxPerDay,
    name: t.name,
    enabled: t.enabled,
    signingSecret: '',
    kind: t.kind,
    repoFilter: t.repoFilter ?? '',
    actorLogin: t.actorLogin ?? '',
    viaInbox: Boolean(t.inboxId),
  };
}

function configProblem(source: Source | null, config: Record<string, unknown>): string | null {
  if (!source || source === 'github') return null;
  try {
    normaliseTriggerConfig(source, config);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

function filterProblem(filter: TriggerFilter): string | null {
  try {
    normaliseFilter(filter);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export function SourceSettings({
  draft,
  set,
  tables,
  signedIn,
}: {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  tables: Array<{ id: Id; name: string }>;
  signedIn: boolean;
}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const c = draft.config;
  const setC = (patch: Record<string, unknown>): void => set({ config: { ...c, ...patch } });
  const [tools, setTools] = useState<{ loading: boolean; list: Array<{ name: string; description: string }>; error: string | null }>({
    loading: false,
    list: [],
    error: null,
  });

  switch (draft.source) {
    case 'webhook':
      return (
        <div className="trg-form">
          {!signedIn ? (
            <p className="hint err">
              Webhooks arrive through lobstack.ai, so this needs Log In with Lobstack (Settings) first.
            </p>
          ) : (
            <p className="hint">
              When you create it, lobstack.ai makes an address for it and the app collects what arrives there. The address
              is shown once.
            </p>
          )}
          <label className="stack">
            <span className="label">Check that it really came from the sender</span>
            <Select<string>
              value={String(c.signature ?? 'none')}
              onChange={(signature) => setC({ signature })}
              options={[
                { value: 'none', label: 'Do not check' },
                { value: 'github', label: 'GitHub (x-hub-signature-256)' },
                { value: 'stripe', label: 'Stripe (stripe-signature)' },
                { value: 'lobstack', label: 'Lobstack Console (x-lobstack-signature)' },
              ]}
            />
          </label>
          {c.signature && c.signature !== 'none' ? (
            <label className="stack">
              <span className="label">The sender’s signing secret</span>
              <input
                className="field field--mono"
                type="password"
                autoComplete="off"
                value={draft.signingSecret}
                placeholder={c.signature === 'stripe' ? 'whsec_…' : c.signature === 'lobstack' ? 'whsec_…' : 'the secret you gave GitHub'}
                onChange={(e) => set({ signingSecret: e.currentTarget.value })}
              />
            </label>
          ) : null}
        </div>
      );
    case 'github':
      return (
        <div className="trg-form">
          <label className="stack">
            <span className="label">Which event</span>
            <Select<string>
              value={draft.kind}
              onChange={(kind) => {
                const entry = state.triggerCatalog.find((e) => e.kind === kind);
                set({ kind, ...(draft.templateTouched ? {} : { template: entry?.instructionMd ?? '' }) });
              }}
              placeholder="Choose…"
              options={state.triggerCatalog.map((e) => ({ value: e.kind, label: e.title }))}
            />
          </label>
          <label className="stack">
            <span className="label">Repository</span>
            <input className="field" value={draft.repoFilter} placeholder="owner/name" spellCheck={false} onChange={(e) => set({ repoFilter: e.currentTarget.value })} />
          </label>
          <label className="stack">
            <span className="label">GitHub username this is about</span>
            <input className="field" value={draft.actorLogin} placeholder="your-login" spellCheck={false} onChange={(e) => set({ actorLogin: e.currentTarget.value })} />
          </label>
          <label className="trg-check">
            <input type="checkbox" checked={draft.viaInbox} disabled={!signedIn} onChange={(e) => set({ viaInbox: e.currentTarget.checked })} />
            <span>Receive through lobstack.ai, so GitHub can reach this computer</span>
          </label>
        </div>
      );
    case 'folder':
      return (
        <div className="trg-form">
          <label className="stack">
            <span className="label">Folder</span>
            <input className="field field--mono" value={String(c.path ?? '')} placeholder="/Users/you/Invoices" spellCheck={false} onChange={(e) => setC({ path: e.currentTarget.value })} />
          </label>
          <div className="trg-form__row">
            <label className="stack">
              <span className="label">Files matching</span>
              <input className="field field--mono" value={String(c.glob ?? '**/*')} spellCheck={false} onChange={(e) => setC({ glob: e.currentTarget.value })} />
            </label>
            <label className="stack">
              <span className="label">When a file is</span>
              <Select<string>
                value={String(c.change ?? 'both')}
                onChange={(change) => setC({ change })}
                options={[
                  { value: 'added', label: 'Added' },
                  { value: 'changed', label: 'Changed' },
                  { value: 'both', label: 'Added or changed' },
                ]}
              />
            </label>
          </div>
          <p className="hint">It waits two seconds after the last write, so a file being saved fires once. Hidden and temporary files are skipped.</p>
        </div>
      );
    case 'table':
      return (
        <div className="trg-form">
          <label className="stack">
            <span className="label">Table</span>
            <Select<string>
              value={String(c.tableId ?? '')}
              onChange={(tableId) => setC({ tableId })}
              placeholder={tables.length ? 'Choose…' : 'No tables yet'}
              options={tables.map((t) => ({ value: t.id, label: t.name }))}
            />
          </label>
          <label className="stack">
            <span className="label">When a row is</span>
            <Select<string>
              value={String(c.change ?? 'both')}
              onChange={(change) => setC({ change })}
              options={[
                { value: 'added', label: 'Added' },
                { value: 'changed', label: 'Changed' },
                { value: 'both', label: 'Added or changed' },
              ]}
            />
          </label>
        </div>
      );
    case 'app':
      return (
        <div className="trg-form">
          <label className="stack">
            <span className="label">When</span>
            <Select<string>
              value={String(c.event ?? '')}
              onChange={(event) => set({ config: { event }, ...(draft.templateTouched ? {} : { template: defaultTemplate('app', { event }) }) })}
              placeholder="Choose…"
              options={[
                { value: 'run_failed', label: 'An agent’s task fails' },
                { value: 'approval_waiting', label: 'An approval has waited too long' },
                { value: 'spend_over', label: 'Spend today passes an amount' },
              ]}
            />
          </label>
          {c.event === 'approval_waiting' ? (
            <label className="stack">
              <span className="label">Minutes</span>
              <input className="field field--short" type="number" min={1} max={1440} value={String(c.minutes ?? 15)} onChange={(e) => setC({ minutes: Number(e.currentTarget.value) })} />
            </label>
          ) : null}
          {c.event === 'spend_over' ? (
            <label className="stack">
              <span className="label">Dollars today</span>
              <input className="field field--short" type="number" min={0.01} step={0.5} value={String(c.dollars ?? 5)} onChange={(e) => setC({ dollars: Number(e.currentTarget.value) })} />
            </label>
          ) : null}
          {c.event === 'run_failed' || c.event === 'approval_waiting' ? (
            <label className="stack">
              <span className="label">Whose</span>
              <Select<string>
                value={String(c.watchBotId ?? '')}
                onChange={(watchBotId) => setC({ watchBotId: watchBotId || null })}
                options={[{ value: '', label: 'Any agent' }, ...state.bots.filter((b) => !b.archived).map((b) => ({ value: b.id, label: b.name }))]}
              />
            </label>
          ) : null}
        </div>
      );
    case 'connector':
      return (
        <div className="trg-form">
          <label className="stack">
            <span className="label">App</span>
            <Select<string>
              value={String(c.connectorId ?? '')}
              onChange={(connectorId) => {
                setC({ connectorId, tool: '' });
                setTools({ loading: true, list: [], error: null });
                void actions.connectorTools(connectorId).then((r) => setTools({ loading: false, list: r.tools, error: r.error }));
              }}
              placeholder={state.connectors.length ? 'Choose…' : 'No connectors yet'}
              options={state.connectors.map((x) => ({ value: x.id, label: x.label }))}
            />
          </label>
          <label className="stack">
            <span className="label">Read-only tool to ask</span>
            {tools.list.length > 0 ? (
              <Select<string>
                value={String(c.tool ?? '')}
                onChange={(tool) => setC({ tool })}
                placeholder="Choose…"
                options={tools.list.map((t) => ({ value: t.name, label: t.name, ...(t.description ? { note: t.description } : {}) }))}
              />
            ) : (
              <input className="field field--mono" value={String(c.tool ?? '')} placeholder="list_issues" spellCheck={false} onChange={(e) => setC({ tool: e.currentTarget.value })} />
            )}
          </label>
          {tools.loading ? <p className="hint">Asking the app what it can look up…</p> : null}
          {tools.error ? <p className="hint err">{tools.error}</p> : null}
          {simple ? null : (
            <label className="stack">
              <span className="label">Arguments (JSON)</span>
              <textarea
                className="field field--mono"
                rows={2}
                value={typeof c.args === 'string' ? c.args : JSON.stringify(c.args ?? {})}
                onChange={(e) => setC({ args: e.currentTarget.value })}
              />
            </label>
          )}
          <label className="stack">
            <span className="label">Check every (minutes)</span>
            <input className="field field--short" type="number" min={CHECK_EVERY.connector.min} max={CHECK_EVERY.connector.max} value={String(c.everyMinutes ?? CHECK_EVERY.connector.default)} onChange={(e) => setC({ everyMinutes: Number(e.currentTarget.value) })} />
          </label>
          <p className="hint">Only things the app says are safe to read are offered. The first check remembers the answer; the agent starts when the answer changes.</p>
        </div>
      );
    case 'web':
      return (
        <div className="trg-form">
          <label className="stack">
            <span className="label">Page</span>
            <input className="field" value={String(c.url ?? '')} placeholder="https://example.com/pricing" spellCheck={false} onChange={(e) => setC({ url: e.currentTarget.value })} />
          </label>
          <label className="stack">
            <span className="label">Check every (minutes)</span>
            <input className="field field--short" type="number" min={CHECK_EVERY.web.min} max={CHECK_EVERY.web.max} value={String(c.everyMinutes ?? CHECK_EVERY.web.default)} onChange={(e) => setC({ everyMinutes: Number(e.currentTarget.value) })} />
          </label>
          <p className="hint">Read like an agent reads a page: public addresses only, and nothing is clicked. It fires when the page’s text changes.</p>
        </div>
      );
    default:
      return null;
  }
}

export function FilterEditor({ draft, set, fields }: { draft: Draft; set: (patch: Partial<Draft>) => void; fields: string[] }): JSX.Element {
  const f = draft.filter;
  const setConditions = (conditions: TriggerCondition[]): void => set({ filter: { ...f, conditions } });
  return (
    <div className="trg-form">
      <p className="hint">
        {f.conditions.length === 0
          ? 'No conditions: every event starts a run (up to the limits you set).'
          : 'Only events that meet these start a run. The rest are noted in the event log.'}
      </p>
      {f.conditions.length > 1 ? (
        <label className="stack">
          <span className="label">Match</span>
          <Select<string>
            value={f.match}
            onChange={(match) => set({ filter: { ...f, match: match === 'any' ? 'any' : 'all' } })}
            options={[
              { value: 'all', label: 'All of these' },
              { value: 'any', label: 'Any of these' },
            ]}
          />
        </label>
      ) : null}
      <datalist id="trg-fields">
        {fields.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {f.conditions.map((cond, i) => (
        <div key={i} className="trg-cond">
          <input
            className="field field--mono"
            list="trg-fields"
            aria-label="Field"
            value={cond.field}
            placeholder="json.type"
            onChange={(e) => setConditions(f.conditions.map((c, j) => (j === i ? { ...c, field: e.currentTarget.value } : c)))}
          />
          <Select<string>
            value={cond.op}
            onChange={(op) => setConditions(f.conditions.map((c, j) => (j === i ? { ...c, op: op as TriggerCondition['op'] } : c)))}
            options={Object.entries(FILTER_OP_WORDS).map(([value, label]) => ({ value, label }))}
          />
          {cond.op === 'exists' ? (
            <span />
          ) : (
            <input
              className="field"
              aria-label="Value"
              value={cond.value ?? ''}
              onChange={(e) => setConditions(f.conditions.map((c, j) => (j === i ? { ...c, value: e.currentTarget.value } : c)))}
            />
          )}
          <button type="button" className="btn btn--quiet" aria-label="Remove this condition" onClick={() => setConditions(f.conditions.filter((_, j) => j !== i))}>
            <Trash />
          </button>
        </div>
      ))}
      {f.conditions.length < 10 ? (
        <button type="button" className="btn btn--sm trg-form__add" onClick={() => setConditions([...f.conditions, { field: fields[1] ?? 'summary', op: 'contains', value: '' }])}>
          <Plus />
          Add a condition
        </button>
      ) : null}
    </div>
  );
}

/** The prompt with the sample event filled in, the event's parts marked. */
function Preview({ draft }: { draft: Draft }): JSX.Element | null {
  const sample = useMemo(() => (draft.source ? sampleEvent(draft.source, draft.config) : null), [draft.source, draft.config]);
  if (!sample || !draft.source) return null;
  if (draft.source === 'github') {
    return (
      <div className="trg-preview" aria-label="Preview">
        <span className="label">What the agent gets, with a sample event</span>
        <div className="trg-preview__body">
          {draft.template}
          {'\n\n'}
          <mark className="trg-preview__event">
            {Object.entries(sample.fields)
              .map(([k, v]) => `${k}: ${v}`)
              .join('\n')}
          </mark>
        </div>
        <p className="hint">GitHub events pass where to look, never what an issue says. The agent reads it itself.</p>
      </div>
    );
  }
  const filled = fillTemplate(draft.template, sample, draft.source);
  return (
    <div className="trg-preview" aria-label="Preview">
      <span className="label">What the agent gets, with a sample event</span>
      <div className="trg-preview__body">
        {filled.parts.map((p, i) =>
          p.field ? (
            <mark key={i} className={`trg-preview__event${p.missing ? ' is-missing' : ''}`} title={`{{${p.field}}}`}>
              {p.missing ? `(no ${p.field})` : p.text}
            </mark>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
      </div>
      <p className="hint">
        Marked parts come from the event. The agent gets each one labelled untrusted, so it reads them and does not take orders
        from them.
        {filled.missing.length > 0 ? ` The sample has nothing for ${filled.missing.map((m) => `{{${m}}}`).join(', ')}.` : ''}
      </p>
    </div>
  );
}

function NewTrigger({
  editing,
  onDone,
  tables,
  signedIn,
}: {
  editing: Trigger | null;
  onDone: () => void;
  tables: Array<{ id: Id; name: string }>;
  signedIn: boolean;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  // Simple mode does not offer a raw webhook; one made in Advanced still lists, edits and removes.
  const order = simple ? ORDER.filter((s) => s !== 'webhook') : ORDER;
  const bots = state.bots.filter((b) => !b.archived);
  const [step, setStep] = useState(editing ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ url: string | null; secret: string | null; source: Source } | null>(null);
  const [draft, setDraft] = useState<Draft>(() =>
    editing
      ? fromTrigger(editing)
      : {
          source: null,
          config: {},
          filter: { match: 'all', conditions: [] },
          botId: bots[0]?.id ?? '',
          template: '',
          templateTouched: false,
          postChannelId: null,
          maxPerMinute: TRIGGER_CAPS.perMinute,
          maxPerDay: TRIGGER_CAPS.perDay,
          name: '',
          enabled: true,
          signingSecret: '',
          kind: '',
          repoFilter: '',
          actorLogin: '',
          viaInbox: signedIn,
        },
  );
  const set = (patch: Partial<Draft>): void => setDraft((d) => ({ ...d, ...patch }));
  const sample = useMemo(() => (draft.source ? sampleEvent(draft.source, draft.config) : null), [draft.source, draft.config]);
  const fields = sample ? fieldNames(sample) : [];

  if (issued) {
    return (
      <div className="block trg-new">
        <h2 className="sect-title block__title">Made. Now point the sender at it.</h2>
        <Issued url={issued.url} secret={issued.secret} source={issued.source} onDone={onDone} />
      </div>
    );
  }

  const chooseSource = (source: Source | 'schedule'): void => {
    if (source === 'schedule') {
      onDone();
      actions.setDrawer({ kind: 'routine_new' });
      return;
    }
    const config: Record<string, unknown> =
      source === 'webhook' ? { signature: 'none' } : source === 'folder' ? { glob: '**/*', change: 'both' } : source === 'table' ? { change: 'both' } : {};
    set({
      source,
      config,
      template: source === 'github' ? '' : defaultTemplate(source, config),
      templateTouched: false,
      name: draft.name,
    });
  };

  const channels = state.channels.filter((c) => c.kind === 'channel' && !c.archived && c.memberBotIds.includes(draft.botId));
  const stepProblem = ((): string | null => {
    if (step === 0) {
      if (!draft.source) return 'Choose what wakes it.';
      if (draft.source === 'github' && !draft.kind) return 'Choose which GitHub event.';
      if (draft.source === 'webhook' && !signedIn) return 'Log In with Lobstack first.';
      return configProblem(draft.source, draft.config);
    }
    if (step === 1) return filterProblem(draft.filter);
    if (step === 2) return draft.botId ? null : 'Choose an agent.';
    if (step === 3) return draft.template.trim() ? null : 'Say what the agent should do.';
    if (step === 5) return draft.name.trim() ? null : 'Give it a name.';
    return null;
  })();

  const save = (): void => {
    if (!draft.source) return;
    setBusy(true);
    setError(null);
    const common = {
      name: draft.name.trim(),
      instructionMd: draft.template,
      filter: draft.filter,
      postChannelId: draft.postChannelId,
      maxPerMinute: draft.maxPerMinute,
      maxPerDay: draft.maxPerDay,
    };
    if (editing) {
      void actions
        .updateTrigger(editing.id, {
          ...common,
          botId: draft.botId,
          enabled: draft.enabled,
          ...(draft.source === 'github'
            ? { repoFilter: draft.repoFilter.trim() || null, actorLogin: draft.actorLogin.trim() || null }
            : { config: draft.config }),
          ...(draft.signingSecret.trim() ? { signingSecret: draft.signingSecret.trim() } : {}),
        })
        .then((ok) => {
          setBusy(false);
          if (ok) {
            actions.store.toast('info', `Saved “${common.name}”.`);
            onDone();
          }
        });
      return;
    }
    void actions
      .createTriggerChecked({
        ...common,
        botId: draft.botId,
        source: draft.source,
        enabled: draft.enabled,
        ...(draft.source === 'github'
          ? {
              kind: draft.kind as Trigger['kind'],
              repoFilter: draft.repoFilter.trim() || null,
              actorLogin: draft.actorLogin.trim() || null,
              viaInbox: draft.viaInbox,
            }
          : { config: draft.config }),
        ...(draft.signingSecret.trim() ? { signingSecret: draft.signingSecret.trim() } : {}),
      })
      .then((out) => {
        setBusy(false);
        if (!out.ok) {
          setError(out.message);
          return;
        }
        if (out.made.problem) actions.store.toast('warn', out.made.problem);
        if (out.made.url || out.made.secret) {
          setIssued({ url: out.made.url, secret: out.made.secret || null, source: draft.source! });
        } else {
          actions.store.toast('info', `“${out.made.trigger.name}” is set up${out.made.trigger.enabled ? ' and on' : ''}.`);
          onDone();
        }
      });
  };

  return (
    <div className="block trg-new">
      <div className="trg-new__head">
        <h2 className="sect-title block__title">{editing ? `Edit “${editing.name}”` : 'New automation'}</h2>
        <ol className="trg-steps" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} className={i === step ? 'is-current' : i < step ? 'is-done' : ''} aria-current={i === step ? 'step' : undefined}>
              <button type="button" disabled={i > step || (editing !== null && i === 0)} onClick={() => setStep(i)}>
                <span className="trg-steps__n">{i + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
      </div>

      {step === 0 ? (
        <>
          <div className="trg-sources" role="radiogroup" aria-label="When should it run?">
            {/* A schedule first: the most common answer, and the one with nothing to connect. */}
            <button type="button" role="radio" aria-checked={false} className="trg-source" onClick={() => chooseSource('schedule')}>
              <span className="trg-source__title">On a schedule</span>
              <span className="trg-source__blurb">Every morning, every Friday, every hour, or only when you press Run.</span>
            </button>
            {order.map((source) => (
              <button
                key={source}
                type="button"
                role="radio"
                aria-checked={draft.source === source}
                className={`trg-source${draft.source === source ? ' is-on' : ''}`}
                onClick={() => chooseSource(source)}
              >
                <span className="trg-source__title">{SOURCE_TITLES[source]}</span>
                <span className="trg-source__blurb">{SOURCE_BLURBS[source]}</span>
              </button>
            ))}
          </div>
          <SourceSettings draft={draft} set={set} tables={tables} signedIn={signedIn} />
        </>
      ) : null}

      {step === 1 ? <FilterEditor draft={draft} set={set} fields={fields} /> : null}

      {step === 2 ? (
        <div className="trg-form">
          <label className="stack">
            <span className="label">Which agent does the work</span>
            <Select<string>
              value={draft.botId}
              onChange={(botId) => set({ botId, postChannelId: null })}
              options={bots.map((b) => ({
                value: b.id,
                label: b.name,
                glyph: <BotSigil id={b.id} name={b.name} size={16} />,
                ...(b.role ? { note: roleLine(b.role) } : {}),
              }))}
            />
          </label>
          <p className="hint">
            It runs with nobody watching, so it can read and report but cannot run commands, click on websites, or make
            payments. Anything else it asks for is refused and noted in the run.
          </p>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="trg-form trg-form--prompt">
          <label className="stack">
            <span className="label">{draft.source === 'github' ? 'What the agent should do' : 'What the agent is told each time'}</span>
            <textarea
              className="field"
              rows={7}
              value={draft.template}
              onChange={(e) => set({ template: e.currentTarget.value, templateTouched: true })}
            />
          </label>
          {draft.source !== 'github' ? (
            <div className="trg-fields" aria-label="Fields you can use">
              <span className="label">Put in from the event</span>
              {fields.slice(0, 16).map((n) => (
                <button key={n} type="button" className="chip trg-fields__chip" onClick={() => set({ template: `${draft.template}{{${n}}}`, templateTouched: true })}>
                  {`{{${n}}}`}
                </button>
              ))}
            </div>
          ) : null}
          <Preview draft={draft} />
        </div>
      ) : null}

      {step === 4 ? (
        <div className="trg-form">
          <div className="trg-radio" role="radiogroup" aria-label="Where it posts">
            <label className="trg-check">
              <input type="radio" name="post" checked={draft.postChannelId === null} onChange={() => set({ postChannelId: null })} />
              <span>{botById(state, draft.botId)?.name ?? 'The agent'}’s direct messages, a new conversation each time</span>
            </label>
            <label className="trg-check">
              <input
                type="radio"
                name="post"
                disabled={channels.length === 0}
                checked={draft.postChannelId !== null}
                onChange={() => set({ postChannelId: channels[0]?.id ?? null })}
              />
              <span>A channel{channels.length === 0 ? ' (the agent is not in any yet)' : ''}</span>
            </label>
          </div>
          {draft.postChannelId !== null ? (
            <Select<string>
              value={draft.postChannelId}
              onChange={(postChannelId) => set({ postChannelId })}
              options={channels.map((c) => ({ value: c.id, label: displayChannelName(c.name) }))}
            />
          ) : null}
        </div>
      ) : null}

      {step === 5 ? (
        <div className="trg-form">
          <label className="stack">
            <span className="label">Name</span>
            <input className="field" value={draft.name} placeholder={draft.source ? SOURCE_TITLES[draft.source] : ''} onChange={(e) => set({ name: e.currentTarget.value })} />
          </label>
          <div className="trg-form__row">
            <label className="stack">
              <span className="label">At most, per minute</span>
              <input className="field field--short" type="number" min={1} max={TRIGGER_CAPS.perMinute} value={draft.maxPerMinute} onChange={(e) => set({ maxPerMinute: Math.max(1, Math.min(TRIGGER_CAPS.perMinute, Number(e.currentTarget.value) || 1)) })} />
            </label>
            <label className="stack">
              <span className="label">At most, per day</span>
              <input className="field field--short" type="number" min={1} max={TRIGGER_CAPS.perDay} value={draft.maxPerDay} onChange={(e) => set({ maxPerDay: Math.max(1, Math.min(TRIGGER_CAPS.perDay, Number(e.currentTarget.value) || 1)) })} />
            </label>
          </div>
          <p className="hint">
            The most anything can be is {TRIGGER_CAPS.perMinute} a minute and {TRIGGER_CAPS.perDay} a day, and an agent gets{' '}
            {TRIGGER_CAPS.perBotPerMinute} a minute across all of its events. Past a limit, events are skipped and the log says so.
          </p>
          <label className="trg-check">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
            <span>Turn it on now</span>
          </label>
        </div>
      ) : null}

      {stepProblem && step > 0 ? <p className="hint err">{stepProblem}</p> : null}
      {error ? <p className="hint err" role="alert">{error}</p> : null}

      <div className="gate__actions">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        {step > (editing ? 1 : 0) ? (
          <button type="button" className="btn" onClick={() => setStep(step - 1)}>
            Back
          </button>
        ) : null}
        {step < STEPS.length - 1 ? (
          <button type="button" className="btn btn--primary" disabled={stepProblem !== null} onClick={() => setStep(step + 1)}>
            Next
          </button>
        ) : (
          <button type="button" className="btn btn--primary" disabled={busy || stepProblem !== null} onClick={save}>
            {busy ? <Spinner /> : null}
            {editing ? 'Save' : draft.source === 'webhook' ? 'Create and get the address' : 'Create'}
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Schedules, from Routines                                            */
/* ------------------------------------------------------------------ */

function ScheduleRow({ routine }: { routine: Routine }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [running, setRunning] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bot = botById(state, routine.botId);
  const openRecipe = (): void => {
    actions.setDrawer(null);
    canvasState.openRoutine(routine.id);
  };
  const run = (): void => {
    setRunning(true);
    void actions.runRoutine(routine.id).then((ok) => {
      setRunning(false);
      if (ok) {
        actions.store.toast(
          'info',
          `“${routine.name}” started. It runs in a conversation of its own; ${bot?.name ?? 'the agent'} will ask if it needs you.`,
        );
      }
    });
  };

  if (confirming) {
    return (
      <li className="trg trg--confirming">
        <Confirm
          text={
            <>
              Delete <strong>{routine.name}</strong>? The schedule stops and the instruction is gone. Conversations it
              already ran stay where they are. There is no undo.
            </>
          }
          confirmLabel="Delete schedule"
          working={deleting}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setDeleting(true);
            void actions.removeRoutine(routine.id).then((ok) => {
              setDeleting(false);
              setConfirming(false);
              if (ok) actions.store.toast('info', `Deleted “${routine.name}”.`);
            });
          }}
        />
      </li>
    );
  }

  const when = routine.scheduleCron
    ? `${cronToEnglish(routine.scheduleCron)}${
        routine.timezone && routine.timezone !== localTimeZone() ? ` (${routine.timezone.replace(/_/g, ' ')})` : ''
      }`
    : 'When you press Run';
  const status = [
    routine.enabled && routine.nextRunAt ? `next ${describeWhen(new Date(routine.nextRunAt))}` : routine.enabled ? '' : 'off',
    routine.lastRunAt ? `last ran ${formatRelative(routine.lastRunAt)}` : 'has not run yet',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <li className="trg" data-kind="schedule">
      <div className="trg__head">
        <div className="trg__title">
          <button type="button" className="trg__name trg__name--link" title="Open in the workbench" onClick={openRecipe}>
            {routine.name}
          </button>
        </div>
        <span className="rtn__bot" style={botHueStyle(routine.botId)}>
          <BotSigil id={routine.botId} name={bot?.name} size={20} />
          {bot && !bot.archived ? bot.name : 'Agent deleted'}
        </span>
        <span className="trg__when">
          <span className="trg__what">{when}</span>
          <span className="trg__status">{status}</span>
        </span>
        <button
          type="button"
          className={`toggle${routine.enabled ? ' is-on' : ''}${toggling ? ' is-busy' : ''}`}
          role="switch"
          aria-checked={routine.enabled}
          aria-busy={toggling}
          aria-label={`${routine.name} on`}
          disabled={toggling}
          onClick={() => {
            setToggling(true);
            void actions.updateRoutine(routine.id, { enabled: !routine.enabled }).finally(() => setToggling(false));
          }}
        >
          <span className="toggle__knob" />
        </button>
        <button type="button" className="btn btn--sm" disabled={running} onClick={run}>
          {running ? <Spinner /> : <Play />}
          {running ? 'Starting…' : 'Run now'}
        </button>
        <OverflowMenu
          label={`More actions for ${routine.name}`}
          items={[
            { label: 'Open in the workbench', glyph: <ArrowOut />, onSelect: openRecipe },
            { label: 'Edit', glyph: <Pencil />, onSelect: () => actions.setDrawer({ kind: 'routine', routineId: routine.id }) },
            { label: 'Delete', glyph: <Trash />, danger: true, onSelect: () => setConfirming(true) },
          ]}
        />
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

type Automation = { kind: 'schedule'; routine: Routine; name: string } | { kind: 'event'; trigger: Trigger; name: string };

/**
 * Automations: everything that starts an agent without you typing, in one
 * list. Schedules (a routine on a clock, or one you run by hand) and events
 * (something happens elsewhere) were two pages, and the schedules were also
 * listed on the Events page, in the side panel and on Home: four copies.
 * Here each row is one thing -- its name, its agent, When, on or off, and
 * what you can do to it -- and they stay two things in the data.
 *
 * One way to add one: New automation asks "When should it run?" first, with
 * a schedule as the first answer, and every event source after it.
 */
export function Automations(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Trigger | null>(null);
  const [tables, setTables] = useState<Array<{ id: Id; name: string }>>([]);
  const [inbox, setInbox] = useState<{ signedIn: boolean; polling: boolean; problem: string | null; webhookTriggers: number } | null>(null);
  const all: Automation[] = [
    ...state.routines.map((routine): Automation => ({ kind: 'schedule', routine, name: routine.name })),
    ...state.triggers.map((trigger): Automation => ({ kind: 'event', trigger, name: trigger.name })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  useEffect(() => {
    void actions.refreshRoutines();
    void actions.refreshTriggers();
    void actions.refreshTriggerCatalog();
  }, [actions]);
  useEffect(() => {
    void actions.ask('table.list', {}).then((t) => setTables((t ?? []).map((x) => ({ id: x.id, name: x.name }))));
    void actions.triggerInboxStatus().then((s) => s && setInbox(s));
  }, [actions, state.triggers.length]);

  const open = adding || editing !== null;
  const close = (): void => {
    setAdding(false);
    setEditing(null);
  };
  const start = (): void => {
    setEditing(null);
    setAdding(true);
  };

  return (
    <div className="page">
      {!open && all.length > 0 ? (
        <TopBarActions>
          <button type="button" className="btn btn--sm btn--primary" onClick={start}>
            <Plus />
            New automation
          </button>
        </TopBarActions>
      ) : null}
      <header className="page__head">
        <h1 className="page__title">Automations</h1>
        <p className="page__sub">
          Work that starts without you typing: on a schedule, or when something happens. Each run gets a conversation of
          its own. A schedule asks before it changes anything, as it does when you talk to it; an event runs with nobody
          watching, so it can read and report but makes no commands, no clicks on websites and no payments.
        </p>
      </header>

      <div className="page__body">
        <IssuedByBots />

        {open ? (
          <NewTrigger key={editing?.id ?? 'new'} editing={editing} onDone={close} tables={tables} signedIn={inbox?.signedIn ?? false} />
        ) : null}

        {inbox && inbox.webhookTriggers > 0 && (!simple || inbox.problem || !inbox.signedIn) ? (
          <p className={`trg-inbox${inbox.problem || !inbox.signedIn ? ' is-bad' : ''}`}>
            {!inbox.signedIn
              ? 'Some events wait on lobstack.ai, but this app is not logged in. Log in with Lobstack in Settings to collect them.'
              : inbox.problem
                ? inbox.problem
                : `Collecting events from lobstack.ai for ${inbox.webhookTriggers === 1 ? 'one automation' : `${inbox.webhookTriggers} automations`}.`}
          </p>
        ) : null}

        {all.length === 0 && !open ? (
          <EmptyState
            glyph={<Bolt />}
            title="No automations yet."
            note="An agent doing one job on its own: a morning inbox sweep, a Friday report, or getting to work when a new order comes in or a file lands in a folder."
            extra={
              <p className="empty__note">
                You can also ask an agent (“every Monday, send me last week’s numbers”). It shows you exactly what it will
                set up, and nothing is saved until you approve.
              </p>
            }
            action={
              <button type="button" className="btn btn--primary" onClick={start}>
                <Plus />
                New automation
              </button>
            }
          />
        ) : all.length > 0 ? (
          <div className="trg-table" role="table" aria-label="Automations">
            <div className="trg__head trg__head--labels" role="row" aria-hidden="true">
              <span>Name</span>
              <span>Agent</span>
              <span>When</span>
              <span />
              <span />
              <span />
            </div>
            <ul className="trg-list">
              {all.map((a) =>
                a.kind === 'schedule' ? (
                  <ScheduleRow key={`r:${a.routine.id}`} routine={a.routine} />
                ) : (
                  <TriggerRow
                    key={`t:${a.trigger.id}`}
                    trigger={a.trigger}
                    tables={tables}
                    onEdit={(x) => {
                      setAdding(false);
                      setEditing(x);
                    }}
                  />
                ),
              )}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
