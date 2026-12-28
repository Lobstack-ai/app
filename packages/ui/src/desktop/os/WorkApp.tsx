import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { type Bot, type LedgerSummary, type MachineLoad, type MachineProgram, type MachineStorage, type SpendSummary, type TrashItem } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { formatCents } from '../../lib/format.js';
import { useThinksWith } from '../lob/thinksWith.js';
import { doing, jobsNow, useOverview } from '../agentsNow.js';
import { pauseEveryone } from '../pause.js';
import { BrandTile, hasBrand } from '../Brand.js';
import { filesAt, filesChanged } from '../filesAt.js';
import { AppIcon, G, p } from '../p.js';
import { Body, Btn, Head, Link, Nothing } from '../parts.js';

/** Work: what agents and apps are doing, and what they use. */

type Tab = 'agents' | 'apps' | 'perf' | 'store' | 'costs';
const TABS: ReadonlyArray<readonly [Tab, string]> = [
  ['agents', 'Agents'],
  ['apps', 'Apps and Processes'],
  ['perf', 'Performance'],
  ['store', 'Storage'],
  ['costs', 'Costs'],
];
let tab: Tab = 'agents';
const heard = new Set<() => void>();
/** Settings opens Work on one of these: "See Performance", "See Storage". */
export const workTab = {
  go: (t: Tab): void => {
    tab = t;
    heard.forEach((h) => h());
  },
  hear: (h: () => void): (() => void) => {
    heard.add(h);
    return () => heard.delete(h);
  },
};

const GB = 1e9;
const gb = (n: number): string => `${(n / GB).toFixed(1)} GB`;
const pct = (n: number): string => `${Math.round(n)}%`;
const rate = (n: number): string => `${(n / 1e6).toFixed(1)} MB/s`;
const bytes = (n: number): string => (n >= GB ? gb(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** What the computer is doing, read again while someone looks, with the last minute kept. */
type Key = 'cpu' | 'mem' | 'gpu' | 'disk' | 'net';
const KEYS: readonly Key[] = ['cpu', 'mem', 'gpu', 'disk', 'net'];
const past: Record<Key, number[]> = { cpu: [], mem: [], gpu: [], disk: [], net: [] };
const valueOf = (l: MachineLoad, k: Key): number | null => (k === 'cpu' ? l.cpu.percent : k === 'mem' ? l.memory.used : k === 'gpu' ? (l.gpu?.percent ?? null) : k === 'disk' ? (l.disk ? l.disk.read + l.disk.write : null) : l.net ? l.net.up + l.net.down : null);
const SAMPLES = 41;

function useLoad(on: boolean): { load: MachineLoad | null; gone: boolean } {
  const actions = useActions();
  const [load, setLoad] = useState<MachineLoad | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async (): Promise<void> => {
      const got = document.hidden ? null : await actions.transport.request('machine.load', {}).catch(() => 'no' as const);
      if (!live) return;
      if (got === 'no') setGone(true);
      else if (got) {
        setGone(false);
        setLoad(got);
        for (const k of KEYS) {
          past[k].push(valueOf(got, k) ?? 0);
          if (past[k].length > SAMPLES) past[k].shift();
        }
      }
      timer = setTimeout(() => void read(), 1500);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [actions, on]);
  return { load, gone };
}

export function WorkApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const at = useSyncExternalStore(workTab.hear, () => tab);
  const [name, setName] = useState('This Computer');
  const bots = state.bots.filter((b) => !b.archived);
  const allPaused = bots.length > 0 && (state.agentsPaused || bots.every((b) => b.paused));
  const { load, gone } = useLoad(at === 'agents' || at === 'apps' || at === 'perf');
  const [busy, setBusy] = useState(false);

  /* Asked for a cost from Settings or an agent's page. */
  const kind = state.view.kind;
  useEffect(() => {
    if (kind === 'spend' || kind === 'runs' || kind === 'performance' || kind === 'jobs') workTab.go('costs');
  }, [kind]);
  useEffect(() => void actions.ask('devices.list', {}).then((d) => setName(d?.devices.find((x) => x.current)?.name ?? 'This Computer')), [actions]);

  const pauseAll = async (): Promise<void> => {
    setBusy(true);
    /* Resuming everyone also lets go of the ones paused one at a time. */
    if (allPaused) await Promise.all(bots.filter((b) => b.paused).map((b) => actions.updateBot(b.id, { paused: false })));
    await pauseEveryone(actions, !allPaused);
    setBusy(false);
  };

  return (
    <div className={p('wfull')}>
      <Head bare title="Work" sub="What agents and apps are doing, and what they use">
        <Btn id="w-pause" style={{ marginLeft: 'auto' }} disabled={busy || bots.length === 0} onClick={() => void pauseAll()}>
          {allPaused ? 'Resume Agents' : 'Pause All Agents'}
        </Btn>
      </Head>
      <div className={p('wk-tabs')} role="tablist" aria-label="Work">
        {TABS.map(([id, words]) => (
          <button key={id} type="button" role="tab" aria-selected={at === id} className={p(at === id && 'on')} onClick={() => workTab.go(id)}>
            {words}
          </button>
        ))}
        <span className={p('grow')} />
        <button type="button" className={p('link sm')} onClick={() => actions.store.set({ settings: { section: 'general', anchor: 'about' } })}>
          {name} · See Specs
        </button>
      </div>
      {at === 'agents' ? (
        <Agents front={front} bots={bots} load={load} />
      ) : at === 'costs' ? (
        <Costs front={front} />
      ) : at === 'store' ? (
        <Storage front={front} />
      ) : gone ? (
        <Body front={front}>
          <Nothing i="cpu" title="Only at This Computer">
            What runs here, and what it uses, shows to the person who owns this computer
          </Nothing>
        </Body>
      ) : load === null ? (
        <Body front={front} className="scroll pad20">
          <p className={p('muted')}>Looking at what is running…</p>
        </Body>
      ) : at === 'apps' ? (
        <Programs front={front} load={load} bots={bots} />
      ) : (
        <Performance load={load} />
      )}
    </div>
  );
}

/** Pause one agent, or resume it. Resuming one while everyone is paused leaves the others paused, each on its own. */
function usePause(): (b: Bot) => void {
  const actions = useActions();
  return (b) => {
    const { agentsPaused, bots } = actions.store.getSnapshot();
    if (agentsPaused) {
      const others = bots.filter((x) => !x.archived && x.id !== b.id && !x.paused);
      return void Promise.all([...others.map((x) => actions.updateBot(x.id, { paused: true })), ...(b.paused ? [actions.updateBot(b.id, { paused: false })] : [])])
        .then(() => actions.transport.request('agents.pause', { on: false }))
        .then(({ on }) => {
          actions.store.set({ agentsPaused: on });
          actions.store.toast('info', `${b.name} is back at work`);
        }, (err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : String(err)));
    }
    void actions.updateBot(b.id, { paused: !b.paused }).then(() => actions.store.toast('info', b.paused ? `${b.name} is back at work` : `${b.name} is paused. It takes no job until you resume it`, { label: 'Undo', run: () => void actions.updateBot(b.id, { paused: b.paused === true }) }));
  };
}

/* ── Agents ── */

function Agents({ front, bots, load }: { front: boolean; bots: readonly Bot[]; load: MachineLoad | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const thinks = useThinksWith();
  const overview = useOverview();
  const pause = usePause();
  const [today, setToday] = useState<LedgerSummary | null>(null);
  const waiting = totalPending(state) + useDelegatedWaiting().length;
  const running = overview?.working ?? [];
  const jobs = useMemo(() => jobsNow(running), [running]);
  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), limit: 500 }).then((l) => live && l && setToday(l));
    return () => {
      live = false;
    };
  }, [actions, overview]);
  if (bots.length === 0)
    return (
      <Body front={front}>
        <Nothing i="bolt" title="No Agents Yet">
          Work shows what each agent is doing. Make one in Agents first
        </Nothing>
      </Body>
    );
  const still = (b: Bot): boolean => state.agentsPaused || b.paused === true;
  const cost = (id: string): number => (today?.runs ?? []).filter((r) => r.botId === id).reduce((n, r) => n + r.costUsd, 0);
  const models = load?.programs.filter((x) => x.kind === 'model').reduce((n, x) => n + x.memory, 0) ?? 0;
  return (
    <>
      <div className={p('wstats')}>
        <div>
          <small>Agents</small>
          <b className={p('num')}>{bots.length}</b>
          <small>{waiting === 0 ? 'Nothing needs you' : waiting === 1 ? '1 approval' : `${waiting} approvals`}</small>
        </div>
        <div>
          <small>Cost today</small>
          <b className={p('num')}>{overview ? formatCents(overview.spendTodayUsd) : '…'}</b>
          <small>Local work is free</small>
        </div>
        <div>
          <small>Model memory</small>
          <b className={p('num')}>{load ? `${Math.round(models / GB)} GB` : '…'}</b>
          <small>{load ? `of ${Math.round(load.memory.total / GB)} GB on this computer` : 'on this computer'}</small>
        </div>
        <div>
          <small>Receipts today</small>
          <b className={p('num')}>{today?.totalRuns ?? '…'}</b>
          <small>kept on this computer</small>
        </div>
      </div>
      <Body front={front}>
        <table className={p('wt')}>
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Doing Now</th>
              <th scope="col">Model</th>
              <th scope="col" className={p('r')}>
                Cost Today
              </th>
              <th scope="col">
                <span className="sr-only">Pause or open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {bots.map((b) => {
              const now = doing(state, b, jobs.get(b.id));
              const run = running.find((r) => r.run.botId === b.id);
              return (
                <tr key={b.id}>
                  <td>
                    <span className={p('row g8')}>
                      <BotSigil id={b.id} name={b.name} size={26} state={now.dot} />
                      {b.name}
                    </span>
                  </td>
                  <td className={p('muted clip')}>{now.words}</td>
                  <td className={p('muted')}>{thinks(b)}</td>
                  <td className={p('r num')}>{today ? formatCents(cost(b.id)) : '…'}</td>
                  <td className={p('r')}>
                    <Btn kind="ghost icon" aria-label={`${still(b) ? 'Resume' : 'Pause'} ${b.name}`} title={still(b) ? 'Resume' : 'Pause'} onClick={() => pause(b)}>
                      {still(b) ? <G i="play" s={16} /> : <G d="M8 6v12M16 6v12" s={16} />}
                    </Btn>
                    <Btn kind="ghost icon" aria-label={`Open ${b.name}`} title="Open" onClick={() => (run ? void actions.openThread(run.run.threadId) : void actions.openBot(b.id))}>
                      <G i="chev_r" s={16} />
                    </Btn>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Body>
    </>
  );
}

/* ── Apps and Processes ── */

const KIND: Record<MachineProgram['kind'], string> = { app: 'App', model: 'Local model', lobstack: 'LobstackOS', system: 'This computer' };
const slug = (name: string): string => name.replace(/^(google|microsoft|mozilla)\s+/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
export function ProgramIcon({ it, size }: { it: MachineProgram; size: number }): JSX.Element {
  if (it.kind === 'lobstack') return <AppIcon src="/desktop/lobstack.webp" size={size} radius={6} />;
  const k = [slug(it.name), it.name.replace(/[^a-z0-9]/gi, '').toLowerCase()].find(hasBrand);
  if (k) return <BrandTile k={k} size={size} />;
  return (
    <span className={p('sico sm')}>
      <G i={it.kind === 'model' ? 'cpu' : it.kind === 'app' ? 'apps' : 'lock'} s={14} />
    </span>
  );
}
type Sort = 'name' | 'cpu' | 'mem' | 'gpu' | 'disk';
const SORTS: ReadonlyArray<readonly [Sort, string]> = [
  ['cpu', 'Processor'],
  ['mem', 'Memory'],
  ['gpu', 'Graphics'],
  ['disk', 'Disk'],
];
const by = (x: MachineProgram, s: Sort): number => (s === 'cpu' ? x.cpu : s === 'mem' ? x.memory : s === 'gpu' ? (x.gpu ?? -1) : s === 'disk' ? (x.disk ?? -1) : 0);
const heat = (v: number): string => (v > 30 ? 'hot' : v > 10 ? 'warm' : '');

function Programs({ front, load, bots }: { front: boolean; load: MachineLoad; bots: readonly Bot[] }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { agentsPaused } = useAppState();
  const still = (b: Bot): boolean => agentsPaused || b.paused === true;
  const pause = usePause();
  const overview = useOverview();
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const [sort, setSort] = useState<Sort>('cpu');
  const [ending, setEnding] = useState<string | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const rows = load.programs.filter((x) => !gone.has(x.name)).sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : by(b, sort) - by(a, sort)));
  const head = (id: Sort, words: string, right = true): JSX.Element => (
    <th scope="col" className={p(right && 'r')} aria-sort={sort === id ? (id === 'name' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className={p('wk-sort', sort === id && 'on')} onClick={() => setSort(id)}>
        {words}
        {sort === id ? <G i="chevd2" s={12} /> : null}
      </button>
    </th>
  );
  const end = async (x: MachineProgram): Promise<void> => {
    setEnding(null);
    const got = await actions.ask('machine.end', { name: x.name });
    if (!got) return;
    setGone(new Set([...gone, x.name]));
    setTimeout(() => setGone((g) => new Set([...g].filter((n) => n !== x.name))), 6000);
    actions.store.toast('info', `${x.name} ended`);
  };
  const unload = async (x: MachineProgram): Promise<void> => {
    const got = await actions.ask('local.stop', {});
    if (got) actions.store.toast('info', `${x.name} unloaded. ${gb(x.memory)} of memory free`);
  };
  return (
    <>
      <Body front={front}>
        <table className={p('wt wk-t')}>
          <thead>
            <tr>
              {head('name', 'Name', false)}
              <th scope="col">Kind</th>
              {SORTS.map(([id, words]) => (
                <Heads key={id}>{head(id, words)}</Heads>
              ))}
              <th scope="col">
                <span className="sr-only">Pause or end</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {bots
              .filter((b) => still(b) || state.presence[b.id]?.state === 'working')
              .map((b) => (
                <tr key={b.id} className={p(still(b) && 'paused')}>
                  <td>
                    <span className={p('row g8')}>
                      <BotSigil id={b.id} name={b.name} size={24} />
                      <span className={p('two')}>
                        <span>{b.name}</span>
                        <small>{doing(state, b, jobs.get(b.id)).words}</small>
                      </span>
                    </span>
                  </td>
                  <td className={p('muted')}>Agent</td>
                  <td className={p('r muted')} colSpan={4}>
                    Counted in Lobstack
                  </td>
                  <td className={p('r')}>
                    <Btn kind="ghost sm" onClick={() => pause(b)}>
                      {still(b) ? 'Resume' : 'Pause'}
                    </Btn>
                  </td>
                </tr>
              ))}
            {rows.map((x) => (
              <tr key={x.name}>
                <td>
                  <span className={p('row g8')}>
                    <ProgramIcon it={x} size={24} />
                    <span className={p('two')}>
                      <span>{x.name}</span>
                      <small>{x.pids.length > 1 ? `${x.pids.length} parts` : x.kind === 'lobstack' ? 'Runs agents, rules, approvals and receipts' : ''}</small>
                    </span>
                  </span>
                </td>
                <td className={p('muted')}>{KIND[x.kind]}</td>
                <td className={p('r num', heat(x.cpu))}>{pct(x.cpu)}</td>
                <td className={p('r num')}>{gb(x.memory)}</td>
                <td className={p('r num', x.gpu !== null && heat(x.gpu))}>{x.gpu === null ? '' : pct(x.gpu)}</td>
                <td className={p('r num')}>{x.disk === null ? '' : rate(x.disk)}</td>
                <td className={p('r')}>
                  {x.kind === 'model' ? (
                    <Btn kind="ghost sm" onClick={() => void unload(x)}>
                      Unload
                    </Btn>
                  ) : x.kind !== 'app' ? (
                    <small className={p('muted')}>Needed</small>
                  ) : ending === x.name ? (
                    <span className={p('row g4')}>
                      <small className={p('muted')}>Unsaved work is lost</small>
                      <Btn kind="sm" onClick={() => void end(x)}>
                        End
                      </Btn>
                      <Btn kind="ghost sm" autoFocus onClick={() => setEnding(null)}>
                        Keep
                      </Btn>
                    </span>
                  ) : (
                    <Btn kind="ghost sm" onClick={() => setEnding(x.name)}>
                      End Task
                    </Btn>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Body>
      <p className={p('muted sm wk-note')}>Pausing an agent stops its job where it is. LobstackOS’s own parts can’t be ended, and what a program hadn’t saved is lost when you end it</p>
    </>
  );
}
const Heads = ({ children }: { children: JSX.Element }): JSX.Element => children;

/* ── Performance ── */

export function points(list: readonly number[], max: number, w: number, h: number): string {
  const from = SAMPLES - list.length;
  return list.map((v, i) => `${(((from + i) / (SAMPLES - 1)) * w).toFixed(1)},${(h - Math.min(1, max > 0 ? v / max : 0) * (h - 2) - 1).toFixed(1)}`).join(' ');
}
function Spark({ list, max, w, h, big = false }: { list: readonly number[]; max: number; w: number; h: number; big?: boolean }): JSX.Element {
  const pts = points(list, max, w, h);
  const first = ((SAMPLES - list.length) / (SAMPLES - 1)) * w;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={p(big && 'wk-big')} aria-hidden="true">
      {big ? [0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} className={p('wk-grid')} />) : null}
      <polygon points={`${first},${h} ${pts} ${w},${h}`} className={p('wk-fill')} />
      <polyline points={pts} className={p('wk-line')} />
    </svg>
  );
}
const upFor = (s: number): string => {
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const n = (k: number, w: string): string => `${k} ${w}${k === 1 ? '' : 's'}`;
  return d > 0 ? `${n(d, 'day')}, ${n(h, 'hour')}` : h > 0 ? `${n(h, 'hour')}, ${n(m, 'minute')}` : n(m, 'minute');
};

function Performance({ load }: { load: MachineLoad }): JSX.Element {
  const [at, setAt] = useState<Key>('cpu');
  const top = (k: Key): number => (k === 'cpu' || k === 'gpu' ? 100 : k === 'mem' ? load.memory.total : Math.max(k === 'disk' ? 50e6 : 5e6, ...past[k]) * 1.1);
  const words: Record<Key, { name: string; sub: string } | null> = {
    cpu: { name: 'Processor', sub: load.cpu.model },
    mem: { name: 'Memory', sub: `${Math.round(load.memory.total / GB)} GB` },
    gpu: load.gpu ? { name: 'Graphics', sub: load.gpu.name } : null,
    disk: load.disk ? { name: 'Disk', sub: `${Math.round(load.disk.total / GB)} GB` } : null,
    net: load.net ? { name: 'Network', sub: load.net.name ?? 'Connected' } : null,
  };
  const say = (k: Key): string => {
    const v = valueOf(load, k) ?? 0;
    return k === 'cpu' || k === 'gpu' ? pct(v) : k === 'mem' ? gb(v) : rate(v);
  };
  const k = words[at] ? at : 'cpu';
  const it = words[k]!;
  const models = load.programs.filter((x) => x.kind === 'model');
  const facts: ReadonlyArray<readonly [string, string]> =
    k === 'cpu'
      ? [...(load.cpu.ghz ? ([['Speed', `${load.cpu.ghz.toFixed(1)} GHz`]] as const) : []), ['Threads', String(load.cpu.threads)], ['Up for', upFor(load.upFor)]]
      : k === 'mem'
        ? [['Used by models', gb(models.reduce((n, x) => n + x.memory, 0))], ['Free', gb(load.memory.total - load.memory.used)]]
        : k === 'gpu'
          ? [['Used by', models[0]?.name ? `${models[0].name} mostly` : 'Drawing the screen']]
          : k === 'disk'
            ? [['Free', `${Math.round(load.disk!.free / GB)} GB of ${Math.round(load.disk!.total / GB)} GB`], ['Read', rate(load.disk!.read)], ['Write', rate(load.disk!.write)]]
            : [['Network', load.net!.name ?? 'Connected'], ['Sending', rate(load.net!.up)], ['Receiving', rate(load.net!.down)]];
  const sort: Sort | null = k === 'net' ? null : k;
  const most = sort ? [...load.programs].sort((a, b) => by(b, sort) - by(a, sort)).filter((x) => by(x, sort) >= 0).slice(0, 4) : [];
  return (
    <div className={p('wk-perf')}>
      <div className={p('wk-pl')}>
        {KEYS.map((id) =>
          words[id] ? (
            <button key={id} type="button" className={p('wk-pi', k === id && 'on')} aria-pressed={k === id} onClick={() => setAt(id)}>
              <Spark list={past[id]} max={top(id)} w={72} h={32} />
              <span className={p('two grow')}>
                <span>{words[id]!.name}</span>
                <small className={p('num')}>
                  {say(id)}
                  {id === 'mem' ? ` of ${Math.round(load.memory.total / GB)} GB` : ''}
                </small>
              </span>
            </button>
          ) : null,
        )}
      </div>
      <div className={p('wk-pm')}>
        <div className={p('row')}>
          <span className={p('two grow')}>
            <b style={{ fontSize: 20, fontWeight: 500 }}>{it.name}</b>
            <small className={p('muted')}>{it.sub}</small>
          </span>
          <b className={p('num')} style={{ fontSize: 28, fontWeight: 500 }}>
            {say(k)}
          </b>
        </div>
        <div className={p('wk-chart')} role="img" aria-label={`${it.name} over the last minute, now ${say(k)}`}>
          <Spark list={past[k]} max={top(k)} w={640} h={200} big />
          <div className={p('row wk-axis')}>
            <small>60 seconds ago</small>
            <span className={p('grow')} />
            <small>Now</small>
          </div>
        </div>
        <div className={p('wk-facts')}>
          {facts.map(([a, b]) => (
            <div key={a}>
              <small className={p('muted')}>{a}</small>
              <span className={p('num')}>{b}</span>
            </div>
          ))}
        </div>
        {most.length > 0 ? <div className={p('sh3')}>Using the Most {it.name}</div> : null}
        {most.map((x) => {
          const v = by(x, sort!);
          const share = k === 'mem' ? v / load.memory.total : k === 'disk' ? v / Math.max(1, top('disk')) : v / 100;
          return (
            <div key={x.name} className={p('wk-top')}>
              <ProgramIcon it={x} size={22} />
              <span className={p('grow')}>{x.name}</span>
              <span className={p('wk-bar')}>
                <i style={{ width: `${Math.min(100, share * 100)}%` }} />
              </span>
              <span className={p('num muted')} style={{ width: 76, textAlign: 'right' }}>
                {k === 'mem' ? gb(v) : k === 'disk' ? rate(v) : pct(v)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Storage ── */

type Place = MachineStorage['places'][number]['kind'];
const PLACES: Record<Place, readonly [name: string, note: string, tone: string]> = {
  models: ['Library', 'Models that run on this computer', 'var(--blue)'],
  home: ['Home', 'Your documents, pictures and videos', 'var(--dot-working)'],
  agents: ['Agents', 'Agents’ own folders', 'var(--goldtext)'],
  trash: ['Trash', 'What you and agents threw away', 'var(--amber)'],
  system: ['Everything Else', 'Apps, the system, and other people on this computer', 'var(--t3)'],
};

function Storage({ front }: { front: boolean }): JSX.Element {
  const actions = useActions();
  const [it, setIt] = useState<MachineStorage | null | 'no'>(null);
  const [trash, setTrash] = useState<readonly TrashItem[]>([]);
  const [old, setOld] = useState<{ path: string; bytes: number; n: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const live = useRef(true);
  const read = async (): Promise<void> => {
    const got = await actions.transport.request('machine.storage', {}).catch(() => 'no' as const);
    if (!live.current) return;
    setIt(got);
    if (got !== 'no' && got.counting) setTimeout(() => live.current && void read(), 2000);
  };
  const readTrash = (): void => void actions.transport.request('trash.list', {}).then((r) => live.current && setTrash(r.items), () => undefined);
  useEffect(() => {
    live.current = true;
    void read();
    readTrash();
    void (async () => {
      const place = (await actions.transport.request('files.places', {}).catch(() => null))?.places.find((x) => x.id === 'downloads');
      const list = place ? await actions.transport.request('files.list', { path: place.path }).catch(() => null) : null;
      if (!list || !live.current) return;
      const month = Date.now() - 30 * 86_400_000;
      const stale = list.entries.filter((e) => e.kind === 'file' && !e.hidden && e.modifiedAt && Date.parse(e.modifiedAt) < month);
      if (stale.length > 0) setOld({ path: place!.path, n: stale.length, bytes: stale.reduce((n, e) => n + (e.size ?? 0), 0) });
    })();
    return () => {
      live.current = false;
    };
  }, [actions]);
  if (it === 'no')
    return (
      <Body front={front}>
        <Nothing i="disk" title="Only at This Computer">
          What is on this computer shows to the person who owns it
        </Nothing>
      </Body>
    );
  if (!it)
    return (
      <Body front={front} className="scroll pad20">
        <p className={p('muted')}>Adding it up…</p>
      </Body>
    );
  const go = (x: MachineStorage['places'][number]): void => {
    if (x.kind === 'trash') filesAt.trash();
    else if (x.path) filesAt.folder(x.path);
  };
  const empty = async (): Promise<void> => {
    setAsking(false);
    const got = await actions.ask('trash.empty', {});
    if (!got) return;
    filesChanged();
    readTrash();
    void read();
    actions.store.toast('info', 'Trash emptied');
  };
  const inTrash = trash.reduce((n, x) => n + (x.size ?? 0), 0);
  return (
    <Body front={front} className="scroll pad20">
      <div className={p('row')} style={{ marginBottom: 10 }}>
        <span className={p('two grow')}>
          <b style={{ fontSize: 18, fontWeight: 500 }}>{it.total / GB >= 1000 ? `${Math.round(it.total / GB / 100) / 10} TB` : `${Math.round(it.total / GB)} GB`} Disk</b>
          <small className={p('muted')}>{it.counting ? 'Still adding it up' : 'On this computer'}</small>
        </span>
        <b className={p('num')} style={{ fontSize: 20, fontWeight: 500 }}>
          {Math.round(it.free / GB)} GB free
        </b>
      </div>
      <div className={p('wk-sbar')}>
        {it.places.map((x) => (
          <i key={x.kind} style={{ width: `${(x.bytes / it.total) * 100}%`, background: PLACES[x.kind][2], opacity: x.kind === 'system' ? 0.35 : undefined }} title={`${PLACES[x.kind][0]} · ${bytes(x.bytes)}`} />
        ))}
      </div>
      <div className={p('wk-cats')}>
        {it.places.map((x) => {
          const [name, note, tone] = PLACES[x.kind];
          const opens = x.path !== null || x.kind === 'trash';
          const inside: ReactNode = (
            <>
              <span className={p('pip')} style={{ background: tone, width: 10, height: 10 }} />
              <span className={p('two grow')}>
                <span>{name}</span>
                <small>{note}</small>
              </span>
              <span className={p('num')}>{bytes(x.bytes)}</span>
              {opens ? <G i="chev_r" s={14} /> : <span style={{ width: 14 }} />}
            </>
          );
          return opens ? (
            <button key={x.kind} type="button" className={p('wk-cat')} onClick={() => go(x)}>
              {inside}
            </button>
          ) : (
            <div key={x.kind} className={p('wk-cat')}>
              {inside}
            </div>
          );
        })}
      </div>
      {trash.length > 0 || old ? <div className={p('sh3')}>Ways to Free up Space</div> : null}
      {trash.length > 0 || old ? (
        <div className={p('scard')}>
          {trash.length > 0 ? (
            <div className={p('crow')}>
              <span className={p('two grow')}>
                <span>Trash has {trash.length === 1 ? '1 thing' : `${trash.length} things`}</span>
                <small className={p('num')}>{bytes(inTrash)}</small>
              </span>
              {asking ? (
                <>
                  <small className={p('muted')}>Deleted forever</small>
                  <Btn kind="sm" onClick={() => void empty()}>
                    Empty
                  </Btn>
                  <Btn kind="ghost sm" autoFocus onClick={() => setAsking(false)}>
                    Keep
                  </Btn>
                </>
              ) : (
                <Btn kind="subtle sm" onClick={() => setAsking(true)}>
                  Empty Trash
                </Btn>
              )}
            </div>
          ) : null}
          {old ? (
            <div className={p('crow')}>
              <span className={p('two grow')}>
                <span>Downloads older than 30 days</span>
                <small className={p('num')}>
                  {bytes(old.bytes)} in {old.n === 1 ? '1 file' : `${old.n} files`}
                </small>
              </span>
              <Btn kind="subtle sm" onClick={() => filesAt.folder(old.path)}>
                Review
              </Btn>
            </div>
          ) : null}
        </div>
      ) : null}
      <p className={p('muted sm')}>Agents never delete files to make room. They can only suggest it here</p>
    </Body>
  );
}

/* ── Costs: more than the design's Work shows, in its own table ── */

const n = (v: number): string => v.toLocaleString('en-US');
function Costs({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [sum, setSum] = useState<SpendSummary | null>(null);
  useEffect(() => void actions.ask('spend.summary', {}).then((s) => setSum(s)), [actions]);
  if (!sum)
    return (
      <Body front={front} className="scroll pad20">
        <p className={p('muted')}>Adding it up…</p>
      </Body>
    );
  const month = new Date(sum.monthStart).toLocaleDateString(undefined, { month: 'long' });
  const saved = sum.savings.filter((s) => s.baselineModel !== null).reduce((a, s) => a + s.savingsUsd, 0);
  const tokens = sum.byModel.reduce((a, m) => a + m.tokensIn + m.tokensOut, 0);
  const bill = sum.basis.metered === sum.requests;
  return (
    <>
      <div className={p('wstats')}>
        <div>
          <small>{month} so far</small>
          <b className={p('num')}>{formatCents(sum.totalUsd)}</b>
          <small>{bill ? 'As billed' : 'From published prices'}</small>
        </div>
        <div>
          <small>Jobs</small>
          <b className={p('num')}>{n(sum.byBot.reduce((a, b) => a + b.runs, 0))}</b>
          <small>each with a receipt</small>
        </div>
        <div>
          <small>Requests</small>
          <b className={p('num')}>{n(sum.requests)}</b>
          <small>{n(tokens)} tokens</small>
        </div>
        <div>
          <small>Saved</small>
          <b className={p('num')}>{formatCents(saved)}</b>
          <small>by using smaller models</small>
        </div>
      </div>
      <Body front={front}>
        <table className={p('wt')}>
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col" className={p('r')}>
                Jobs
              </th>
              <th scope="col" className={p('r')}>
                Requests
              </th>
              <th scope="col" className={p('r')}>
                {month}
              </th>
              <th scope="col" className={p('r')}>
                Limit
              </th>
              <th scope="col">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {[...sum.byBot]
              .sort((a, b) => b.usd - a.usd)
              .map((b) => {
                const cap = state.bots.find((x) => x.id === b.botId)?.budgetUsd ?? 0;
                return (
                  <tr key={b.botId}>
                    <td>
                      <span className={p('row g8')}>
                        <BotSigil id={b.botId} name={b.botName} size={26} />
                        {b.botName}
                      </span>
                    </td>
                    <td className={p('r num')}>{n(b.runs)}</td>
                    <td className={p('r num')}>{n(b.requests)}</td>
                    <td className={p('r num')}>{formatCents(b.usd)}</td>
                    <td className={p('r num muted')}>
                      <Link onClick={() => actions.setView({ kind: 'agent', botId: b.botId, focus: 'budget' })}>{cap > 0 ? formatCents(cap) : 'Set One'}</Link>
                    </td>
                    <td className={p('r')}>
                      <Btn kind="ghost icon" aria-label={`Open ${b.botName}`} title="Open" onClick={() => actions.setView({ kind: 'agent', botId: b.botId })}>
                        <G i="chev_r" s={16} />
                      </Btn>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
        <div className={p('sh3')}>By Model</div>
        <table className={p('wt')}>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col" className={p('r')}>
                Requests
              </th>
              <th scope="col" className={p('r')}>
                Read
              </th>
              <th scope="col" className={p('r')}>
                From Memory
              </th>
              <th scope="col" className={p('r')}>
                Written
              </th>
              <th scope="col" className={p('r')}>
                Cost
              </th>
            </tr>
          </thead>
          <tbody>
            {sum.byModel.map((m) => (
              <tr key={m.model}>
                <td>{state.models.find((x) => x.id === m.model)?.name ?? m.model}</td>
                <td className={p('r num')}>{n(m.requests)}</td>
                <td className={p('r num')}>{n(m.tokensIn)}</td>
                <td className={p('r num')}>{n(m.tokensCached)}</td>
                <td className={p('r num')}>{n(m.tokensOut)}</td>
                <td className={p('r num')}>{formatCents(m.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={p('muted sm wk-note')}>
          Every job’s own cost is on its receipt. <Link onClick={() => actions.setView({ kind: 'receipts' })}>See Receipts</Link>
        </p>
      </Body>
    </>
  );
}
