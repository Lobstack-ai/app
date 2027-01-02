import { useEffect, useMemo, useState } from 'react';
import { CAREFUL_NOTE, isCarefulApp, type Bot, type Connector, type ConnectorCatalogEntry } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { readConnector, toolLabel, whoseAccount } from '../../../lib/connector.js';
import { rememberLiveTools } from '../../../lib/ruleServers.js';
import { appLevel, APP_LEVEL, LevelMenu, setApp, type AppLevel } from '../agents/access.js';
import { G, p } from '../../p.js';
import { Btn, Link } from '../../parts.js';
import { Fields, useLogIn, Waiting } from './connect.js';
import { Blk } from './parts.js';

/** Which agents may use it. A row each, with the design's own menu. */
export function AppAgents({ connector, name }: { connector: Connector; name: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [at, setAt] = useState<{ bot: Bot; x: number; y: number } | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  return (
    <Blk id="who" title="Who Can Use It" note="Nobody can, until you say so. Changes count from its next message">
      {isCarefulApp(connector.kind) ? <p className={p('muted')} style={{ margin: '0 0 12px' }}>{CAREFUL_NOTE}</p> : null}
      <div className={p('gl')}>
        {bots.length === 0 ? <div className={p('gl-r muted')}>No agents yet. The first one you make can have it</div> : null}
        {bots.map((b) => {
          const level = appLevel(b, connector);
          return (
            <button
              key={b.id}
              type="button"
              className={p('gl-r')}
              aria-haspopup="menu"
              aria-label={`${b.name}: ${level === 'none' ? 'No access' : APP_LEVEL[level]}`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAt({ bot: b, x: r.right - 24, y: r.bottom + 4 });
              }}
            >
              <BotSigil id={b.id} name={b.name} size={28} />
              <span className={p('grow')}>{b.name}</span>
              <span className={p(level === 'none' ? 'muted' : '')}>{level === 'none' ? 'No Access' : APP_LEVEL[level]}</span>
              <G i="chevd2" s={12} />
            </button>
          );
        })}
      </div>
      {at ? (
        <LevelMenu
          at={{ x: at.x, y: at.y, right: true }}
          note="Sending, paying and deleting always ask"
          onClose={() => setAt(null)}
          rows={(['none', 'read', 'ask'] as const).map((l: AppLevel) => ({
            label: l === 'none' ? 'No Access' : APP_LEVEL[l],
            on: appLevel(at.bot, connector) === l,
            run: () => {
              void setApp(actions, at.bot, connector, l, name);
              setAt(null);
            },
          }))}
        />
      ) : null}
    </Blk>
  );
}

/** What it says it can do, once it has been asked. Until then, what it usually can. */
export function AppTools({ connector, entry }: { connector: Connector | undefined; entry: ConnectorCatalogEntry | undefined }): JSX.Element | null {
  const actions = useActions();
  const [live, setLive] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const name = entry?.label ?? connector?.label ?? '';
  const tools = live ?? entry?.sampleTools ?? [];
  if (tools.length === 0 && !connector) return null;
  const shown = all ? tools : tools.slice(0, 12);
  const ask = async (): Promise<void> => {
    setBusy(true);
    const r = await actions.testConnector(connector!.id, { deep: true });
    setBusy(false);
    if (!r?.tools) return;
    rememberLiveTools(connector!.id, r.tools);
    setLive(r.tools);
  };
  return (
    <Blk
      id="tools"
      title="What Agents Can Do With It"
      note={live ? `${live.length} things, as it says itself` : 'Some of what it does'}
      end={
        connector ? (
          <Btn kind="sm subtle" disabled={busy} onClick={() => void ask()}>
            {busy ? 'Asking It…' : 'See Everything'}
          </Btn>
        ) : null
      }
    >
      <div className={p('ap-chips')}>
        {shown.map((t) => (
          <span key={t} className="os-chip" title={t}>
            {toolLabel(t, name)}
          </span>
        ))}
        {tools.length > shown.length ? (
          <button type="button" className={p('na-mo')} onClick={() => setAll(true)}>
            {tools.length - shown.length} More
          </button>
        ) : null}
      </div>
    </Blk>
  );
}

/** Things to ask an agent that has it, in the person's own words. */
export function AppAsks({ entry }: { entry: ConnectorCatalogEntry | undefined }): JSX.Element | null {
  if (!entry || entry.examples.length === 0) return null;
  return (
    <Blk title="Try Asking">
      <div className="os-asks">
        {entry.examples.slice(0, 4).map((x) => (
          <p key={x}>{x}</p>
        ))}
      </div>
    </Blk>
  );
}

/** The connection itself: whether it works, its log-in, its settings, and another account. */
export function Connection({ connector, entry, onAnother, onPick }: { connector: Connector; entry: ConnectorCatalogEntry | undefined; onAnother: (() => void) | null; onPick: (id: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const reading = readConnector(connector, Date.now(), entry?.auth);
  const name = entry?.label ?? connector.label;
  const [testing, setTesting] = useState(false);
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const saved = useMemo(() => {
    let config: Record<string, unknown> = {};
    try {
      const raw: unknown = JSON.parse(connector.configJson || '{}');
      if (raw && typeof raw === 'object') config = raw as Record<string, unknown>;
    } catch {
      // Unreadable settings show as empty boxes, and saving writes them whole.
    }
    return Object.fromEntries((entry?.fields ?? []).filter((f) => !f.secret && config[f.key] != null).map((f) => [f.key, typeof config[f.key] === 'string' ? (config[f.key] as string) : JSON.stringify(config[f.key])]));
  }, [connector.configJson, entry]);
  const [label, setLabel] = useState(connector.label);
  const [values, setValues] = useState<Record<string, string>>(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setValues(saved);
    setLabel(connector.label);
  }, [saved, connector.label]);
  const fields = entry?.fields ?? [];
  const dirty = label.trim() !== connector.label || fields.some((f) => (values[f.key] ?? '') !== (saved[f.key] ?? ''));
  const test = async (): Promise<void> => {
    setTesting(true);
    await actions.testConnector(connector.id, { deep: true });
    setTesting(false);
  };
  const log = useLogIn(entry, connector.id, () => {
    actions.store.toast('info', `Logged in to ${name}`);
    void test();
  });
  const save = async (): Promise<void> => {
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const f of fields) {
      const v = (values[f.key] ?? '').trim();
      if (!f.secret) config[f.key] = v;
      else if (v) secrets[f.key] = v;
    }
    setBusy(true);
    const done = await actions.updateConnector(connector.id, { ...(label.trim() && label.trim() !== connector.label ? { label: label.trim() } : {}), config, secrets });
    setBusy(false);
    if (!done) return;
    setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !fields.find((f) => f.key === k)?.secret)));
    actions.store.toast('info', `${done.label} saved`);
  };
  const others = state.connectors.filter((c) => c.kind === connector.kind);
  return (
    <Blk
      id="connection"
      title="Connection"
      end={
        onAnother ? (
          <Btn kind="sm subtle" onClick={onAnother}>
            Add Another Account
          </Btn>
        ) : null
      }
    >
      <div className={p('gl')}>
        {others.length > 1
          ? others.map((c) => (
              <button key={c.id} type="button" className={p('gl-r')} aria-pressed={c.id === connector.id} onClick={() => onPick(c.id)}>
                <span className={p('two grow')}>
                  <span>{c.label}</span>
                  <small className={p('muted')}>{whoseAccount(c).replace(/Signs in/, 'Logged in').replace(/\.$/, '')}</small>
                </span>
                {c.id === connector.id ? <G i="check" s={16} /> : null}
              </button>
            ))
          : null}
        <div className={p('gl-r')}>
          <span className={p('two grow')}>
            <span>{testing ? 'Trying it…' : reading.headline}</span>
            <small className={p(reading.tone === 'bad' ? 'errt' : 'muted')}>{testing ? 'It’s asked for one small thing' : (reading.fix ?? reading.detail)}</small>
            <small className={p('muted')}>{reading.tested}</small>
          </span>
          {reading.log ? <Btn kind="ghost" onClick={() => setDetails(!details)}>{details ? 'Hide Details' : 'Details'}</Btn> : null}
          <Btn disabled={testing} onClick={() => void test()}>
            Test It
          </Btn>
        </div>
        {details && reading.log ? <pre className={`${p('st-src')} os-log`}>{reading.log}</pre> : null}
        {log.can || log.gh ? (
          <div className={p('gl-r')}>
            {log.waiting ? (
              <Waiting log={log} name={name} />
            ) : (
              <>
                <span className={p('two grow')}>
                  <span>Your log-in</span>
                  <small className={p(log.problem ? 'errt' : 'muted')}>{log.problem ?? `You log in at ${name}, in your browser`}</small>
                </span>
                {log.gh ? (
                  <Btn kind="ghost" disabled={log.busy} onClick={() => void log.useGh()}>
                    Use GitHub’s Log-In on This Computer
                  </Btn>
                ) : null}
                {log.can ? (
                  <Btn disabled={log.busy} onClick={() => void log.start()}>
                    Log In Again
                  </Btn>
                ) : null}
              </>
            )}
          </div>
        ) : null}
        <button type="button" className={p('gl-r')} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={p('two grow')}>
            <span>Settings</span>
            <small className={p('muted')}>{entry ? (fields.length > 0 ? `Its name, and ${fields.length === 1 ? 'one thing' : `${fields.length} things`} it asks for` : 'Its name') : 'It isn’t in the Store any more, so only its name can change'}</small>
          </span>
          <G i={open ? 'chevd2' : 'chev_r'} s={14} />
        </button>
        {open ? (
          <form
            className="os-fields"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              if (dirty) void save();
            }}
          >
            <label className={p('fld')}>
              <span>Name</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            {entry ? <Fields fields={fields} values={values} set={(k, v) => setValues((x) => ({ ...x, [k]: v }))} tried kept={Boolean(connector.credentialRef)} /> : null}
            <span className={p('row g8')}>
              <span className={p('grow')} />
              {dirty ? (
                <Btn
                  kind="ghost"
                  onClick={() => {
                    setValues(saved);
                    setLabel(connector.label);
                  }}
                >
                  Put It Back
                </Btn>
              ) : null}
              <Btn kind="white" type="submit" disabled={!dirty || busy}>
                {busy ? 'Saving…' : 'Save and Test'}
              </Btn>
            </span>
          </form>
        ) : null}
      </div>
      {reading.tone === 'bad' && !testing ? (
        <small className={p('muted gl-n')}>
          Think it’s our fault, not {name}’s? <Link onClick={() => actions.store.openReport({ kind: 'connector', what: `${name} isn’t working`, message: `${reading.headline}: ${reading.detail}${reading.log ? `\n\n${reading.log}` : ''}` })}>Send a Report</Link>
        </small>
      ) : null}
      {entry?.builtIn ? <small className={p('muted gl-n')}>Every agent can read the web without this. To log an agent in to a site, use Log-Ins on its page</small> : null}
    </Blk>
  );
}
