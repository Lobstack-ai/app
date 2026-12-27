import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { botRuntime, monthAgainstLimit, paidLine, type LedgerRun, type ReceiptShareView, type RunDetail, type RunTimeline } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, teamChannelOf } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { monthSoFar } from '../../components/SpendLimit.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { printDocument } from '../../lib/attachmentUrl.js';
import { displayChannelName } from '../../lib/channel.js';
import { copyText } from '../../lib/clipboard.js';
import { formatCents } from '../../lib/format.js';
import { escapeHtml } from '../../lib/markdown.js';
import { approvedByLine, changedLine, longDuration, receiptPageSteps, teamReceiptSteps } from '../../lib/receiptPage.js';
import { linkLife, receiptSnapshot } from '../../lib/receiptShare.js';
import { runRuntime, workName, workPlan } from '../../lib/runtimes.js';
import { Accountant } from '../lob/Accountant.js';
import { Over } from '../lob/Over.js';
import { PutBack, useChanged, WhatChanged } from '../lob/PutBack.js';
import { Steps } from '../lob/Steps.js';
import { G, p } from '../p.js';
import { Body, Btn, Grow, Head, Pick, Pop } from '../parts.js';
import { safe, usePrints } from '../printOf.js';
import { nameOfPath, placeFor, saveAndSay } from '../saveFile.js';
import { Sheet } from '../sheet.js';
import { dollars, spaceOf, spacesNow, useSpaces } from '../spaces.js';

/** Lobstack › Receipts: every job that finished, and beside it who said yes, what it ran on, what it changed and what it cost. */

const PAGE = 60;
const COPY = 'M9 9h11v11H9zM5 15H4V4h11v1';

export function byDay(runs: readonly LedgerRun[], now = new Date()): Array<{ day: string; runs: LedgerRun[] }> {
  const label = (iso: string): string => {
    const d = new Date(iso);
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  };
  const out: Array<{ day: string; runs: LedgerRun[] }> = [];
  for (const run of runs) {
    const day = label(run.endedAt ?? run.startedAt);
    if (out.at(-1)?.day === day) out.at(-1)!.runs.push(run);
    else out.push({ day, runs: [run] });
  }
  return out;
}

export const costOf = (run: Pick<LedgerRun, 'costUsd' | 'costLabel'>): string =>
  run.costLabel === 'local' ? 'Free, on this computer' : run.costLabel === 'none' ? 'Nothing' : formatCents(run.costUsd);

const clock = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const nameOf = (r: Pick<LedgerRun, 'threadTitle' | 'prompt'>): string => r.threadTitle?.trim() || r.prompt || 'A job';

const FILTERS = [
  ['all', 'All'],
  ['yes', 'You Approved'],
  ['no', 'Declined'],
  ['alone', 'Allowed'],
] as const;
type Filter = (typeof FILTERS)[number][0];

/** What a person decided in it. Nothing yet while its record is being read. */
export function saidOf(t: RunTimeline | null | undefined): Exclude<Filter, 'all'> | null {
  if (!t) return null;
  const by = (t.approvals ?? []).filter((a) => a.decidedBy === 'person');
  if (by.some((a) => a.state === 'granted')) return 'yes';
  if (by.some((a) => a.state === 'denied')) return 'no';
  return 'alone';
}
const SAID = { yes: 'You approved', no: 'Declined', alone: 'Allowed' } as const;
const SAID_COLOR = { yes: 'var(--goldtext)', no: 'var(--t2)', alone: 'var(--t2)' } as const;

/** `runId`: the one asked for, from a conversation or a link. It may still be going, or be older than the list. */
export function ReceiptsPage({ front, runId, botId }: { front: boolean; runId?: string | undefined; /** Opened for one agent: only its receipts. */ botId?: string | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [runs, setRuns] = useState<LedgerRun[] | null>(null);
  const [records, setRecords] = useState<ReadonlyMap<string, RunTimeline>>(new Map());
  const [limit, setLimit] = useState(PAGE);
  const [more, setMore] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [who, setWho] = useState('');
  useEffect(() => setWho(botId ? `bot:${botId}` : ''), [botId]);
  const [picked, setPicked] = useState<string | null>(runId ?? null);
  const [accountant, setAccountant] = useState(false);
  const { spaces } = useSpaces();
  const [spaceId, setSpaceId] = useState('');
  const space = spaces.find((s) => s.id === spaceId);

  useEffect(() => {
    if (!runId) return;
    setPicked(runId);
    setFilter('all');
    setWho('');
    setSpaceId('');
  }, [runId]);
  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { status: 'done', limit }).then(async (l) => {
      if (!live) return;
      const list = l?.runs ?? [];
      setRuns(list);
      setMore(l?.truncated ?? false);
      // Each one's own record, for who said yes: a few at a time, so a long list never floods the service.
      for (let i = 0; i < list.length && live; i += 8) {
        const got = await Promise.all(list.slice(i, i + 8).map((r) => actions.ask('run.timeline', { runId: r.runId })));
        if (live) setRecords((had) => new Map([...had, ...got.flatMap((t, k) => (t ? [[list[i + k]!.runId, t] as const] : []))]));
      }
    });
    return () => {
      live = false;
    };
  }, [actions, limit, state.presence, state.activeWorkspaceId]);

  /* What an agent works for: its team. A workspace of one kind of work, in the design's words. */
  const teams = useMemo(() => state.channels.filter((c) => c.kind === 'channel'), [state.channels]);
  const shown = useMemo(
    () => (runs ?? []).filter((r) => (!space || spaceOf(r.threadId ?? null, r.botId).id === space.id) && (filter === 'all' || saidOf(records.get(r.runId)) === filter) && (!who || (who.startsWith('bot:') ? r.botId === who.slice(4) : teams.find((t) => t.id === who)?.memberBotIds.includes(r.botId)))),
    [runs, filter, records, who, teams, space],
  );
  const id = picked && (shown.some((r) => r.runId === picked) || picked === runId) ? picked : (shown[0]?.runId ?? null);
  const today = (runs ?? []).filter((r) => new Date(r.endedAt ?? r.startedAt).toDateString() === new Date().toDateString()).length;
  const agents = [...new Map([...(botId ? [[botId, state.bots.find((b) => b.id === botId)?.name ?? ''] as const] : []), ...(runs ?? []).map((r) => [r.botId, r.botName] as const)]).entries()];

  const says = (r: LedgerRun): string => {
    const what = saidOf(records.get(r.runId));
    return what ? SAID[what] : '';
  };
  usePrints('lobstack', () => (shown.length === 0 ? null : { name: 'Receipts', pages: [`<h1>Receipts</h1><table><thead><tr><th>Time</th><th>Agent</th><th>What happened</th><th>Decided</th></tr></thead><tbody>${shown.map((r) => `<tr><td>${[new Date(r.endedAt ?? r.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), r.botName, nameOf(r), says(r)].map(safe).join('</td><td>')}</td></tr>`).join('')}</tbody></table>`] }));
  const csv = async (): Promise<void> => {
    if (!space) return;
    const cell = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : /^[=+@-]/.test(v) ? `'${v}` : v);
    const rows = [['When', 'Agent', 'What happened', 'Decided', 'Cost in dollars'], ...shown.map((r) => [new Date(r.endedAt ?? r.startedAt).toLocaleString(), r.botName, nameOf(r), says(r), r.costUsd.toFixed(2)])];
    const to = space.folder ? { path: space.folder, name: nameOfPath(space.folder) } : await placeFor(actions, 'documents').catch(() => null);
    const month = new Date().toLocaleDateString(undefined, { month: 'long' });
    await saveAndSay(actions, to, `${space.name} costs ${month}.csv`, new TextEncoder().encode(rows.map((r) => r.map(cell).join(',')).join('\r\n')), 'Show');
  };
  const todays = shown.filter((r) => new Date(r.endedAt ?? r.startedAt).toDateString() === new Date().toDateString()).length;
  return (
    <>
      <Head title="Receipts" sub={runs && runs.length > 0 ? `${today} today · kept on this computer` : undefined}>
        <Grow />
        {runs && runs.length > 0 ? <Btn onClick={() => setAccountant(true)}>For Your Accountant…</Btn> : null}
      </Head>
      {runs !== null && runs.length === 0 && !id ? (
        <NoneYet front={front} />
      ) : (
        <>
          <div className={p('row g8 fbar')}>
            {FILTERS.map(([f, name]) => (
              <button key={f} type="button" className={p('pill', filter === f && 'on')} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {name}
              </button>
            ))}
            <Grow />
            {spaces.length > 1 ? <Pick label="Workspace" value={spaceId} options={[['', 'All Workspaces'], ...spaces.map((s) => [s.id, s.name] as const)]} onPick={setSpaceId} /> : null}
            <Pick label="Whose" value={who} options={[['', 'All Agents'], ...teams.map((t) => [t.id, displayChannelName(t.name)] as const), ...agents.map(([b, n]) => [`bot:${b}`, n] as const)]} onPick={setWho} />
          </div>
          {space ? (
            <div className={p('ws-sum')}>
              <span className={p('grow')}>
                <b className={p('num')}>{dollars(space.spentUsd)}</b>{' '}
                <span className={p('muted')}>
                  {space.budgetUsd ? `of ${dollars(space.budgetUsd, 0)} ` : ''}spent · {todays} receipt{todays === 1 ? '' : 's'} today
                </span>
              </span>
              <Btn disabled={shown.length === 0} onClick={() => void csv()}>
                Save as a Spreadsheet
              </Btn>
            </div>
          ) : null}
          <div className={p('rsplit')}>
            <Body front={front} className="scroll rlist">
              {runs === null ? <p className={p('muted pad20')}>Reading your receipts…</p> : null}
              {byDay(shown).map((d) => (
                <div key={d.day}>
                  {d.day === 'Today' ? null : <div className={p('cap')}>{d.day}</div>}
                  {d.runs.map((r) => {
                    const what = saidOf(records.get(r.runId));
                    return (
                      <button key={r.runId} type="button" className={p('rrow wide', id === r.runId && 'sel')} aria-current={id === r.runId ? 'true' : undefined} onClick={() => setPicked(r.runId)} onDoubleClick={() => r.threadId && void actions.openThread(r.threadId)}>
                        <BotSigil id={r.botId} name={r.botName} size={28} />
                        <span className={p('two grow')}>
                          <span className={p('clip')}>{nameOf(r)}</span>
                          <small className={p('muted')}>
                            {r.botName} · <span className={p('num')}>{clock(r.endedAt ?? r.startedAt)}</span>
                          </small>
                        </span>
                        {what ? <small style={{ color: SAID_COLOR[what] }}>{SAID[what]}</small> : null}
                      </button>
                    );
                  })}
                </div>
              ))}
              {runs !== null && shown.length === 0 ? (
                <div className={`${p('gl')} lob-nomatch`}>
                  <div className={p('gl-r')}>
                    <span className={p('two grow')}>
                      <span>{filter === 'no' ? 'You haven’t said no to anything' : 'Nothing here yet'}</span>
                      <small className={p('muted')}>{filter === 'no' ? 'When you do, the receipt shows what the agent wanted' : 'Receipts of this kind show up as they happen'}</small>
                    </span>
                  </div>
                </div>
              ) : null}
              {more ? (
                <div className={p('pad20')}>
                  <Btn onClick={() => setLimit(limit + PAGE)}>Show Older</Btn>
                </div>
              ) : null}
            </Body>
            {id ? <Receipt key={id} runId={id} /> : null}
          </div>
        </>
      )}
      {accountant ? <Accountant onClose={() => setAccountant(false)} /> : null}
    </>
  );
}

function NoneYet({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bot = state.bots.find((b) => !b.archived);
  return (
    <Body front={front} className="sx-pg">
      <div className={p('sx-in')}>
        <h2>No receipts yet</h2>
        <p>Each thing an agent does leaves one here: what it did, who said yes, which model it used and what it cost.</p>
        <div className={p('sx-a')}>
          <Btn kind="white" onClick={() => actions.setView(bot ? { kind: 'home' } : { kind: 'first_bot' })}>
            {bot ? 'Give an Agent a Job' : 'Add an Agent'}
          </Btn>
        </div>
      </div>
    </Body>
  );
}

interface Part {
  botId: string;
  botName: string;
  timeline: RunTimeline;
  detail: RunDetail;
}

function Receipt({ runId }: { runId: string }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const [t, setT] = useState<RunTimeline | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [gone, setGone] = useState(false);
  const [back, setBack] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [sharing, setSharing] = useState(false);
  const read = useCallback(async () => {
    const [time, got] = await Promise.all([actions.ask('run.timeline', { runId }), actions.ask('run.get', { runId })]);
    if (!time || !got) return setGone(true);
    setT(time);
    setDetail(got);
    const more = await Promise.all((time.parts ?? []).map(async (x) => {
      const [pt, pd] = await Promise.all([actions.ask('run.timeline', { runId: x.runId }), actions.ask('run.get', { runId: x.runId })]);
      return pt && pd ? { botId: x.botId, botName: x.botName, timeline: pt, detail: pd } : null;
    }));
    setParts(more.filter((x): x is Part => x !== null));
  }, [actions, runId]);
  useEffect(() => void read(), [read]);
  /* One still going keeps itself up to date. */
  useEffect(() => {
    const mine = (id: string): void => {
      if (id === runId) void read();
    };
    const offs = [actions.listen('step.created', (d) => mine(d.step.runId)), actions.listen('run.updated', (d) => mine(d.run.id)), actions.listen('approval.resolved', (d) => mine(d.approval.runId))];
    return () => offs.forEach((f) => f());
  }, [actions, runId, read]);
  const approvals = useMemo(() => [...(t?.approvals ?? []), ...parts.flatMap((x) => x.timeline.approvals ?? [])], [t, parts]);
  const changed = useChanged(detail?.run ?? null, detail?.toolCalls, approvals);

  if (gone)
    return (
      <aside className={p('rdet')}>
        <b>This receipt isn’t here</b>
        <p className={p('muted')}>It may belong to another company on this computer</p>
      </aside>
    );
  if (!t || !detail)
    return (
      <aside className={p('rdet')} aria-busy="true">
        <p className={p('muted')}>Reading it…</p>
      </aside>
    );

  const bot = botById(state, t.botId);
  const runtime = runRuntime(detail.steps, bot ? botRuntime(bot) : null, detail.run.route);
  const plan = workPlan(runtime, own);
  const said = saidOf(t);
  const title = t.threadTitle?.trim() || (detail.run.prompt.split('\n')[0] ?? '').trim() || `${t.botName}’s job`;
  const team = teamChannelOf(state, t.botId);
  /* Only you use this computer: then it is always you, whatever the service calls its owner. */
  const you = state.access?.shared ? (state.access.you?.name ?? null) : null;
  const paid = paidLine(approvals);
  const month = paid && bot ? monthAgainstLimit(monthSoFar(state, bot.id), bot.budgetUsd) : null;
  const cost = plan ?? costOf({ costUsd: t.totalUsd, costLabel: t.costLabel === 'unpriced' ? 'estimated' : t.costLabel });
  const model = workName(runtime, state.models, own);
  const refused = approvals.find((a) => a.state === 'denied' && a.decidedBy === 'person');
  const facts: Array<readonly [string, string]> = [
    ...(spacesNow().spaces.length > 1 ? ([['Workspace', spaceOf(t.threadId ?? null, t.botId).name]] as const) : []),
    ...(team ? ([['Team', displayChannelName(team.name)]] as const) : []),
    ['Agent', parts.length > 0 ? `${t.botName} with ${parts.map((x) => x.botName).join(', ')}` : t.botName],
    ['Decided by', saidOf(t) === 'no' ? `${(you && refused?.decidedByName !== you && refused?.decidedByName) || 'You'} said no` : approvedByLine(you ? approvals : approvals.map((a) => (a.decidedBy === 'person' ? { ...a, decidedByName: null } : a)), you).replace(/^Approved by (.)/, (_, c: string) => c.toUpperCase()) || 'Nobody was asked'],
    ['Model', detail.run.route?.model ? `${state.models.find((m) => m.id === detail.run.route!.model)?.name ?? detail.run.route.model}` : model],
    ...(paid ? ([['Paid', paid]] as const) : []),
    ['Cost', cost],
    ...(month ? ([[`${t.botName} this month`, month]] as const) : []),
    ['Took', longDuration(t.wallMs)],
  ];
  const steps = parts.length > 0
    ? teamReceiptSteps([
        { who: { botId: t.botId, name: t.botName, runtime }, steps: detail.steps, toolCalls: detail.toolCalls, approvals: t.approvals ?? [] },
        ...parts.map((x) => ({ who: { botId: x.botId, name: x.botName, runtime: runRuntime(x.detail.steps, null, x.detail.run.route) }, steps: x.detail.steps.filter((s) => s.kind !== 'message'), toolCalls: x.detail.toolCalls, approvals: x.timeline.approvals ?? [] })),
      ])
    : receiptPageSteps(detail.steps, detail.toolCalls, approvals);
  const when = t.endedAt ?? t.startedAt;
  const text = (): string => [title, ...facts.map(([k, v]) => `${k}: ${v}`), `When: ${new Date(when).toLocaleString()}`, '', ...steps.map((s, i) => `${i + 1}. ${s.who ? `${s.who.name}: ` : ''}${s.title}${s.detail ? ` (${s.detail})` : ''}`)].join('\n').trim();
  const pdf = (): void =>
    void printDocument(
      `<p>Receipt</p><h1>${escapeHtml(title)}</h1><ol>${steps.map((s) => `<li><strong>${escapeHtml(`${s.who ? `${s.who.name}: ` : ''}${s.title}`)}</strong>${s.detail ? `<br>${escapeHtml(s.detail)}` : ''}</li>`).join('')}</ol><table><tbody>${facts.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</tbody></table>`,
      `Receipt, ${title}`,
      state.workspace?.logo,
    );
  const live = detail.run.status === 'running' || detail.run.status === 'queued' || detail.run.status === 'awaiting_approval';
  return (
    <aside className={p('rdet')} aria-label={title}>
      <div className={p('row g8')}>
        <BotSigil id={t.botId} name={t.botName} size={32} />
        <span className={p('two')}>
          <b>{title}</b>
          <small style={{ color: said ? SAID_COLOR[said] : 'var(--t3)' }}>
            {live ? 'Still going' : detail.run.status === 'failed' ? 'It ran into a problem' : detail.run.status === 'cancelled' ? 'Stopped' : said ? SAID[said] : 'Done'} · {clock(when)}
          </small>
        </span>
      </div>
      {t.error ? <p className="lob-err">{t.error}</p> : null}
      {facts.map(([k, v]) => (
        <div key={k} className={p('frow')}>
          <span className={p('muted')}>{k}</span>
          <span>{v}</span>
        </div>
      ))}
      <Steps run={detail.run} steps={detail.steps} calls={detail.toolCalls} end={t.threadId ? undefined : null} />
      {parts.map((x) => (
        <div key={x.detail.run.id} className="lob-part">
          <small className={p('muted')}>{x.botName}</small>
          <Steps run={x.detail.run} steps={x.detail.steps} calls={x.detail.toolCalls} />
        </div>
      ))}
      {live ? null : <WhatChanged changed={changed} />}
      <div className={`${p('row g8')} lob-rfoot`}>
        {changed.can > 0 || changed.gone.some((g) => g.instead) ? (
          <Btn kind={changed.can > 0 ? 'white' : ''} onClick={() => setBack(true)}>
            {changed.can > 0 ? 'Put It Back…' : 'What You Can Do…'}
          </Btn>
        ) : null}
        <Btn onClick={() => void copyText(text()).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? 'Copied' : 'That didn’t copy. Try again'))}>
          <G d={COPY} s={14} />
          &nbsp;Copy as Text
        </Btn>
        <Btn
          kind="ghost icon"
          aria-label="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 200, y: r.top - 8 });
          }}
        >
          <G i="more" s={16} />
        </Btn>
      </div>
      {menu ? (
        <Pop
          id="ctxmenu"
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Open the Conversation', run: () => void actions.openThread(t.threadId) },
            { label: 'Save as PDF…', run: pdf },
            ...(state.sharing.shared ? [{ label: 'Share a Link…', run: () => setSharing(true) }] : []),
            ...(live ? [null, { label: 'Stop', run: () => void actions.interrupt(runId) }] : []),
          ]}
        />
      ) : null}
      {back ? <PutBack runId={runId} botId={t.botId} title={title} at={when} changed={changed} onClose={() => setBack(false)} /> : null}
      {sharing && state.sharing.shared ? (
        <Share
          runId={runId}
          workspace={state.sharing.shared.name}
          onClose={() => setSharing(false)}
          snapshot={() =>
            receiptSnapshot({ title, botName: t.botName, steps, approvals, agent: facts.find(([k]) => k === 'Agent')![1], runtime: model, changed: changedLine(detail.steps, detail.toolCalls), cost, took: longDuration(t.wallMs), ranAt: when, me: state.access?.you?.name ?? null, workspace: state.sharing.shared?.name ?? '' })
          }
        />
      ) : null}
    </aside>
  );
}

/** A receipt for the people you share this company with: a link they can read, and nobody else. */
function Share({ runId, workspace, snapshot, onClose }: { runId: string; workspace: string; snapshot: () => ReturnType<typeof receiptSnapshot>; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [share, setShare] = useState<ReceiptShareView | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => void actions.ask('receipt.link', { runId }).then((r) => setShare(r?.share ?? null)), [actions, runId]);
  const make = async (): Promise<void> => {
    setBusy(true);
    const got = await actions.ask('receipt.share', { runId, snapshot: snapshot() });
    setBusy(false);
    if (got) setShare(got.share);
  };
  const stop = async (): Promise<void> => {
    setBusy(true);
    const got = await actions.ask('receipt.unshare', { runId });
    setBusy(false);
    if (!got) return;
    setShare(null);
    actions.store.toast('info', 'The link doesn’t work any more');
  };
  return (
    <Over>
      <Sheet
        title="Share This Receipt"
        className="ws-sh"
        onClose={onClose}
        foot={
          share ? (
            <>
              <Btn kind="ghost" disabled={busy} onClick={() => void stop()}>
                Stop Sharing
              </Btn>
              <span className={p('grow')} />
              <Btn kind="white" onClick={() => void copyText(share.link).then((ok) => (ok ? actions.store.toast('info', 'Link copied') : field.current?.select()))}>
                Copy Link
              </Btn>
            </>
          ) : (
            <>
              <span className={p('grow')} />
              <Btn onClick={onClose}>Cancel</Btn>
              <Btn kind="white" disabled={busy || share === undefined} onClick={() => void make()}>
                {busy ? 'Making It…' : 'Make a Link'}
              </Btn>
            </>
          )
        }
      >
        <p className={p('muted')}>Anyone in {workspace} with the link can read it: what was done, who said yes and what it cost. It’s encrypted, so Lobstack can’t read it</p>
        {share ? (
          <label className={p('fld')}>
            <span>The link</span>
            <input ref={field} readOnly value={share.link} onFocus={(e) => e.target.select()} />
            <small className={p('muted')}>{linkLife(share)}</small>
          </label>
        ) : null}
      </Sheet>
    </Over>
  );
}
