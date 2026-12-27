import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHECK_EVERY,
  defaultTemplate,
  FILTER_OP_WORDS,
  normaliseFilter,
  normaliseTriggerConfig,
  fieldNames,
  sampleEvent,
  TRIGGER_CAPS,
  type AutomationRun,
  type CatchUpPolicy,
  type Id,
  type Routine,
  type ShownJob,
  type Trigger,
  type TriggerCondition,
  type TriggerFilter,
} from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById, realChannels } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { canvasState } from '../../../lib/canvasState.js';
import { displayChannelName } from '../../../lib/channel.js';
import { copyText } from '../../../lib/clipboard.js';
import { cronToEnglish, localTimeZone } from '../../../lib/cron.js';
import { formatRelative } from '../../../lib/format.js';
import { pickFolder } from '../../../lib/platform.js';
import { G, p } from '../../p.js';
import { autoToOpen, useShownJobs } from '../../showOnce.js';
import { openTool } from '../../tools.js';
import { ShownRow } from './ShownRow.js';
import { Body, Btn, Head, Link, Pick, Toggle } from '../../parts.js';
import { asksFirst, cronOf, DAYS, EVENTS, firstConfig, keyOf, low1, readCron, readWords, eventWords, routineTitle, soon, sourceOf, TIMES, up1, whenWords, type EventKey } from './autoWords.js';

/** Automations: work that starts without anybody typing, on a clock or because something happened. */

export type Auto = { kind: 'sch'; id: Id; routine: Routine } | { kind: 'ev'; id: Id; trigger: Trigger } | { kind: 'shown'; id: Id; job: ShownJob };
type Ran = Exclude<Auto, { kind: 'shown' }>;

export function useAutos(botId?: Id): Auto[] {
  const state = useAppState();
  const actions = useActions();
  const jobs = useShownJobs();
  useEffect(() => {
    void actions.refreshRoutines();
    void actions.refreshTriggers();
  }, [actions]);
  return useMemo(
    () =>
      [
        ...jobs.map((job): Auto => ({ kind: 'shown', id: job.id, job })),
        ...state.routines.map((routine): Auto => ({ kind: 'sch', id: routine.id, routine })),
        ...state.triggers.map((trigger): Auto => ({ kind: 'ev', id: trigger.id, trigger })),
      ].filter((a) => !botId || (a.kind === 'shown' ? a.job.botId : a.kind === 'sch' ? a.routine.botId : a.trigger.botId) === botId),
    [jobs, state.routines, state.triggers, botId],
  );
}

const REFUSED: Record<string, string> = {
  unmatched: 'Not this kind',
  duplicate: 'Already handled',
  signature: 'Couldn’t confirm who sent it',
  malformed: 'Couldn’t be read',
  rate: 'Too many, too fast',
  daily: 'Over its daily limit',
  paused: 'The agent couldn’t run',
  disabled: 'It was off',
  filtered: 'Didn’t pass its conditions',
  error: 'Couldn’t check',
  baseline: 'First look',
};
const did = (r: AutomationRun): { words: string; tone: 'gold' | 'amb' | 'muted' } =>
  r.outcome && r.outcome !== 'ran'
    ? { words: REFUSED[r.outcome] ?? r.outcome, tone: 'muted' }
    : r.status === 'awaiting_approval'
      ? { words: 'Waiting for you', tone: 'amb' }
      : r.status === 'running' || r.status === 'queued'
        ? { words: 'Running now', tone: 'muted' }
        : r.status === 'failed'
          ? { words: 'Stopped by a problem', tone: 'muted' }
          : r.status === 'cancelled'
            ? { words: 'Stopped', tone: 'muted' }
            : { words: r.dryRun ? 'Practice' : 'Done', tone: 'muted' };

export function AutoList({ autos, who, open, onOpen, editing, onEdit, empty }: { autos: readonly Auto[]; who: boolean; open: Id | null; onOpen: (id: Id | null) => void; editing: Id | null; onEdit: (id: Id | null) => void; empty: string }): JSX.Element {
  return (
    <div className={p('gl')}>
      {autos.length === 0 ? <div className={p('gl-r muted')}>{empty}</div> : null}
      {autos.map((a) =>
        a.kind === 'shown' ? (
          <ShownRow key={a.id} job={a.job} who={who} open={open === a.id} onOpen={() => onOpen(open === a.id ? null : a.id)} />
        ) : editing === a.id ? (
          <div key={a.id} className={p('au-ed')}>
            <AutoForm auto={a} onClose={() => onEdit(null)} />
          </div>
        ) : (
          <AutoRow key={a.id} auto={a} who={who} open={open === a.id} onOpen={() => onOpen(open === a.id ? null : a.id)} onEdit={() => onEdit(a.id)} />
        ),
      )}
    </div>
  );
}

function useTitle(a: Ran): string {
  const state = useAppState();
  if (a.kind === 'sch') return routineTitle(a.routine);
  const t = a.trigger;
  const c = t.config;
  const when = eventWords(t, {
    app: state.connectors.find((x) => x.id === c.connectorId)?.label.split(' — ')[0],
    agent: typeof c.watchBotId === 'string' && c.watchBotId ? botById(state, c.watchBotId)?.name : undefined,
    github: state.triggerCatalog.find((e) => e.kind === t.kind)?.title,
  });
  return /^when\b/i.test(t.name) ? t.name : `When ${when}: ${low1(t.name)}`;
}

function AutoRow({ auto, who, open, onOpen, onEdit }: { auto: Ran; who: boolean; open: boolean; onOpen: () => void; onEdit: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const title = useTitle(auto);
  const it = auto.kind === 'sch' ? auto.routine : auto.trigger;
  const bot = botById(state, it.botId);
  const gone = !bot || bot.archived;
  const [log, setLog] = useState<AutomationRun[] | null>(null);
  const [turn, setTurn] = useState(0);
  const [issued, setIssued] = useState<{ url: string | null; secret: string | null } | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void (auto.kind === 'sch' ? actions.ask('routine.runs', { routineId: auto.id, limit: 5 }) : actions.ask('trigger.runs', { triggerId: auto.id, limit: 5 })).then((r) => live && setLog(r ?? []));
    return () => {
      live = false;
    };
  }, [actions, open, auto.kind, auto.id, turn, state.presence]);

  const last = log?.[0];
  const live = last ? did(last) : null;
  const next = gone
    ? 'Its agent was removed. Choose another'
    : bot.paused
      ? `${bot.name} is paused`
      : !it.enabled
        ? 'Off'
        : live && (live.tone === 'amb' || live.words === 'Running now')
          ? live.words
          : auto.kind === 'sch'
            ? auto.routine.nextRunAt
              ? `Next: ${soon(auto.routine.nextRunAt)}`
              : 'When you run it'
            : auto.trigger.nextCheckAt
              ? `Looks again ${soon(auto.trigger.nextCheckAt)}`
              : 'Next: the next time it happens';
  const words = auto.kind === 'sch' ? auto.routine.instructionMd : auto.trigger.instructionMd;

  const turnOn = (enabled: boolean): void => void (auto.kind === 'sch' ? actions.updateRoutine(auto.id, { enabled }) : actions.updateTrigger(auto.id, { enabled }));
  const run = async (): Promise<void> => {
    if (auto.kind === 'sch') {
      const out = await actions.ask('routine.run', { routineId: auto.id });
      if (out) actions.store.toast('info', `${bot?.name ?? 'The agent'} started it`, { label: 'See It', run: () => (out.workflowRunId ? canvasState.openWorkflowRun(out.workflowRunId) : actions.setView({ kind: 'run', runId: out.runId })) });
    } else {
      const out = await actions.testTrigger(auto.id);
      if (out) actions.store.toast(out.outcome === 'ran' ? 'info' : 'warn', out.message);
    }
    setTurn((n) => n + 1);
  };
  const remove = async (): Promise<void> => {
    if (auto.kind === 'sch') {
      const r = auto.routine;
      if (!(await actions.removeRoutine(r.id))) return;
      actions.store.toast('info', 'Automation deleted. Its receipts stay', {
        label: 'Undo',
        run: () => void actions.ask('routine.create', { botId: r.botId, name: r.name, instructionMd: r.instructionMd, scheduleCron: r.scheduleCron, toolAllowlist: r.toolAllowlist, postChannelId: r.postChannelId ?? null, ...(r.steps ? { steps: r.steps } : {}), ...(r.catchUp ? { catchUp: r.catchUp } : {}) }).then(async (made) => {
            if (made && !r.enabled) await actions.updateRoutine(made.id, { enabled: false });
            await actions.refreshRoutines();
          }),
      });
    } else if (await actions.removeTrigger(auto.id)) actions.store.toast('info', 'Automation deleted. Its receipts stay');
  };
  const [sure, setSure] = useState(false);
  const waits = next === 'Waiting for you';

  return (
    <div className={p('au', open && 'open', !it.enabled && 'off')}>
      <div className={p('gl-r')}>
        <button type="button" className={p('au-t')} aria-expanded={open} onClick={onOpen}>
          {who ? <BotSigil id={it.botId} name={bot?.name} size={28} /> : <G i="bolt" s={18} />}
          <span className={p('two grow')}>
            <span>{title}</span>
            <small className={p(gone || waits ? 'amb' : 'muted')}>
              {who && bot ? `${bot.name} · ` : ''}
              {next}
            </small>
          </span>
          <G i={open ? 'chevd2' : 'chev_r'} s={14} c="var(--t3)" />
        </button>
        <Toggle on={it.enabled} label={`${it.enabled ? 'Turn off' : 'Turn on'}: ${title}`} onChange={turnOn} />
      </div>
      {open ? (
        <div className={p('au-b')}>
          {issued ? <OnceOnly url={issued.url} secret={issued.secret} onDone={() => setIssued(null)} /> : null}
          <div className={p('au-l')}>
            <small className={p('muted')}>What it did</small>
            {log === null ? <p className={p('muted')}>Reading…</p> : null}
            {log?.length === 0 ? <p className={p('muted')}>It hasn’t run yet</p> : null}
            {log?.map((r, i) => {
              const d = did(r);
              return (
                <div key={r.runId ?? i} className={p('au-r')}>
                  {r.runId ? (
                    <button type="button" className={p('grow')} style={{ textAlign: 'left' }} onClick={() => actions.setView({ kind: 'run', runId: r.runId! })}>
                      {r.summary ?? up1(words.split('\n')[0]!.slice(0, 90))}
                    </button>
                  ) : (
                    <span className={p('grow')}>{r.summary ?? 'Nothing ran'}</span>
                  )}
                  <small className={p(d.tone)}>{d.words}</small>
                  <small className={p('muted num')}>{formatRelative(r.startedAt)}</small>
                </div>
              );
            })}
          </div>
          {auto.kind === 'ev' && auto.trigger.source === 'webhook' ? (
            <p className={p('muted')}>
              Its address was shown once, when it was made.{' '}
              <Link onClick={() => void actions.rotateTriggerUrl(auto.id).then((url) => url && setIssued({ url, secret: null }))}>Make a New One</Link>
            </p>
          ) : null}
          {auto.kind === 'ev' && auto.trigger.source === 'github' ? (
            <p className={p('muted')}>
              GitHub signs what it sends with a secret that was shown once.{' '}
              <Link onClick={() => void actions.rotateTriggerSecret(auto.id).then((secret) => secret && setIssued({ url: null, secret }))}>Make a New One</Link>
            </p>
          ) : null}
          <p className={p('muted')}>
            {auto.kind === 'ev' ? 'Nobody is there when this runs, so it reads and reports. It can’t pay, send or click for you' : asksFirst(words) ? 'This one asks you every time, because it sends or pays' : 'It does this on its own and leaves a receipt'}
          </p>
          {sure ? (
            <div className={p('row g8')}>
              <small className={p('grow')}>Delete it? {auto.kind === 'ev' ? 'Its address and conditions go too' : 'Its receipts stay'}</small>
              <Btn kind="ghost" onClick={() => setSure(false)}>
                Cancel
              </Btn>
              <Btn onClick={() => void remove()}>Delete</Btn>
            </div>
          ) : (
            <div className={p('row g8')}>
              <Btn kind="white" disabled={gone || bot.paused === true} onClick={() => void run()}>
                {auto.kind === 'sch' ? 'Run It Now' : 'Try It with a Sample'}
              </Btn>
              <Btn onClick={onEdit}>Edit</Btn>
              <Btn kind="ghost" onClick={() => (auto.kind === 'sch' ? canvasState.openRoutine(auto.id) : canvasState.openTrigger(auto.id))}>
                Steps and History
              </Btn>
              <span className={p('grow')} />
              <Btn kind="ghost" onClick={() => setSure(true)}>
                Delete
              </Btn>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** An address or a secret, on screen until it has been copied and never again. */
function OnceOnly({ url, secret, onDone }: { url: string | null; secret: string | null; onDone: () => void }): JSX.Element {
  const actions = useActions();
  const row = (name: string, value: string): JSX.Element => (
    <div className={p('row g8')}>
      <input className="os-once" readOnly aria-label={name} value={value} onFocus={(e) => e.currentTarget.select()} />
      <Btn onClick={() => void copyText(value).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? `${name} copied` : 'Couldn’t copy it. Select it and copy'))}>Copy</Btn>
    </div>
  );
  return (
    <div className={p('au-l')}>
      <small className={p('muted')}>Copy this now. It is shown only once</small>
      {url ? row('Web address', url) : null}
      {secret ? row('Secret', secret) : null}
      <div className={p('row g8')}>
        <span className={p('grow')} />
        <Btn onClick={onDone}>I’ve Copied It</Btn>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Making one, and changing one                                      */
/* ---------------------------------------------------------------- */

interface Draft {
  kind: 'sch' | 'ev';
  words: string;
  /** What to do, when a whole sentence was typed. */
  said: string;
  days: string;
  h: number;
  /** A schedule the two pickers can't say. Kept until one of them is touched. */
  cron: string | null;
  event: EventKey;
  config: Record<string, unknown>;
  botId: Id;
  signing: string;
  repo: string;
  login: string;
  filter: TriggerFilter;
  post: Id | null;
  perDay: number;
  perMinute: number;
  catchUp: CatchUpPolicy;
}

const CATCH_UP: ReadonlyArray<readonly [CatchUpPolicy, string]> = [
  ['ask', 'Ask Me'],
  ['once', 'Run It Once'],
  ['all', 'Run Every One It Missed'],
  ['skip', 'Skip It'],
];

function start(auto: Ran | null, botId: Id): Draft {
  const base: Draft = { kind: 'sch', words: '', said: '', days: 'weekday', h: 8, cron: null, event: 'folder', config: firstConfig('folder'), botId, signing: '', repo: '', login: '', filter: { match: 'all', conditions: [] }, post: null, perDay: TRIGGER_CAPS.perDay, perMinute: TRIGGER_CAPS.perMinute, catchUp: 'ask' };
  if (!auto) return base;
  if (auto.kind === 'sch') {
    const r = auto.routine;
    const at = readCron(r.scheduleCron);
    return { ...base, words: r.instructionMd, ...(at ?? {}), cron: at ? null : (r.scheduleCron ?? 'manual'), botId: r.botId, post: r.postChannelId ?? null, catchUp: r.catchUp ?? 'ask' };
  }
  const t = auto.trigger;
  return { ...base, kind: 'ev', words: t.instructionMd, event: keyOf(t), config: { ...t.config }, botId: t.botId, repo: t.repoFilter ?? '', login: t.actorLogin ?? '', filter: t.filter, post: t.postChannelId, perDay: t.maxPerDay, perMinute: t.maxPerMinute };
}

export function AutoForm({ auto = null, botId, onClose, onMade }: { auto?: Ran | null; botId?: Id | undefined; onClose: () => void; onMade?: (id: Id) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  const [d, setD] = useState<Draft>(() => start(auto, botId ?? bots[0]?.id ?? ''));
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ url: string | null; secret: string | null; id: Id } | null>(null);
  const [tables, setTables] = useState<Array<{ id: Id; name: string }>>([]);
  const [signedIn, setSignedIn] = useState(true);
  const [tools, setTools] = useState<Array<{ name: string }> | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const set = (x: Partial<Draft>): void => {
    setProblem(null);
    setD((was) => ({ ...was, ...x }));
  };
  const setC = (x: Record<string, unknown>): void => set({ config: { ...d.config, ...x } });
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    void actions.refreshTriggerCatalog();
    void actions.ask('table.list', {}).then((t) => setTables((t ?? []).map((x) => ({ id: x.id, name: x.name }))));
    void actions.triggerInboxStatus().then((s) => s && setSignedIn(s.signedIn));
  }, [actions]);
  const connectorId = String(d.config.connectorId ?? '');
  useEffect(() => {
    if (d.event !== 'connector' || !connectorId) return setTools(null);
    let live = true;
    void actions.connectorTools(connectorId).then((r) => live && setTools(r.tools));
    return () => {
      live = false;
    };
  }, [actions, d.event, connectorId]);

  const bot = botById(state, d.botId);
  const todo = (d.said || d.words).trim();
  const source = sourceOf(d.event);
  const when = d.kind === 'sch' ? (d.cron === 'manual' ? 'When you run it' : d.cron ? cronToEnglish(d.cron) : whenWords(d.days, d.h)) : `When ${low1([...EVENTS, ...state.triggerCatalog.map((e) => [`github:${e.kind}`, e.title] as const)].find(([k]) => k === d.event)?.[1] ?? 'it happens')}`;
  const fields = useMemo(() => {
    const s = d.kind === 'ev' ? sampleEvent(source, d.config) : null;
    return s ? fieldNames(s) : [];
  }, [d.kind, source, d.config]);
  const team = realChannels(state).filter((c) => c.memberBotIds.includes(d.botId));

  const save = async (): Promise<void> => {
    if (!todo) {
      setProblem('Say what should happen');
      return box.current?.focus();
    }
    if (!bot) return setProblem('Choose an agent');
    if (d.kind === 'ev') {
      try {
        if (source !== 'github') normaliseTriggerConfig(source, d.config);
        normaliseFilter(d.filter);
      } catch (err) {
        return setProblem(err instanceof Error ? err.message : String(err));
      }
      if (source === 'webhook' && !signedIn) return setProblem('Log in with Lobstack first. That’s where the address lives');
    }
    setBusy(true);
    try {
      const name = up1(todo.split('\n')[0]!.slice(0, 80));
      if (d.kind === 'sch') {
        const cron = d.cron === 'manual' ? null : (d.cron ?? cronOf(d.days, d.h));
        if (auto?.kind === 'sch') {
          const r = auto.routine;
          const same = r.instructionMd === todo;
          const saved = await actions.updateRoutine(r.id, { ...(same ? {} : { name, instructionMd: todo }), botId: d.botId, scheduleCron: cron, postChannelId: d.post, catchUp: d.catchUp, timezone: localTimeZone() });
          if (saved) onClose();
        } else {
          const made = await actions.createRoutine({ botId: d.botId, name, instructionMd: todo, scheduleCron: cron, enabled: true });
          if (!made.ok) return setProblem(made.message);
          if (d.post || d.catchUp !== 'ask') await actions.updateRoutine(made.routine.id, { postChannelId: d.post, catchUp: d.catchUp });
          if (auto) await actions.removeTrigger(auto.id);
          onMade?.(made.routine.id);
          onClose();
        }
        return;
      }
      /* What arrived goes after the person's own words, each part marked as somebody else's (core triggers.ts). */
      const text = source === 'github' || /\{\{/.test(todo) ? todo : `${todo}\n\n${defaultTemplate(source, d.config)}`;
      const common = { name, instructionMd: text, filter: d.filter, postChannelId: d.post, maxPerDay: d.perDay, maxPerMinute: d.perMinute, ...(d.signing.trim() ? { signingSecret: d.signing.trim() } : {}) };
      const where = source === 'github' ? { repoFilter: d.repo.trim() || null, actorLogin: d.login.trim() || null } : { config: d.config };
      if (auto?.kind === 'ev' && auto.trigger.source === source) {
        const t = auto.trigger;
        if (await actions.updateTrigger(t.id, { ...common, ...(t.instructionMd === todo ? { name: t.name, instructionMd: todo } : {}), ...where, botId: d.botId })) onClose();
        return;
      }
      const made = await actions.createTriggerChecked({ ...common, ...where, botId: d.botId, source, enabled: true, ...(source === 'github' ? { kind: d.event.slice(7) as Trigger['kind'], viaInbox: signedIn } : {}) });
      if (!made.ok) return setProblem(made.message);
      if (made.made.problem) actions.store.toast('warn', made.made.problem);
      if (auto) await (auto.kind === 'sch' ? actions.removeRoutine(auto.id) : actions.removeTrigger(auto.id));
      if (made.made.url || made.made.secret) return setIssued({ url: made.made.url, secret: made.made.secret || null, id: made.made.trigger.id });
      onMade?.(made.made.trigger.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  if (issued) {
    return (
      <div className={p('au-f')}>
        <OnceOnly
          url={issued.url}
          secret={issued.secret}
          onDone={() => {
            onMade?.(issued.id);
            onClose();
          }}
        />
      </div>
    );
  }

  const text = (name: string, value: string, onChange: (v: string) => void, placeholder = ''): JSX.Element => (
    <label className={p('fld')}>
      <span>{name}</span>
      <input value={value} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
  const every = (which: 'web' | 'connector'): JSX.Element => (
    <Pick
      label="How often it looks"
      value={String(d.config.everyMinutes ?? CHECK_EVERY[which].default)}
      options={[...new Set([5, 15, 30, 60, 240, 1440, Number(d.config.everyMinutes ?? CHECK_EVERY[which].default)])].filter((n) => n >= CHECK_EVERY[which].min && n <= CHECK_EVERY[which].max).sort((a, b) => a - b).map((n) => [String(n), n < 60 ? `Every ${n} Minutes` : n === 60 ? 'Every Hour' : n === 1440 ? 'Every Day' : `Every ${n / 60} Hours`] as const)}
      onPick={(v) => setC({ everyMinutes: Number(v) })}
    />
  );
  const CHANGE = [
    ['added', 'Is New'],
    ['changed', 'Changed'],
    ['both', 'Is New or Changed'],
  ] as const;

  /** What an event needs to know, in one row under it. */
  const about = ((): JSX.Element | null => {
    if (d.kind !== 'ev') return null;
    switch (source) {
      case 'folder':
        return (
          <>
            <div className={p('fld')}>
              <span>Which folder</span>
              <div className={p('au-w')}>
                <input className="os-grow" value={String(d.config.path ?? '')} placeholder="C:\Users\you\Downloads" aria-label="Which folder" spellCheck={false} onChange={(e) => setC({ path: e.target.value })} />
                <Btn onClick={() => void pickFolder().then((f) => f && setC({ path: f }))}>Choose…</Btn>
                <Pick label="When a file" value={String(d.config.change ?? 'both') as 'both'} options={CHANGE} onPick={(change) => setC({ change })} />
              </div>
            </div>
            {text('Only files like', String(d.config.glob ?? '**/*'), (glob) => setC({ glob }), '*.pdf')}
          </>
        );
      case 'table':
        return (
          <div className={p('fld')}>
            <span>Which table</span>
            <div className={p('au-w')}>
              <Pick label="Which table" value={String(d.config.tableId ?? '')} options={[['', tables.length > 0 ? 'Choose a Table' : 'No Tables Yet'] as const, ...tables.map((t) => [t.id, t.name] as const)]} onPick={(tableId) => setC({ tableId })} />
              <Pick label="When a row" value={String(d.config.change ?? 'added') as 'added'} options={CHANGE} onPick={(change) => setC({ change })} />
            </div>
          </div>
        );
      case 'web':
        return (
          <div className={p('fld')}>
            <span>Which page</span>
            <div className={p('au-w')}>
              <input className="os-grow" value={String(d.config.url ?? '')} placeholder="https://example.com/pricing" aria-label="Which page" spellCheck={false} onChange={(e) => setC({ url: e.target.value })} />
              {every('web')}
            </div>
          </div>
        );
      case 'connector':
        return (
          <div className={p('fld')}>
            <span>Which app, and what to look at</span>
            <div className={p('au-w')}>
              <Pick label="Which app" value={connectorId} options={[['', state.connectors.length > 0 ? 'Choose an App' : 'No Apps Yet'] as const, ...state.connectors.map((c) => [c.id, c.label] as const)]} onPick={(id) => setC({ connectorId: id, tool: '' })} />
              {connectorId ? (
                <Pick label="What to look at" value={String(d.config.tool ?? '')} options={[['', tools === null ? 'Asking the App…' : tools.length === 0 ? 'Nothing It Can Look Up' : 'Choose What to Look At'] as const, ...(tools ?? []).map((t) => [t.name, up1(t.name.replace(/[_-]+/g, ' '))] as const)]} onPick={(tool) => setC({ tool })} />
              ) : null}
              {every('connector')}
            </div>
          </div>
        );
      case 'app':
        return d.config.event === 'spend_over' ? (
          text('Dollars in a day', String(d.config.dollars ?? 5), (v) => setC({ dollars: Number(v.replace(/[^\d.]/g, '')) || 0 }))
        ) : (
          <div className={p('fld')}>
            <span>Whose</span>
            <div className={p('au-w')}>
              <Pick label="Whose" value={String(d.config.watchBotId ?? '')} options={[['', 'Any Agent'] as const, ...bots.map((b) => [b.id, b.name] as const)]} onPick={(v) => setC({ watchBotId: v || null })} />
              {d.config.event === 'approval_waiting' ? <Pick label="How long" value={String(d.config.minutes ?? 15)} options={[5, 15, 30, 60, 240].map((n) => [String(n), n < 60 ? `After ${n} Minutes` : n === 60 ? 'After an Hour' : `After ${n / 60} Hours`] as const)} onPick={(v) => setC({ minutes: Number(v) })} /> : null}
            </div>
          </div>
        );
      case 'webhook':
        return (
          <div className={p('fld')}>
            <span>Check who sent it</span>
            <div className={p('au-w')}>
              <Pick
                label="Check who sent it"
                value={String(d.config.signature ?? 'none')}
                options={[
                  ['none', 'Don’t Check'],
                  ['github', 'GitHub'],
                  ['stripe', 'Stripe'],
                  ['lobstack', 'Lobstack Console'],
                ]}
                onPick={(signature) => setC({ signature })}
              />
              {d.config.signature && d.config.signature !== 'none' ? <input className="os-grow" type="password" aria-label="Its signing secret" placeholder="Its signing secret" autoComplete="off" value={d.signing} onChange={(e) => set({ signing: e.target.value })} /> : null}
            </div>
          </div>
        );
      case 'github':
        return (
          <>
            {text('Which repository', d.repo, (repo) => set({ repo }), 'owner/name. Empty: any')}
            {text('About which GitHub login', d.login, (login) => set({ login }), 'yours')}
          </>
        );
    }
  })();

  const conditions = (c: TriggerCondition[]): void => set({ filter: { ...d.filter, conditions: c } });

  return (
    <form
      className={p('au-f')}
      id="au-f"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <label className={p('fld')}>
        <span>What should happen</span>
        <input
          ref={box}
          id="au-do2"
          value={d.words}
          placeholder="Sum up my email, or say it all: Every Friday at 4, list what’s still open"
          autoComplete="off"
          onChange={(e) => {
            const words = e.target.value;
            const r = d.kind === 'sch' || !auto ? readWords(words) : null;
            set({ words, said: r?.do ?? '', ...(r ? { kind: 'sch' as const, days: r.days, h: r.h, cron: null } : {}) });
          }}
        />
      </label>
      <div className={p('fld')}>
        <span>When</span>
        <div className={p('au-w')}>
          <span className={p('cx-seg')}>
            {(
              [
                ['sch', 'On a Schedule'],
                ['ev', 'When Something Happens'],
              ] as const
            ).map(([k, name]) => (
              <button key={k} type="button" className={p(d.kind === k && 'on')} aria-pressed={d.kind === k} onClick={() => set({ kind: k })}>
                {name}
              </button>
            ))}
          </span>
          {d.kind === 'sch' ? (
            <>
              <Pick
                label="Which days"
                value={d.cron ?? d.days}
                options={[...DAYS.map(([id, name]) => [id, name] as const), ['manual', 'Only When I Run It'] as const, ...(d.cron && d.cron !== 'manual' ? [[d.cron, cronToEnglish(d.cron)] as const] : [])]}
                onPick={(v) => set(DAYS.some(([id]) => id === v) ? { days: v, cron: null } : { cron: v })}
              />
              {d.cron ? null : <Pick label="Time" value={String(d.h)} options={TIMES} onPick={(v) => set({ h: Number(v) })} />}
            </>
          ) : (
            <Pick
              label="What happens"
              value={d.event}
              options={[...EVENTS, ...state.triggerCatalog.map((e) => [`github:${e.kind}`, `${e.title}, on GitHub`] as const)]}
              onPick={(event) => set({ event, config: firstConfig(event) })}
            />
          )}
        </div>
      </div>
      {about}
      <div className={p('fld')}>
        <span>Who does it</span>
        <div>
          <Pick label="Agent" value={d.botId} options={bots.map((b) => [b.id, b.name] as const)} onPick={(id) => set({ botId: id, post: null })} />
        </div>
      </div>
      {more ? (
        <>
          <div className={p('fld')}>
            <span>Where it tells you</span>
            <div>
              <Pick label="Where it tells you" value={d.post ?? ''} options={[['', `In ${bot?.name ?? 'its'}’s Own Chat`] as const, ...team.map((c) => [c.id, displayChannelName(c.name)] as const)]} onPick={(v) => set({ post: v || null })} />
            </div>
          </div>
          {d.kind === 'sch' ? (
            <div className={p('fld')}>
              <span>If this computer was off</span>
              <div>
                <Pick label="If this computer was off" value={d.catchUp} options={CATCH_UP} onPick={(catchUp) => set({ catchUp })} />
              </div>
            </div>
          ) : (
            <>
              <div className={p('fld')}>
                <span>Only when</span>
                {d.filter.conditions.map((c, i) => (
                  <div key={i} className={p('au-w')}>
                    <Pick label="Which part" value={c.field} options={[...new Set([c.field, ...fields])].map((f) => [f, f] as const)} onPick={(field) => conditions(d.filter.conditions.map((x, j) => (j === i ? { ...x, field } : x)))} />
                    <Pick label="How" value={c.op} options={Object.entries(FILTER_OP_WORDS).map(([k, w]) => [k as TriggerCondition['op'], up1(w)] as const)} onPick={(op) => conditions(d.filter.conditions.map((x, j) => (j === i ? { ...x, op } : x)))} />
                    {c.op === 'exists' ? null : <input className="os-grow" aria-label="Value" value={c.value ?? ''} onChange={(e) => conditions(d.filter.conditions.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />}
                    <Btn kind="ghost icon" aria-label="Remove this" onClick={() => conditions(d.filter.conditions.filter((_, j) => j !== i))}>
                      <G i="x" s={14} />
                    </Btn>
                  </div>
                ))}
                <div className={p('row g8')}>
                  {d.filter.conditions.length < 10 ? <Btn onClick={() => conditions([...d.filter.conditions, { field: fields[0] ?? 'summary', op: 'contains', value: '' }])}>Add a Condition</Btn> : null}
                  {d.filter.conditions.length > 1 ? (
                    <Pick
                      label="Which must be true"
                      value={d.filter.match}
                      options={[
                        ['all', 'All of These'],
                        ['any', 'Any of These'],
                      ]}
                      onPick={(match) => set({ filter: { ...d.filter, match } })}
                    />
                  ) : null}
                </div>
              </div>
              <div className={p('fld')}>
                <span>At most</span>
                <div className={p('au-w')}>
                  <Pick label="At most in a day" value={String(d.perDay)} options={[...new Set([1, 5, 10, 25, 50, 100, TRIGGER_CAPS.perDay, d.perDay])].filter((n) => n <= TRIGGER_CAPS.perDay).sort((a, b) => a - b).map((n) => [String(n), `${n} a Day`] as const)} onPick={(v) => set({ perDay: Number(v) })} />
                  <Pick label="At most in a minute" value={String(d.perMinute)} options={[...new Set([1, 2, 5, TRIGGER_CAPS.perMinute, d.perMinute])].filter((n) => n <= TRIGGER_CAPS.perMinute).sort((a, b) => a - b).map((n) => [String(n), `${n} a Minute`] as const)} onPick={(v) => set({ perMinute: Number(v) })} />
                </div>
              </div>
            </>
          )}
        </>
      ) : null}
      <p className={p('muted')} id="au-say">
        {when}, {bot?.name ?? 'an agent'} will {todo ? <b>{low1(todo.split('\n')[0]!)}</b> : '…'}. {d.kind === 'ev' ? 'Nobody is there to say yes, so it reads and reports' : asksFirst(todo) ? 'It sends or pays, so it asks you every time' : 'It works on its own and leaves a receipt'}
      </p>
      <div className={p('row g8')}>
        {problem ? (
          <small className={p('amb')} role="alert">
            {problem}
          </small>
        ) : (
          <Link onClick={() => setMore(!more)}>{more ? 'Fewer Options' : 'More Options'}</Link>
        )}
        <span className={p('grow')} />
        <Btn onClick={onClose}>Cancel</Btn>
        <button type="submit" className={p('btn white')} disabled={busy}>
          {auto ? 'Save' : 'Turn On'}
        </button>
      </div>
    </form>
  );
}

/** The page of every agent's automations. */
export function AutosPage({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const autos = useAutos();
  const [making, setMaking] = useState(false);
  const [open, setOpen] = useState<Id | null>(null);
  const [editing, setEditing] = useState<Id | null>(null);
  const made = autoToOpen.use();
  useEffect(() => {
    if (!made) return;
    setOpen(made);
    autoToOpen.done();
  }, [made]);
  return (
    <>
      <Head title="Automations" sub="Work that runs on its own, inside your rules">
        <span style={{ marginLeft: 'auto' }} className={p('row g8')}>
          <Btn onClick={() => openTool('showonce')}>Show It Once</Btn>
          <Btn
            kind="white"
            onClick={() => {
              setEditing(null);
              setMaking(!making);
            }}
          >
            New Automation
          </Btn>
        </span>
      </Head>
      <Body front={front} className="scroll ag-pg">
        <div className={p('ag-in')}>
          {state.issuedUrls.map((i) => (
            <div key={i.triggerId} className={p('gl au-ed')}>
              <div className={p('au-f')}>
                <p className={p('muted')}>An agent set up “{i.name}”. It was never told this address</p>
                <OnceOnly url={i.url} secret={null} onDone={() => actions.dismissIssued(i.triggerId)} />
              </div>
            </div>
          ))}
          {making ? (
            <div className={p('gl au-ed')}>
              <AutoForm onClose={() => setMaking(false)} onMade={setOpen} />
            </div>
          ) : null}
          <AutoList
            autos={autos}
            who
            open={open}
            onOpen={setOpen}
            editing={editing}
            onEdit={(id) => {
              setMaking(false);
              setEditing(id);
            }}
            empty="No automations yet"
          />
        </div>
      </Body>
    </>
  );
}
