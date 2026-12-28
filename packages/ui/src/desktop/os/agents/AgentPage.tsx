import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { astacProgram, botRuntime, outsideAgentId, type AccessPlace, type Approval, type Bot, type BotWalletView, type Connector, type FeedbackEvent, type LedgerRun, type SpendingRules } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { presenceFor, waitingCount, type BotFocus } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { AppTile } from '../../AppTile.js';
import { useImprovements } from '../../../components/Improvements.js';
import { useBotReadiness } from '../../../components/Readiness.js';
import { pickFiles } from '../../../lib/platform.js';
import { engineLabel } from '../../../lib/provider.js';
import { formatCents } from '../../../lib/format.js';
import { doing } from '../../agentsNow.js';
import { goApp } from '../../goApp.js';
import { modelFor, modelOf, paysWith, useModels } from '../../models.js';
import { AgentModel } from '../../ModelPicker.js';
import { PinAsk, type PinQuestion } from '../../PinAsk.js';
import { G, p } from '../../p.js';
import { Body, Btn, Link, Pick, Pop, Two } from '../../parts.js';
import { walletAt } from '../wallet/walletAt.js';
import { accessOf, APP_LEVEL, appLevel, LEVEL, LevelMenu, PLACE, placeRows, PLACES, setAccess, setApp, type AppLevel } from './access.js';
import { AutoForm, AutoList, useAutos } from './Autos.js';
import { openTool } from '../../tools.js';
import { inAstac } from './code.js';
import { CodeSheet } from './CodeSheet.js';
import { AppActions, EditAgent, KeysSheet, LearnedSheet, OutsideSheet, RepoSheet, RulesSheet, SharesSheet, SkillsSheet, suggestion, type SheetName } from './sheets.js';
import { PastRuns } from './PastRuns.js';
import { Track } from './Track.js';
import { marksOf } from './trackMarks.js';

/** One agent's page: what it may do, what it did, and everything about it you can change. */

const DOWN = 'M8 10l4 4 4-4';
const CODE = 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5';
const NOTE = 'M5 5h14v10H11l-4 4v-4H5z';
const FROST = 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9';

const plainNote = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .map((line) => line.replace(/^\s*[-*]\s+/, '').replace(/^\[pin\]\s*/i, '').replace(/[`*]/g, ''))
    .join(' ')
    .trim();
const SHEET_OF: Partial<Record<BotFocus, SheetName>> = { repo: 'repo', learning: 'learned' };
const steps = (now: number, list: readonly number[]): Array<readonly [string, string]> => [...new Set([...list, now])].sort((a, b) => a - b).map((n) => [String(n), n === 0 ? 'Off' : `$${n < 1 ? n.toFixed(2) : n.toLocaleString()}`] as const);

export function AgentPage({ front, bot, job, focus }: { front: boolean; bot: Bot; job: string | undefined; focus: BotFocus | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [said, setSaid] = useState<Approval[] | null>(null);
  const [edits, setEdits] = useState<FeedbackEvent[]>([]);
  const [runs, setRuns] = useState<{ recent: LedgerRun[]; today: number; todayUsd: number } | null>(null);
  const [wallet, setWallet] = useState<BotWalletView | null>(null);
  const [frozen, setFrozen] = useState(false);
  const [told, setTold] = useState<Array<{ id: string; text: string; at: string }>>([]);
  const [tell, setTell] = useState('');
  const [sheet, setSheet] = useState<SheetName | null>(focus ? (SHEET_OF[focus] ?? null) : null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [level, setLevel] = useState<{ place?: AccessPlace; app?: Connector; at: { x: number; y: number; right?: boolean } } | null>(null);
  const [byAction, setByAction] = useState<Connector | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [code, setCode] = useState(false);
  const [pin, setPin] = useState<PinQuestion | null>(null);
  const [making, setMaking] = useState(false);
  const [openAuto, setOpenAuto] = useState<string | null>(null);
  const [editAuto, setEditAuto] = useState<string | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const autos = useAutos(bot.id);
  const suggested = useImprovements(bot.id);
  const ready = useBotReadiness(bot).filter((i) => i.level !== 'ok');
  const now = doing(state, bot, job);
  const waiting = waitingCount(state, bot.id);
  /** The conversation it is waiting in: where you answer it. */
  const waitsIn = state.pendingApprovals.find((x) => x.botId === bot.id && x.threadId);
  const presence = presenceFor(state, bot.id);
  const runtime = botRuntime(bot);
  const outside = outsideAgentId(runtime) !== null;
  const has = accessOf(bot);

  useEffect(() => {
    if (focus) setSheet(SHEET_OF[focus] ?? null);
    const at = focus === 'budget' ? 'wl-money' : focus === 'approvals' ? 'ag-apps' : null;
    if (at) setTimeout(() => document.getElementById(at)?.scrollIntoView({ block: 'start' }), 60);
  }, [focus, bot.id]);
  useEffect(() => {
    let live = true;
    void actions.ask('approval.history', { limit: 500 }).then((l) => live && setSaid(l ?? []));
    void actions.ask('taste.list', { botId: bot.id }).then((t) => live && t && setEdits(t.events));
    void Promise.all([
      actions.ask('runs.ledger', { status: 'done', botId: bot.id, limit: 4 }),
      actions.ask('runs.ledger', { botId: bot.id, from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), limit: 1 }),
    ]).then(([recent, today]) => live && setRuns({ recent: recent?.runs ?? [], today: today?.totalRuns ?? 0, todayUsd: today?.totalUsd ?? 0 }));
    void actions.ask('memory.list', { scope: 'bot', scopeId: bot.id }).then((l) => live && setTold((l?.items ?? []).filter((m) => m.scopeId === bot.id).map((m) => ({ id: m.id, text: plainNote(m.text), at: m.createdAt })).filter((m) => m.text)));
    actions.transport.request('wallet.get', { botId: bot.id }).then(
      (w) => live && setWallet(w),
      () => undefined,
    );
    actions.transport.request('money.get', {}).then(
      (m) => live && setFrozen(m.frozen),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, bot.id, state.pendingApprovals.length, presence.state]);

  const marks = useMemo(() => (said === null ? null : marksOf(bot.id, said, edits)), [said, edits, bot.id]);
  const apps = bot.connectorIds.map((id) => state.connectors.find((c) => c.id === id)).filter((c) => c !== undefined);
  const rest = state.connectors.filter((c) => !bot.connectorIds.includes(c.id));
  const nameOf = (c: Connector): string => state.catalog.find((e) => e.kind === c.kind)?.label ?? c.label;
  const today = (iso: string | null): boolean => iso !== null && new Date(iso).toDateString() === new Date().toDateString();
  const approved = (said ?? []).filter((a) => a.botId === bot.id && a.decidedBy === 'person' && a.state === 'granted' && today(a.decidedAt)).length;
  const models = useModels();
  const thinks = models ? modelOf(models, modelFor(models, bot.id)) : null;
  const local = thinks?.pays?.way === 'local';
  const program = inAstac(bot, state.routines.find((r) => r.botId === bot.id && r.enabled));

  const rules = wallet?.wallet?.rules;
  const setRule = (patch: Partial<SpendingRules>, title: string, sub: string): void => {
    if (!rules) return;
    const next = { ...rules, ...patch };
    const put = async (typed?: string): Promise<void> => {
      setWallet(await actions.transport.request('wallet.setRules', { botId: bot.id, rules: next, ...(typed ? { pin: typed } : {}) }));
      actions.store.toast('info', patch.autoApproveUsd === undefined ? 'Saved' : patch.autoApproveUsd > 0 ? `${bot.name} pays people you approved without asking, up to ${formatCents(patch.autoApproveUsd)} each` : `${bot.name} asks before every payment`);
    };
    const more = next.dailyUsd > rules.dailyUsd || next.perPaymentUsd > rules.perPaymentUsd || next.autoApproveUsd > rules.autoApproveUsd;
    if (more) setPin({ icon: <BotSigil id={bot.id} name={bot.name} size={44} />, title, sub, yes: title, run: put });
    else void put().catch((err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : String(err)));
  };

  const pause = async (paused: boolean): Promise<void> => {
    await actions.updateBot(bot.id, { paused });
    if (paused) actions.store.toast('info', `${bot.name} is paused. It takes no job until you resume it`, { label: 'Undo', run: () => void actions.updateBot(bot.id, { paused: false }) });
  };
  const remove = async (): Promise<void> => {
    await actions.archiveBot(bot.id);
    if (actions.store.getSnapshot().bots.some((b) => b.id === bot.id && !b.archived)) return;
    actions.setView({ kind: 'agents' });
    actions.store.toast('info', `${bot.name} removed. Its receipts stay`);
  };
  const giveFile = async (): Promise<void> => {
    const files = await pickFiles(true);
    if (files === null) return void actions.openBot(bot.id);
    if (files.length > 0) await actions.openBotWith(bot.id, `Have a look at ${files.length === 1 ? 'this file' : 'these files'}:\n${files.join('\n')}\n`);
  };
  const showCode = (): void => {
    if (outside || astacProgram(runtime)) {
      goApp('code');
      return;
    }
    setCode(true);
  };

  const asks = (suggested.list?.proposed ?? []).slice(0, 2);
  const skillName = (id: string | null): string => state.skills.find((s) => s.id === id)?.title ?? 'a skill';
  const ruleCount = (bot.approvalRules ?? []).length;
  const note = (n: number, one: string, none: string): string => (n === 0 ? none : n === 1 ? `1 ${one}` : `${n} ${one}s`);
  const more = (key: SheetName, icon: ReactNode, name: string, line: string): JSX.Element => (
    <button key={key} type="button" className={p('gl-r')} onClick={() => setSheet(key)}>
      {icon}
      <Two grow note={line}>
        {name}
      </Two>
      <G i="chev_r" s={14} />
    </button>
  );
  const at = (e: React.MouseEvent<HTMLElement>, sel?: string): DOMRect => (sel ? (e.currentTarget.querySelector(sel) ?? e.currentTarget) : e.currentTarget).getBoundingClientRect();
  const nothing = Object.values(has).every((v) => v === 'none');

  return (
    <div className={p('lobmain agx')} style={{ position: 'relative' }}>
      <div className={p('ahead')} ref={head}>
        <BotSigil id={bot.id} name={bot.name} size={48} />
        <span className={p('two grow')}>
          <b className={p('ag-name')}>{bot.name}</b>
          <span className={p('muted clip')}>{now.words === 'Ready' ? bot.role.trim() || now.words : now.words}</span>
        </span>
        <Btn onClick={() => void pause(!bot.paused)}>{bot.paused ? 'Resume' : 'Pause'}</Btn>
        <Btn kind="ghost" className="ah-code" onClick={showCode}>
          <G d={CODE} s={15} />
          <span style={{ marginLeft: 6 }}>{outside || astacProgram(runtime) ? 'Open in Lobstack Code' : 'Show the Code'}</span>
        </Btn>
        <Btn kind="white" onClick={() => void actions.openBot(bot.id)}>
          Message
        </Btn>
        <Btn
          kind="ghost icon"
          aria-label={`More for ${bot.name}`}
          title="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? null : { x: r.right - 210, y: r.bottom + 6 });
          }}
        >
          <G d="M5 12h.01M12 12h.01M19 12h.01" s={18} w={3} />
        </Btn>
      </div>
      <Body front={front} className="scroll ag-pg">
        <div className={p('ag-in')}>
          {removing ? (
            <div className={p('gl')}>
              <div className={p('gl-r')}>
                <Two grow note="It stops right away and loses all its access. Its receipts stay">
                  Remove {bot.name}?
                </Two>
                <Btn kind="ghost" onClick={() => setRemoving(false)}>
                  Cancel
                </Btn>
                <Btn onClick={() => void remove()}>Remove {bot.name}</Btn>
              </div>
            </div>
          ) : null}
          {waiting > 0 ? (
            <div className={p('gl')}>
              <button type="button" className={p('gl-r')} onClick={() => void (waitsIn ? actions.openThread(waitsIn.threadId) : actions.openBot(bot.id))}>
                <G i="warn" s={18} c="var(--amber)" />
                <span className={p('grow')}>{waiting === 1 ? '1 approval is waiting for you' : `${waiting} approvals are waiting for you`}</span>
                <small className={p('muted')}>Answer in Lobstack</small>
                <G i="chev_r" s={14} />
              </button>
            </div>
          ) : null}
          {ready.length > 0 ? (
            <div className={p('gl')}>
              {ready.map((i) => (
                <div key={i.key} className={p('gl-r')}>
                  <G i="warn" s={18} c="var(--amber)" />
                  <Two grow note={i.detail}>
                    {i.label}
                  </Two>
                  {i.fix ? (
                    <Btn
                      onClick={() => {
                        const f = i.fix!;
                        if (f.kind === 'engine') actions.store.openSettings('runtime');
                        else if (f.kind === 'connector') actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'all', page: { kind: 'app', connectorId: f.connectorId } } });
                        else if (f.kind === 'repo' || f.field === 'repo') setSheet('repo');
                        else if (f.field === 'budget') document.getElementById('wl-money')?.scrollIntoView();
                        else document.getElementById('ag-model')?.scrollIntoView();
                      }}
                    >
                      {i.fixLabel ?? 'Fix It'}
                    </Btn>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          <div className={p('ag-2')}>
            <div className={p('ag-main')}>
              {asks.length > 0 ? (
                <section>
                  <h3 className={p('gl-h')}>
                    Suggested by Lobstack
                    {(suggested.list?.proposed.length ?? 0) > 2 ? <Link onClick={() => setSheet('learned')}>All</Link> : null}
                  </h3>
                  <div className={p('gl')}>
                    {asks.map((i) => {
                      const s = suggestion(i, bot, skillName);
                      return (
                        <div key={i.id} className={p('gl-r')}>
                          <span className={p('two grow')}>
                            <span>{s.title}</span>
                            <small className={p('muted')}>{s.note}</small>
                          </span>
                          <Btn kind="ghost" onClick={() => void actions.ask('improvements.reject', { id: i.id }).then((ok) => ok && (actions.store.toast('info', 'OK. Lobstack won’t suggest that again'), suggested.reload()))}>
                            No Thanks
                          </Btn>
                          <Btn onClick={() => void actions.ask('improvements.keep', { id: i.id }).then((ok) => ok && (actions.store.toast('info', `${bot.name} will do that from now on`, { label: 'Undo', run: () => void actions.ask('improvements.undo', { id: i.id }).then(suggested.reload) }), suggested.reload()))}>{s.yes}</Btn>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              <Track bot={bot} marks={marks} />

              {outside ? null : (
                <section className={p('told')}>
                  <h3 className={p('gl-h')}>
                    What You’ve Told It
                    {told.length > 5 ? <Link onClick={() => actions.store.openSettings('memory')}>All {told.length}</Link> : null}
                  </h3>
                  <div className={p('gl')}>
                    {told.slice(0, 5).map((t) => (
                      <div key={t.id} className={p('gl-r')}>
                        <G d={NOTE} s={18} />
                        <span className={p('two grow')}>
                          <span>{t.text}</span>
                          <small className={p('muted')}>{describeAt(t.at)}</small>
                        </span>
                        <Btn
                          kind="ghost icon"
                          aria-label={`Forget: ${t.text}`}
                          title="Forget This"
                          onClick={() =>
                            void actions.ask('memory.forget', { id: t.id }).then((ok) => {
                              if (!ok) return;
                              setTold((l) => l.filter((x) => x.id !== t.id));
                              actions.store.toast('info', `${bot.name} forgot that`, { label: 'Undo', run: () => void actions.ask('memory.restore', { id: t.id }).then((m) => m && setTold((l) => [{ id: m.id, text: plainNote(m.text), at: m.createdAt }, ...l])) });
                            })
                          }
                        >
                          <G i="x" s={14} />
                        </Btn>
                      </div>
                    ))}
                    <form
                      className={p('gl-r told-f')}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const text = tell.trim();
                        if (!text) return;
                        void actions.ask('memory.create', { scope: 'bot', scopeId: bot.id, text, pinned: true }).then((m) => {
                          if (!m) return;
                          setTell('');
                          setTold((l) => [{ id: m.id, text: plainNote(m.text), at: m.createdAt }, ...l]);
                        });
                      }}
                    >
                      <input id="told-i" value={tell} placeholder={told.length > 0 ? 'Tell it something else' : 'Like “Never book anything before 10”'} aria-label={`Tell ${bot.name} how you like things done`} maxLength={240} autoComplete="off" onChange={(e) => setTell(e.target.value)} />
                      <button type="submit" className={p('btn')}>
                        Tell {bot.name}
                      </button>
                    </form>
                  </div>
                </section>
              )}

              <section id="ag-model">
                <h3 className={p('gl-h')}>Model</h3>
                <div className={p('gl')}>
                  <div className={p('gl-r')}>
                    <G i="chip" s={18} />
                    <Two grow note={astacProgram(botRuntime(bot)) ? 'A program in Astac. It does the same steps every time' : thinks ? paysWith(thinks) : 'Reading…'}>
                      Thinks with
                    </Two>
                    <AgentModel bot={bot} />
                  </div>
                </div>
              </section>

              <section id="ag-apps">
                <h3 className={p('gl-h')}>
                  Apps
                  <Link onClick={() => setAdding(!adding)}>{adding ? 'Done' : 'Add an App'}</Link>
                </h3>
                {adding ? (
                  <div className={p('gl ap-pick')}>
                    {rest.length === 0 ? <div className={p('gl-r muted')}>{bot.connectorIds.length > 0 ? 'It already uses every app you have' : 'You have no apps connected yet'}</div> : null}
                    {rest.map((c) => (
                      <div key={c.id} className={p('gl-r')}>
                        <AppTile kind={c.kind} size={28} />
                        <Two grow note={state.catalog.find((e) => e.kind === c.kind)?.blurb}>
                          {nameOf(c)}
                        </Two>
                        <Btn onClick={() => void setApp(actions, bot, c, 'read', nameOf(c))}>Let {bot.name} Use It</Btn>
                      </div>
                    ))}
                    <button type="button" className={p('gl-r')} onClick={() => actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'all', shelf: 'apps' } })}>
                      <G i="plus" s={18} />
                      <span className={p('grow')}>Get More Apps in the Store</span>
                      <G i="chev_r" s={14} />
                    </button>
                  </div>
                ) : null}
                <div className={p('gl')}>
                  {apps.length === 0 ? (
                    <div className={p('gl-r muted')}>
                      <span className={p('grow')}>{bot.name} doesn’t use any apps yet</span>
                    </div>
                  ) : null}
                  {apps.map((c) => {
                    const v = appLevel(bot, c);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={p('gl-r')}
                        aria-label={`${nameOf(c)}: ${APP_LEVEL[v]}`}
                        onClick={(e) => {
                          const r = at(e, `.${p('pv')}`);
                          setLevel({ app: c, at: { x: r.right, y: r.bottom + 8, right: true } });
                        }}
                      >
                        <AppTile kind={c.kind} size={28} />
                        <Two grow note={v === 'read' ? 'Can read what you share. Can’t change anything' : 'Can read what you share. Asks to change, send or delete'}>
                          {nameOf(c)}
                        </Two>
                        <span className={p('pv')}>{APP_LEVEL[v]}</span>
                        <G d={DOWN} s={14} />
                      </button>
                    );
                  })}
                </div>
              </section>

              {has.money === 'none' ? null : (
                <section className={p('wl-money')} id="wl-money">
                  <h3 className={p('gl-h')}>
                    Money
                    {rules ? <Link onClick={() => walletAt.open('home')}>Open Wallet</Link> : null}
                  </h3>
                  {rules && wallet ? (
                    <>
                      <div className={p('gl')}>
                        {frozen ? (
                          <div className={p('gl-r')}>
                            <G d={FROST} s={18} c="var(--amber)" />
                            <span className={p('grow')}>All payments are frozen</span>
                            <Btn onClick={() => setPin({ icon: <span className={p('wl-ic')}><G d={FROST} s={20} /></span>, title: 'Unfreeze Payments', sub: 'Agents can pay again, inside your rules', yes: 'Unfreeze', run: async (typed) => { await actions.transport.request('money.freeze', { on: false, ...(typed ? { pin: typed } : {}) }); setFrozen(false); actions.store.toast('info', 'Agents can pay again, inside your rules'); } })}>Unfreeze</Btn>
                          </div>
                        ) : null}
                        <div className={p('gl-r')}>
                          <Two grow note={`${formatCents(Math.max(0, rules.dailyUsd - wallet.spent.todayUsd))} left today`}>
                            Budget each day
                          </Two>
                          <Pick label="Budget each day" value={String(rules.dailyUsd)} options={steps(rules.dailyUsd, [5, 20, 50, 100, 250, 500])} onPick={(v) => setRule({ dailyUsd: Number(v), perPaymentUsd: Math.min(rules.perPaymentUsd, Number(v)), autoApproveUsd: Math.min(rules.autoApproveUsd, Number(v)) }, 'Raise the Limit', `${bot.name} will be able to spend up to $${v} a day`)} />
                        </div>
                        <div className={p('gl-r')}>
                          <Two grow note="Even after you approve">
                            Most for one payment
                          </Two>
                          <Pick label="Most for one payment" value={String(rules.perPaymentUsd)} options={steps(rules.perPaymentUsd, [1, 5, 20, 50, 100])} onPick={(v) => setRule({ perPaymentUsd: Number(v), autoApproveUsd: Math.min(rules.autoApproveUsd, Number(v)) }, 'Raise the Limit', `${bot.name} will be able to spend up to $${v} at a time`)} />
                        </div>
                        <div className={p('gl-r')}>
                          <Two grow note={rules.autoApproveUsd > 0 ? `Pays people and services you approved without asking, up to ${formatCents(rules.autoApproveUsd)} each` : 'Asks you before every payment'}>
                            Auto approve
                          </Two>
                          <Pick
                            label="Auto approve"
                            value={String(rules.autoApproveUsd)}
                            options={steps(rules.autoApproveUsd, [0, 0.1, 1, 5, 20].filter((n) => n <= rules.perPaymentUsd)).map(([v, t]) => [v, v === '0' ? 'Off' : `Up to ${t}`] as const)}
                            onPick={(v) => setRule({ autoApproveUsd: Number(v) }, 'Turn On Auto Approve', `${bot.name} will pay people and services you approved without asking, up to ${formatCents(Number(v))} each`)}
                          />
                        </div>
                        {autos.length > 0 ? (
                          <div className={p('gl-r')}>
                            <Two grow note={rules.unattendedDailyUsd > 0 ? 'Only to people and services you approved' : 'Automations never pay'}>
                              On its own, each day
                            </Two>
                            <Pick label="On its own, each day" value={String(rules.unattendedDailyUsd)} options={steps(rules.unattendedDailyUsd, [0, 1, 5, 20].filter((n) => n <= rules.dailyUsd)).map(([v, t]) => [v, v === '0' ? 'Nothing' : `Up to ${t}`] as const)} onPick={(v) => setRule({ unattendedDailyUsd: Number(v) }, 'Let Automations Pay', `${bot.name}’s automations will be able to pay up to $${v} a day with nobody watching`)} />
                          </div>
                        ) : null}
                        <button type="button" className={p('gl-r')} onClick={() => walletAt.open({ botId: bot.id })}>
                          <Two grow note={rules.allowedPayees.length > 0 ? `Only ${rules.allowedPayees.slice(0, 2).join(', ')}${rules.allowedPayees.length > 2 ? ` and ${rules.allowedPayees.length - 2} more` : ''}` : 'Its address, who it may pay, and what it paid'}>
                            Its wallet
                          </Two>
                          <G i="chev_r" s={14} />
                        </button>
                      </div>
                      <small className={p('muted gl-n')}>Someone new always asks, with your PIN when you have one. That can’t be turned off</small>
                    </>
                  ) : (
                    <div className={p('gl')}>
                      <button type="button" className={p('gl-r')} onClick={() => walletAt.open({ botId: bot.id })}>
                        <G i="coin" s={18} />
                        <Two grow note={`Then give ${bot.name} a budget here`}>
                          Set up its wallet first
                        </Two>
                        <G i="chev_r" s={14} />
                      </button>
                    </div>
                  )}
                </section>
              )}

              <section>
                <h3 className={p('gl-h')}>
                  On This Computer
                  {nothing ? null : (
                    <Link
                      onClick={() => {
                        const was = has;
                        void actions.updateBot(bot.id, { access: { mail: 'none', calendar: 'none', files: 'none', web: 'none', money: 'none', send: 'none', code: 'none' } }).then(() => actions.store.toast('info', `${bot.name} has no access now. It can still ask you`, { label: 'Undo', run: () => void actions.updateBot(bot.id, { access: was }) }));
                      }}
                    >
                      Take It All Away
                    </Link>
                  )}
                </h3>
                <div className={p('gl')}>
                  {PLACES.map((x) => (
                    <button
                      key={x}
                      type="button"
                      className={p('gl-r')}
                      aria-label={`${PLACE[x].name}: ${LEVEL[has[x]]}`}
                      onClick={(e) => {
                        const r = at(e);
                        setLevel({ place: x, at: { x: r.left, y: r.bottom + 4 } });
                      }}
                    >
                      {PLACE[x].icon(18)}
                      <Two grow note={PLACE[x].note}>
                        {PLACE[x].name}
                      </Two>
                      <span className={p('pv', has[x] === 'none' && 'no')}>{LEVEL[has[x]]}</span>
                      <G d={DOWN} s={14} />
                    </button>
                  ))}
                </div>
                <small className={p('muted gl-n')}>Sending as you, deleting and paying someone new always ask. That can’t be turned off</small>
              </section>

              <section>
                <h3 className={p('gl-h')}>
                  Automations
                  <span className={p('row g12')}>
                    <Link onClick={() => openTool('showonce', { botId: bot.id })}>Show It Once</Link>
                    <Link onClick={() => (setEditAuto(null), setMaking(!making))}>Add One</Link>
                  </span>
                </h3>
                {making ? (
                  <div className={p('gl au-ed')}>
                    <AutoForm botId={bot.id} onClose={() => setMaking(false)} onMade={setOpenAuto} />
                  </div>
                ) : null}
                <AutoList autos={autos} who={false} open={openAuto} onOpen={setOpenAuto} editing={editAuto} onEdit={(id) => (setMaking(false), setEditAuto(id))} empty={`${bot.name} only works when you ask it to`} />
              </section>

              {astacProgram(botRuntime(bot)) ? <PastRuns bot={bot} /> : null}

              <section>
                <h3 className={p('gl-h')}>More About {bot.name}</h3>
                <div className={p('gl')}>
                  {more('edit', <G i="edit" s={18} />, 'Name, picture and job', bot.role.trim() || 'Say what it is for')}
                  {more('rules', <G i="shield" s={18} />, 'When it asks', ruleCount > 0 ? note(ruleCount, 'rule', '') : { ask_always: 'Before everything', ask_on_write: 'Before it changes anything', auto: 'Only when it must' }[bot.approvalPolicy])}
                  {more('learned', <G d={NOTE} s={18} />, 'What it learned', note(suggested.list?.proposed.length ?? 0, 'suggestion', 'Its notes, and what it does without asking'))}
                  {outside ? null : more('skills', <G i="book" s={18} />, 'Knowledge', bot.skillIds.length === 0 ? 'Ways of working it can follow' : bot.skillIds.length === 1 ? '1 way of working' : `${bot.skillIds.length} ways of working`)}
                  {more('repo', <G d={CODE} s={18} />, 'Project', state.repos.find((r) => r.id === bot.repoId)?.name ?? 'None. It can’t run commands without one')}
                  {more('shares', <G i="folder" s={18} />, 'Folders and tables', 'What you share with it')}
                  {more('keys', <G i="key" s={18} />, 'Keys and logins', 'What it can use without seeing')}
                  {outside ? null : more('outside', <G i="share" s={18} />, 'Use it from another app', 'Claude Code, Codex or Cursor')}
                </div>
              </section>
            </div>
            <aside className={p('ag-side')}>
              <section>
                <h3 className={p('gl-h')}>Today</h3>
                <div className={p('gl ag-kv')}>
                  <div>
                    <span className={p('muted')}>Receipts</span>
                    <b className={p('num')}>{runs?.today ?? '…'}</b>
                  </div>
                  <div>
                    <span className={p('muted')}>You approved</span>
                    <b className={p('num')}>{approved}</b>
                  </div>
                  <div>
                    <span className={p('muted')}>Money sent</span>
                    <b className={p('num')}>{formatCents(wallet?.spent.todayUsd ?? 0)}</b>
                  </div>
                  <div>
                    <span className={p('muted')}>Model cost</span>
                    <b className={p('num')}>{outside ? 'On your plan' : local ? 'Free' : runs ? formatCents(runs.todayUsd) : '…'}</b>
                  </div>
                </div>
              </section>
              <section id="ag-budget">
                <h3 className={p('gl-h')}>
                  This Month
                  <Link onClick={() => actions.setView({ kind: 'spend', botId: bot.id })}>Costs</Link>
                </h3>
                <div className={p('gl')}>
                  <div className={p('gl-r')}>
                    <Two grow note={bot.budgetUsd > 0 ? `of $${bot.budgetUsd}, then it pauses` : 'No limit'}>
                      {formatCents(presence.spendMtdUsd + (presence.paidMtdUsd ?? 0))}
                    </Two>
                    <Pick label="Most in a month" value={String(bot.budgetUsd)} options={steps(bot.budgetUsd, [0, 5, 10, 20, 50, 100, 250]).map(([v, t]) => [v, v === '0' ? 'No Limit' : t] as const)} onPick={(v) => void actions.updateBot(bot.id, { budgetUsd: Number(v) })} />
                  </div>
                </div>
              </section>
              <section>
                <h3 className={p('gl-h')}>
                  Recent Receipts
                  <Link onClick={() => actions.setView({ kind: 'receipts', botId: bot.id })}>All</Link>
                </h3>
                <div className={p('gl ag-rc')}>
                  {runs?.recent.length === 0 ? <div className={p('muted')}>No receipts yet</div> : null}
                  {runs?.recent.map((r) => (
                    <div key={r.runId}>
                      <button type="button" className={p('clip')} style={{ textAlign: 'left' }} onClick={() => actions.setView({ kind: 'run', runId: r.runId })}>
                        {r.threadTitle?.trim() || r.prompt || 'A job'}
                      </button>
                      <small className={p('num')} style={{ color: 'var(--t3)' }}>
                        Allowed · {describeAt(r.endedAt ?? r.startedAt)}
                      </small>
                    </div>
                  ))}
                </div>
              </section>
            </aside>
          </div>
        </div>
      </Body>
      {menu ? (
        <Pop
          id="ctxmenu"
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Give It a File…', run: () => void giveFile() },
            { label: 'Show Receipts', run: () => actions.setView({ kind: 'receipts', botId: bot.id }) },
            { label: 'Edit…', run: () => setSheet('edit') },
            { label: 'Save a Copy to Share…', run: () => void saveCopy(actions, bot) },
            null,
            {
              label: `Remove ${bot.name}…`,
              run: () => {
                setRemoving(true);
                head.current?.parentElement?.querySelector(`.${p('ag-pg')}`)?.scrollTo({ top: 0 });
              },
            },
          ]}
        />
      ) : null}
      {level?.place ? <LevelMenu at={level.at} {...placeRows(actions, bot, level.place)} onClose={() => setLevel(null)} /> : null}
      {level?.app ? (
        <LevelMenu
          at={level.at}
          note="Sending, paying and deleting always ask"
          rows={(['none', 'read', 'ask'] as AppLevel[]).map((v) => ({ label: APP_LEVEL[v], on: appLevel(bot, level.app!) === v, run: () => void setApp(actions, bot, level.app!, v, nameOf(level.app!)) }))}
          onClose={() => setLevel(null)}
        >
          <button
            type="button"
            className={p('mrow')}
            onClick={() => {
              setByAction(level.app!);
              setLevel(null);
            }}
          >
            <span>Action by Action…</span>
          </button>
        </LevelMenu>
      ) : null}
      {byAction ? <AppActions bot={bot} app={byAction} name={nameOf(byAction)} onClose={() => setByAction(null)} /> : null}
      {code ? <CodeSheet name={bot.name} program={program} onClose={() => setCode(false)} /> : null}
      {pin ? <PinAsk ask={pin} onClose={() => setPin(null)} /> : null}
      {sheet ? { edit: <EditAgent bot={bot} onClose={() => setSheet(null)} />, rules: <RulesSheet bot={bot} onClose={() => setSheet(null)} />, learned: <LearnedSheet bot={bot} onClose={() => setSheet(null)} />, skills: <SkillsSheet bot={bot} onClose={() => setSheet(null)} />, repo: <RepoSheet bot={bot} onClose={() => setSheet(null)} />, shares: <SharesSheet bot={bot} onClose={() => setSheet(null)} />, keys: <KeysSheet bot={bot} onClose={() => setSheet(null)} />, outside: <OutsideSheet bot={bot} onClose={() => setSheet(null)} /> }[sheet] : null}
    </div>
  );
}

/** The agent as a file somebody else can add: its job and its rules, never its memory, its keys or its money. */
async function saveCopy(actions: ReturnType<typeof useActions>, bot: Bot): Promise<void> {
  const out = await actions.ask('pack.export', { botIds: [bot.id] });
  if (!out) return;
  const { saveBytesAs } = await import('../../../lib/attachmentUrl.js');
  await saveBytesAs(out.filename, new TextEncoder().encode(out.text), 'application/json');
}

/** "8:40 AM" today, "Dec 20" before. */
export function describeAt(iso: string, now = new Date()): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
