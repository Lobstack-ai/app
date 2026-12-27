import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { astacProgram, botRuntime, type PastRunsView, type Approval, type Bot, type BotWalletView, type LedgerRun, type Routine, type SpendingRules } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, presenceFor, waitingCount } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { ConnectorTile } from '../../components/ConnectorIcon.js';
import { BotEditor } from '../../components/Drawer.js';
import { TopBarSlot } from '../../components/TopBar.js';
import { cronToEnglish, describeWhen } from '../../lib/cron.js';
import { formatCents } from '../../lib/format.js';
import { doing, jobsNow, useOverview } from '../agentsNow.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Head, Link, Nav, Nothing, Older, Pick, Side, Toggle, Two } from '../parts.js';
import { WorkPick } from '../WorkPick.js';
import { costOf } from './ReceiptsPage.js';

const PEOPLE = 'M9 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.8M18 14a5.5 5.5 0 0 1 3 6';

/** A note as a person reads it: without its list marks; a heading alone is not a note. */
export const plainNote = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .map((line) => line.replace(/^\s*[-*]\s+/, '').replace(/[`*]/g, ''))
    .join(' ')
    .trim();

/** Agents: who works for you, what each may use, and one page for each. */
export function AgentsApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const view = state.view;
  const overview = useOverview();
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const bots = state.bots.filter((b) => !b.archived);
  const open = view.kind === 'agent' ? botById(state, view.botId) : undefined;
  const newAgent = (): void => actions.setView({ kind: 'first_bot' });

  const side = (
    <Side label="Agents">
      <Nav d={PEOPLE} on={view.kind === 'agents'} onClick={() => actions.setView({ kind: 'agents' })}>
        All Agents
      </Nav>
      <Nav i="bolt" on={view.kind === 'routines'} onClick={() => actions.setView({ kind: 'routines' })}>
        Automations
      </Nav>
      <Nav i="users" on={view.kind === 'teams'} onClick={() => actions.setView({ kind: 'teams' })}>
        Teams
      </Nav>
      <Cap>Your Agents</Cap>
      {bots.map((b) => (
        <Nav key={b.id} className="agent" on={open?.id === b.id} icon={<BotSigil id={b.id} name={b.name} size={24} state={doing(state, b).dot} />} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
          {b.name}
        </Nav>
      ))}
      <Nav i="plus" onClick={newAgent}>
        New Agent
      </Nav>
    </Side>
  );

  if (open && view.kind === 'agent') {
    return (
      <>
        {side}
        <AgentPage key={open.id} front={front} bot={open} job={jobs.get(open.id)} edit={view.focus !== undefined} focus={view.focus} />
      </>
    );
  }

  if (view.kind === 'routines') {
    return (
      <>
        {side}
        <Automations front={front} page={page} />
      </>
    );
  }

  if (view.kind !== 'agents' && view.kind !== 'agent') {
    return (
      <>
        {side}
        <div className={p('lobmain agx')} style={{ position: 'relative' }}>
          <Head title={view.kind === 'teams' ? 'Teams' : 'Automations'}>
            <span className={p('grow')} />
            <TopBarSlot className="os-slot os-old" />
          </Head>
          <Body front={front} className="scroll">
            <Older className="centre__view">{page}</Older>
          </Body>
        </div>
      </>
    );
  }

  return (
    <>
      {side}
      <div className={p('lobmain agx')} style={{ position: 'relative' }}>
        <Head title="All Agents" sub={bots.length === 0 ? undefined : `${bots.length} on this computer`}>
          <span style={{ marginLeft: 'auto' }} className={p('row g8')}>
            <Btn onClick={() => actions.setView({ kind: 'apps' })}>Get More in the Store</Btn>
            <Btn kind="white" onClick={newAgent}>
              New Agent
            </Btn>
          </span>
        </Head>
        <Body front={front} className="scroll ag-pg">
          {bots.length === 0 ? (
            <Nothing
              i="users"
              title="No Agents Yet"
              action={
                <Btn kind="white" onClick={newAgent}>
                  Make Your First Agent
                </Btn>
              }
            >
              An agent does one job for you, and asks before it changes anything
            </Nothing>
          ) : (
            <div className={p('ag-in')}>
              <div className={p('ag-tw')}>
                <div className={p('ag-t ag-th')}>
                  <span>Agent</span>
                  <span>Thinks With</span>
                  <span>Can Use</span>
                  <span>Automations</span>
                  <span />
                </div>
                {bots.map((b) => (
                  <AgentRow key={b.id} bot={b} job={jobs.get(b.id)} />
                ))}
              </div>
            </div>
          )}
        </Body>
      </div>
    </>
  );
}

function AgentRow({ bot, job }: { bot: Bot; job: string | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = doing(state, bot, job);
  const apps = bot.connectorIds.map((id) => state.connectors.find((c) => c.id === id)).filter((c) => c !== undefined);
  const autos = state.routines.filter((r) => r.botId === bot.id && r.enabled).length;
  const open = (): void => actions.setView({ kind: 'agent', botId: bot.id });
  return (
    <div className={p('ag-t')} onClick={(e) => !(e.target as Element).closest('button') && open()}>
      <button type="button" className={p('ag-n')} onClick={open}>
        <BotSigil id={bot.id} name={bot.name} size={32} state={now.dot} />
        <span className={p('two')}>
          <b>{bot.name}</b>
          <small className={p('muted clip')}>{now.words}</small>
        </span>
      </button>
      <span>
        <WorkPick bot={bot} />
      </span>
      <span className={p('ap-use')}>
        <span className={p('muted clip')}>{apps.length === 0 ? 'No apps yet' : apps.map((c) => c.label).join(', ')}</span>
        {apps.length > 0 ? (
          <span className={p('ap-ls')} title={apps.map((c) => c.label).join(', ')}>
            {apps.slice(0, 4).map((c) => (
              <ConnectorTile key={c.id} kind={c.kind} size={20} />
            ))}
          </span>
        ) : null}
      </span>
      <span className={p('muted num')}>{autos === 0 ? 'None' : `${autos} on`}</span>
      <G i="chev_r" s={14} />
    </div>
  );
}

const PAST_SHOWN = 5;

/** Runs of an agent that is a program, kept to try its new versions on. */
function PastRuns({ bot }: { bot: Bot }): JSX.Element | null {
  const actions = useActions();
  const [past, setPast] = useState<PastRunsView | null>(null);
  const [all, setAll] = useState(false);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    let live = true;
    void actions.ask('pastRuns.list', { botId: bot.id }).then((v) => live && setPast(v ?? null));
    return () => {
      live = false;
    };
  }, [actions, bot.id]);
  if (!past) return null;
  const ended = (r: PastRunsView['runs'][number]): string => (r.declined > 0 ? `You said no to ${r.declined}` : r.end === 'done' ? 'Finished' : r.end === 'stopped' ? 'Stopped early' : '');
  return (
    <section>
      <h3 className={p('gl-h')}>
        Past Runs
        {past.kept > PAST_SHOWN ? <Link onClick={() => setAll(!all)}>{all ? 'Show Fewer' : `Show All ${past.kept}`}</Link> : null}
      </h3>
      <div className={p('gl')}>
        {past.runs.length === 0 ? <div className={p('gl-r muted')}>None are kept</div> : null}
        {past.runs.slice(0, all ? undefined : PAST_SHOWN).map((r) => {
          const when = new Date(r.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          return r.runId ? (
            <button key={r.at} type="button" className={p('gl-r')} onClick={() => actions.setView({ kind: 'run', runId: r.runId! })}>
              <span className={p('grow')}>{when}</span>
              <small className={p('muted')}>{ended(r)}</small>
              <G i="chev_r" s={14} />
            </button>
          ) : (
            <div key={r.at} className={p('gl-r')}>
              <span className={p('grow')}>{when}</span>
              <small className={p('muted')}>{ended(r)}</small>
            </div>
          );
        })}
        {past.kept > 0 ? (
          <div className={p('gl-r')}>
            <span className={p('grow muted')}>{sure ? 'This can’t be undone. Receipts stay' : 'New versions are tried on these'}</span>
            {sure ? <Btn onClick={() => setSure(false)}>Keep Them</Btn> : null}
            <Btn
              kind={sure ? '' : 'ghost'}
              onClick={() => {
                if (!sure) return setSure(true);
                void actions.ask('pastRuns.clear', { botId: bot.id }).then((v) => {
                  if (!v) return;
                  setSure(false);
                  setPast(v);
                });
              }}
            >
              {sure ? 'Clear' : 'Clear Past Runs'}
            </Btn>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- */
/* One agent                                                         */
/* ---------------------------------------------------------------- */

const MONEY = (now: number, steps: readonly number[]): Array<readonly [string, string]> => [...new Set([...steps, now])].sort((a, b) => a - b).map((n) => [String(n), n === 0 ? 'Off' : `$${n < 1 ? n.toFixed(2) : n}`] as const);

function AgentPage({ front, bot, job, edit: startEdit, focus }: { front: boolean; bot: Bot; job: string | undefined; edit: boolean; focus: Parameters<typeof BotEditor>[0]['focus'] }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [edit, setEdit] = useState(startEdit);
  const [said, setSaid] = useState<Approval[] | null>(null);
  const [runs, setRuns] = useState<{ recent: LedgerRun[]; today: number; todayUsd: number } | null>(null);
  const [wallet, setWallet] = useState<BotWalletView | null>(null);
  const [tell, setTell] = useState('');
  const [told, setTold] = useState<Array<{ id: string; text: string }>>([]);
  const now = doing(state, bot, job);
  const waiting = waitingCount(state, bot.id);
  const presence = presenceFor(state, bot.id);
  const outside = botRuntime(bot) !== null;

  useEffect(() => {
    if (startEdit) setEdit(true);
  }, [startEdit, focus]);
  useEffect(() => {
    let live = true;
    void actions.ask('approval.history', { limit: 200 }).then((l) => live && setSaid((l ?? []).filter((a) => a.botId === bot.id && a.decidedBy === 'person' && (a.state === 'granted' || a.state === 'denied'))));
    void Promise.all([
      actions.ask('runs.ledger', { status: 'done', botId: bot.id, limit: 5 }),
      actions.ask('runs.ledger', { botId: bot.id, from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), limit: 1 }),
    ]).then(([recent, today]) => live && setRuns({ recent: recent?.runs ?? [], today: today?.totalRuns ?? 0, todayUsd: today?.totalUsd ?? 0 }));
    void actions.ask('memory.list', { scope: 'bot', scopeId: bot.id }).then((l) => live && setTold((l?.items ?? []).map((m) => ({ id: m.id, text: plainNote(m.text) })).filter((m) => m.text).slice(0, 5)));
    actions.transport.request('wallet.get', { botId: bot.id }).then(
      (w) => live && setWallet(w),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, bot.id, state.pendingApprovals.length, presence.state]);

  const apps = bot.connectorIds.map((id) => state.connectors.find((c) => c.id === id)).filter((c) => c !== undefined);
  const autos = state.routines.filter((r) => r.botId === bot.id);
  const kept = (said ?? []).filter((a) => a.state === 'granted').length;
  const no = (said ?? []).length - kept;
  const rules = wallet?.wallet?.rules;
  const setRule = (patch: Partial<SpendingRules>): void => {
    if (rules) void actions.ask('wallet.setRules', { botId: bot.id, rules: { ...rules, ...patch } }).then((w) => w && setWallet(w));
  };

  const head = (
    <div className={p('ahead')}>
      <BotSigil id={bot.id} name={bot.name} size={40} state={now.dot} />
      <span className={p('two grow')}>
        <b className={p('ag-name')}>{bot.name}</b>
        <span className={p('muted clip')}>{now.words === 'Ready' ? bot.role.trim() || now.words : now.words}</span>
      </span>
      <Btn onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit'}</Btn>
      <Btn kind="white" onClick={() => void actions.openBot(bot.id)}>
        Message
      </Btn>
    </div>
  );

  if (edit) {
    return (
      <div className={p('lobmain agx')} style={{ position: 'relative' }}>
        {head}
        <Body front={front} className="scroll">
          <Older className="os-agent drawer__body">
            <BotEditor key={bot.id} bot={bot} {...(focus ? { focus } : {})} />
          </Older>
        </Body>
      </div>
    );
  }

  return (
    <div className={p('lobmain agx')} style={{ position: 'relative' }}>
      {head}
      <Body front={front} className="scroll ag-pg">
        <div className={p('ag-in')}>
          {waiting > 0 ? (
            <div className={p('gl')}>
              <button type="button" className={p('gl-r')} onClick={() => actions.setView({ kind: 'approvals' })}>
                <G i="warn" s={18} />
                <span className={p('grow')}>{waiting === 1 ? '1 approval is waiting for you' : `${waiting} approvals are waiting for you`}</span>
                <small className={p('muted')}>Answer in Lobstack</small>
                <G i="chev_r" s={14} />
              </button>
            </div>
          ) : null}
          <div className={p('ag-2')}>
            <div className={p('ag-main')}>
              {said && said.length > 0 ? (
                <section className={p('trk')}>
                  <h3 className={p('gl-h')}>
                    Track Record
                    <small className={p('muted')}>Your last {said.length} answers</small>
                  </h3>
                  <div className={p('gl')}>
                    <div className={p('trk-t')}>
                      <b>
                        You said yes to {kept} of {said.length}
                      </b>
                      <small className={p('muted')}>{no === 0 ? 'You never said no' : no === 1 ? 'You said no to 1' : `You said no to ${no}`}</small>
                      <div className={p('trk-m')}>
                        {[...said].reverse().map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            className={p(a.state === 'granted' ? 'same' : 'no')}
                            title={`${new Date(a.decidedAt ?? a.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${a.intention}. ${a.state === 'granted' ? 'You said yes' : 'You said no'}`}
                            aria-label={`${a.intention}: ${a.state === 'granted' ? 'you said yes' : 'you said no'}`}
                            onClick={() => actions.setView({ kind: 'run', runId: a.runId })}
                          >
                            <i />
                          </button>
                        ))}
                      </div>
                      <div className={p('trk-k')}>
                        <span>
                          <span className={p('trk-i same')}>
                            <i />
                          </span>
                          You said yes
                        </span>
                        <span>
                          <span className={p('trk-i no')}>
                            <i />
                          </span>
                          You said no
                        </span>
                      </div>
                    </div>
                  </div>
                  <small className={p('muted gl-n')}>Sending as you always asks, however good the record is</small>
                </section>
              ) : null}

              {outside ? null : (
                <section className={p('told')}>
                  <h3 className={p('gl-h')}>
                    What You’ve Told It
                    <Link onClick={() => actions.store.openSettings('memory')}>All</Link>
                  </h3>
                  <div className={p('gl')}>
                    {told.map((t) => (
                      <div key={t.id} className={p('gl-r')}>
                        <span className={p('grow')}>{t.text}</span>
                        <Btn
                          kind="ghost"
                          onClick={() =>
                            void actions.ask('memory.forget', { id: t.id }).then((ok) => {
                              if (!ok) return;
                              setTold((l) => l.filter((x) => x.id !== t.id));
                              actions.store.toast('info', `${bot.name} forgot it`, { label: 'Undo', run: () => void actions.ask('memory.restore', { id: t.id }).then((m) => m && setTold((l) => [{ id: m.id, text: plainNote(m.text) }, ...l])) });
                            })
                          }
                        >
                          Forget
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
                          setTold((l) => [{ id: m.id, text: plainNote(m.text) }, ...l]);
                        });
                      }}
                    >
                      <input value={tell} placeholder="Like “Never book anything before 10”" aria-label={`Tell ${bot.name} something to remember`} maxLength={240} autoComplete="off" onChange={(e) => setTell(e.target.value)} />
                      <button type="submit" className={p('btn')} disabled={!tell.trim()}>
                        Tell {bot.name}
                      </button>
                    </form>
                  </div>
                </section>
              )}

              <section>
                <h3 className={p('gl-h')}>Model</h3>
                <div className={p('gl')}>
                  <div className={p('gl-r')}>
                    <G i="chip" s={18} />
                    <Two grow note={astacProgram(botRuntime(bot)) ? 'A program in Astac. It does the same steps every time' : outside ? 'Another company’s agent, on its own plan' : 'You can change this any time'}>
                      Thinks with
                    </Two>
                    <WorkPick bot={bot} />
                  </div>
                </div>
              </section>

              <section>
                <h3 className={p('gl-h')}>
                  Apps
                  <Link onClick={() => actions.setView({ kind: 'apps' })}>Add an App</Link>
                </h3>
                <div className={p('gl')}>
                  {apps.length === 0 ? <div className={p('gl-r muted')}>No apps yet</div> : null}
                  {apps.map((c) => (
                    <button key={c.id} type="button" className={p('gl-r')} onClick={() => actions.setView({ kind: 'agent', botId: bot.id, focus: 'approvals' })}>
                      <ConnectorTile kind={c.kind} size={28} />
                      <Two grow note="Reads by itself. Asks before it changes anything, unless you said otherwise">
                        {c.label}
                      </Two>
                      <G i="chev_r" s={14} />
                    </button>
                  ))}
                </div>
              </section>

              {rules && wallet ? (
                <section className={p('wl-money')}>
                  <h3 className={p('gl-h')}>Money</h3>
                  <div className={p('gl')}>
                    <div className={p('gl-r')}>
                      <Two grow note={`${formatCents(Math.max(0, rules.dailyUsd - wallet.spent.todayUsd))} left today`}>
                        Budget each day
                      </Two>
                      <Pick label="Budget each day" value={String(rules.dailyUsd)} options={MONEY(rules.dailyUsd, [5, 20, 50, 100, 250, 500])} onPick={(v) => setRule({ dailyUsd: Number(v), perPaymentUsd: Math.min(rules.perPaymentUsd, Number(v)) })} />
                    </div>
                    <div className={p('gl-r')}>
                      <Two grow note="Even after you approve">
                        Most for one payment
                      </Two>
                      <Pick label="Most for one payment" value={String(rules.perPaymentUsd)} options={MONEY(rules.perPaymentUsd, [1, 5, 20, 50, 100])} onPick={(v) => setRule({ perPaymentUsd: Number(v), autoApproveUsd: Math.min(rules.autoApproveUsd, Number(v)) })} />
                    </div>
                    <div className={p('gl-r')}>
                      <Two grow note={rules.autoApproveUsd === 0 ? 'Asks you before every payment' : `Pays up to ${formatCents(rules.autoApproveUsd)} by itself`}>
                        Auto approve
                      </Two>
                      <Pick
                        label="Auto approve"
                        value={String(rules.autoApproveUsd)}
                        options={MONEY(rules.autoApproveUsd, [0, 0.1, 1, 5].filter((n) => n <= rules.perPaymentUsd)).map(([v, t]) => [v, v === '0' ? 'Off' : `Up to ${t}`] as const)}
                        onPick={(v) => setRule({ autoApproveUsd: Number(v) })}
                      />
                    </div>
                  </div>
                </section>
              ) : null}

              <section>
                <h3 className={p('gl-h')}>
                  Automations
                  <Link onClick={() => actions.setView({ kind: 'routines' })}>Add One</Link>
                </h3>
                <div className={p('gl')}>
                  {autos.length === 0 ? <div className={p('gl-r muted')}>Nothing runs on its own yet</div> : null}
                  {autos.map((r) => (
                    <AutomationRow key={r.id} routine={r} />
                  ))}
                </div>
              </section>
              {astacProgram(botRuntime(bot)) ? <PastRuns bot={bot} /> : null}
            </div>
            <aside className={p('ag-side')}>
              <section>
                <h3 className={p('gl-h')}>Today</h3>
                <div className={p('gl ag-kv')}>
                  <div>
                    <span className={p('muted')}>Jobs</span>
                    <b className={p('num')}>{runs?.today ?? '…'}</b>
                  </div>
                  <div>
                    <span className={p('muted')}>You approved</span>
                    <b className={p('num')}>{(said ?? []).filter((a) => a.state === 'granted' && new Date(a.decidedAt ?? a.createdAt).toDateString() === new Date().toDateString()).length}</b>
                  </div>
                  {wallet?.wallet ? (
                    <div>
                      <span className={p('muted')}>Money sent</span>
                      <b className={p('num')}>{formatCents(wallet.spent.todayUsd)}</b>
                    </div>
                  ) : null}
                  <div>
                    <span className={p('muted')}>Model cost</span>
                    <b className={p('num')}>{runs ? formatCents(runs.todayUsd) : '…'}</b>
                  </div>
                  <div>
                    <span className={p('muted')}>This month</span>
                    <b className={p('num')}>{formatCents(presence.spendMtdUsd)}</b>
                  </div>
                </div>
              </section>
              <section>
                <h3 className={p('gl-h')}>
                  Recent Receipts
                  <Link onClick={() => actions.setView({ kind: 'receipts' })}>All</Link>
                </h3>
                <div className={p('gl ag-rc')}>
                  {runs && runs.recent.length === 0 ? (
                    <div>
                      <span className={p('muted')}>None yet</span>
                    </div>
                  ) : null}
                  {runs?.recent.map((r) => (
                    <div key={r.runId}>
                      <button type="button" className={p('clip')} style={{ textAlign: 'left' }} onClick={() => actions.setView({ kind: 'run', runId: r.runId })}>
                        {r.threadTitle?.trim() || r.prompt || 'A job'}
                      </button>
                      <small className={p('num')} style={{ color: 'var(--t3)' }}>
                        {costOf(r)} · {describeAt(r.endedAt ?? r.startedAt)}
                      </small>
                    </div>
                  ))}
                </div>
              </section>
            </aside>
          </div>
        </div>
      </Body>
    </div>
  );
}

/** "8:40 AM" today, "Dec 20" before. */
export function describeAt(iso: string, now = new Date()): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/* ---------------------------------------------------------------- */
/* Automations                                                       */
/* ---------------------------------------------------------------- */

function AutomationRow({ routine, who = false }: { routine: Routine; who?: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bot = botById(state, routine.botId);
  const when = routine.scheduleCron ? cronToEnglish(routine.scheduleCron) : 'When you start it';
  const next = !routine.enabled ? 'Off' : routine.nextRunAt ? `Next: ${describeWhen(new Date(routine.nextRunAt))}` : when;
  return (
    <div className={p('au', !routine.enabled && 'off')}>
      <div className={p('gl-r')}>
        <button type="button" className={p('au-t')} onClick={() => actions.setView({ kind: 'routines' })}>
          {who ? <BotSigil id={routine.botId} name={bot?.name} size={28} /> : <G i="bolt" s={18} />}
          <Two grow note={`${who && bot ? `${bot.name} · ` : ''}${next}`}>
            {routine.scheduleCron ? `${when}: ${routine.name}` : routine.name}
          </Two>
        </button>
        <Toggle label={routine.name} on={routine.enabled} onChange={(enabled) => void actions.ask('routine.update', { routineId: routine.id, patch: { enabled } })} />
      </div>
    </div>
  );
}

function Automations({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const all = state.routines.filter((r) => state.bots.some((b) => b.id === r.botId && !b.archived));
  return (
    <div className={p('lobmain agx')} style={{ position: 'relative' }}>
      <Head title="Automations" sub="Work that runs on its own, inside your rules">
        <span style={{ marginLeft: 'auto' }} className={p('row g8')}>
          <TopBarSlot className="os-slot os-old" />
        </span>
      </Head>
      <Body front={front} className="scroll ag-pg">
        <div className={p('ag-in')}>
          {all.length > 0 ? (
            <div className={p('gl')}>
              {all.map((r) => (
                <AutomationRow key={r.id} routine={r} who />
              ))}
            </div>
          ) : null}
          <Older>{page}</Older>
        </div>
      </Body>
    </div>
  );
}
