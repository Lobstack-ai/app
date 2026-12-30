import { useCallback, useEffect, useMemo, useState } from 'react';
import { botRuntime, formatUsd, OWN_ACCOUNT_COST, paidLine, type Approval, type Id, type LedgerRun, type RunDetail, type RunTimeline } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { approvedByLine, changedLine, clockOf, decisionLine, longDuration, receiptPageSteps } from '../lib/receiptPage.js';
import { runRuntime, workName, workPlan, workspaceRuntime } from '../lib/runtimes.js';
import { paymentFacts } from '../phone/words.js';
import { JobRow } from './Agents.js';
import { jobName, SAID, saidOf, useComputers, useJobs, whenShort } from './data.js';
import { useExtras, useNav } from './nav.js';
import { Btn, Kv, Limit, Nothing, Screen, Sec, SheetTop, Unreachable } from './parts.js';
import { Av, Ic, m } from './m.js';

/** Receipts: everything agents finished, and who said yes. Tap one for all of it. */

const PAGE = 40;
const FILTERS = ['All', 'Money', 'You Approved', 'Blocked'] as const;
type Filter = (typeof FILTERS)[number];

export const spentMoney = (t: RunTimeline | undefined): boolean => (t?.approvals ?? []).some((a) => a.kind === 'payment');

export function matches(run: LedgerRun, t: RunTimeline | undefined, filter: Filter, words: string): boolean {
  const said = saidOf(t);
  if (filter === 'Money' && !spentMoney(t)) return false;
  if (filter === 'You Approved' && said !== 'yes') return false;
  if (filter === 'Blocked' && said !== 'blocked') return false;
  const q = words.trim().toLowerCase();
  if (!q) return true;
  const amounts = (t?.approvals ?? []).map((a) => `${a.intention} ${paymentFacts(a)?.amount ?? ''}`).join(' ');
  return `${jobName(run)} ${run.botName} ${amounts}`.toLowerCase().includes(q);
}

export function Receipts(): JSX.Element {
  const [limit, setLimit] = useState(PAGE);
  const { runs, records, more } = useJobs(limit);
  const [filter, setFilter] = useState<Filter>('All');
  const [words, setWords] = useState('');
  const shown = useMemo(() => (runs ?? []).filter((r) => matches(r, records.get(r.runId), filter, words)), [runs, records, filter, words]);

  if (runs !== null && runs.length === 0) {
    return (
      <Screen id="receipts">
        <h1 className={m('h1')}>Receipts</h1>
        <Nothing title="No receipts yet">Each thing an agent does leaves one here: what it did, who said yes and what it cost</Nothing>
      </Screen>
    );
  }
  return (
    <Screen id="receipts">
      <h1 className={m('h1')}>Receipts</h1>
      <p className={m('sub')}>Everything agents did, and who said yes</p>
      <Unreachable line="These are the ones already here" />
      <label className={m('search')}>
        <Ic i="search" s={18} />
        <input value={words} placeholder="Search receipts" aria-label="Search receipts" autoComplete="off" onChange={(e) => setWords(e.target.value)} />
      </label>
      <div className={m('chips')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" className={m('chip', f === filter && 'on')} aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
      </div>
      <div className={m('card')} style={{ marginTop: 10 }}>
        {runs === null ? <div className={m('li muted')}>Reading your receipts…</div> : null}
        {shown.map((r) => (
          <JobRow key={r.runId} run={r} said={saidOf(records.get(r.runId))} />
        ))}
        {runs !== null && shown.length === 0 ? (
          <div style={{ padding: 16 }}>
            <b style={{ fontWeight: 500 }}>{words.trim() ? `Nothing for “${words.trim()}”` : 'Nothing here yet'}</b>
            <div className={m('muted')} style={{ fontSize: 14, marginTop: 2 }}>
              {words.trim() ? 'Try a name or an amount' : 'Receipts of this kind show up as they happen'}
            </div>
            <Btn
              kind="sm"
              style={{ marginTop: 12 }}
              onClick={() => {
                setWords('');
                setFilter('All');
              }}
            >
              Show All
            </Btn>
          </div>
        ) : null}
      </div>
      {more && shown.length > 0 ? (
        <Btn style={{ marginTop: 12 }} onClick={() => setLimit(limit + PAGE)}>
          Show Older
        </Btn>
      ) : null}
    </Screen>
  );
}

/* ---------------------------------------------------------------- */
/* One receipt                                                       */
/* ---------------------------------------------------------------- */

export function ReceiptSheet({ runId }: { runId: Id }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const nav = useNav();
  const [timeline, setTimeline] = useState<RunTimeline | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const [t, d] = await Promise.all([actions.ask('run.timeline', { runId }), actions.ask('run.get', { runId })]);
    if (t) setTimeline(t);
    else setMissing(true);
    if (d) setDetail(d);
  }, [actions, runId]);

  useEffect(() => {
    if (!state.ready) return undefined;
    void load();
    const again = (): void => void load();
    const offs = [actions.listen('run.updated', (d) => d.run.id === runId && again()), actions.listen('approval.resolved', (d) => d.approval.runId === runId && again())];
    return () => offs.forEach((off) => off());
  }, [actions, load, runId, state.ready]);

  if (timeline) return <ReceiptView t={timeline} detail={detail} />;
  return (
    <>
      <SheetTop back="Receipts" onBack={nav.close} />
      <div className={m('sh-body')}>
        <p className={m('muted')} style={{ margin: '24px 4px' }}>
          {missing ? 'That receipt isn’t here. It may be in another workspace' : 'Reading the receipt…'}
        </p>
      </div>
    </>
  );
}

export function ReceiptView({ t, detail }: { t: RunTimeline; detail: RunDetail | null }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const actions = useActions();
  const { phone } = useExtras();
  const { here } = useComputers();
  const bot = botById(state, t.botId);
  const own = workspaceRuntime(state.engine, state.provider);
  const steps = detail?.steps ?? [];
  const runtime = runRuntime(steps, bot ? botRuntime(bot) : null, detail?.run.route);
  const plan = workPlan(runtime, own);
  const title = t.threadTitle?.trim() || (detail?.run.prompt.split('\n')[0] ?? '').trim() || `${t.botName}’s job`;
  const said = saidOf(t);
  const paid = paidLine(t.approvals ?? []);
  const money = (t.approvals ?? []).filter((a) => a.state === 'granted').map(paymentFacts).find(Boolean) ?? null;
  const facts: Array<readonly [string, string]> = [
    ['Who said yes', approvedByLine(t.approvals ?? [], null) || 'Nobody was asked. Your rules allowed it'],
    ['Model', workName(runtime, state.models, own)],
    ['Changed', changedLine(steps, detail?.toolCalls ?? [])],
    ...(paid ? [['Paid', paid] as const] : []),
    ['Cost', plan ? `On your ${plan === OWN_ACCOUNT_COST ? 'own account' : plan}` : formatUsd(t.totalUsd)],
    ['Time', t.endedAt ? longDuration(t.wallMs) : 'Still going'],
  ];
  const shown = receiptPageSteps(steps, detail?.toolCalls ?? [], t.approvals ?? []);
  const share = async (): Promise<void> => {
    const text = [`Receipt: ${title}`, `${t.botName} · ${new Date(t.endedAt ?? t.startedAt).toLocaleString()}`, ...facts.map(([k, v]) => `${k}: ${v}`)].join('\n');
    const it = globalThis.navigator as Navigator | undefined;
    try {
      if (phone && it?.share) return await it.share({ title: `Receipt: ${title}`, text });
      await it?.clipboard?.writeText(text);
      actions.store.toast('info', 'Copied the receipt');
    } catch {
      /* Closing the share sheet is not a failure. */
    }
  };
  return (
    <>
      <SheetTop
        back={nav.at.name === 'receipts' ? 'Receipts' : 'Back'}
        onBack={nav.close}
        end={
          <button type="button" className={m('pill')} onClick={() => void share()}>
            Share
          </button>
        }
      />
      <div className={m('sh-body')}>
        <div className={m('row')} style={{ gap: 10, margin: '6px 0 4px' }}>
          <Av id={t.botId} name={t.botName} s={40} />
          <span className={m('two grow')}>
            <b style={{ fontSize: 17 }}>{t.botName}</b>
            <small className={m('muted clip')}>
              {whenShort(t.endedAt ?? t.startedAt)} · {here}
            </small>
          </span>
        </div>
        <h1 className={`${m('rd-title')} mob-plain`}>{title}</h1>
        {said ? <span className={m('st rd-st', SAID[said][1])}>{SAID[said][0]}</span> : null}
        {t.error ? (
          <p className={m('muted')} style={{ margin: '10px 0 0' }}>
            {t.error}
          </p>
        ) : null}
        {money ? (
          <>
            <div className={m('big num')} style={{ margin: '14px 0 2px' }}>
              {money.amount}
            </div>
            <div className={m('muted')} style={{ fontSize: 14 }}>
              To {money.to} · from {money.method}
            </div>
          </>
        ) : null}
        <div className={m('card')} style={{ marginTop: 16 }}>
          {facts.map(([k, v]) => (
            <Kv key={k} k={k}>
              {v}
            </Kv>
          ))}
        </div>
        <Sec title="What Happened" />
        {shown.length === 0 ? (
          <p className={m('muted')} style={{ margin: '0 4px' }}>
            {detail ? 'It answered straight away, without any steps' : 'Reading the steps…'}
          </p>
        ) : (
          <div className={m('card rd-steps')}>
            {shown.map((s, i) => {
              const by = s.approval ? saidOnPhone(s.approval) : null;
              return (
                <div key={s.id} className={m('rd-s')}>
                  <i className={m(i === shown.length - 1 && 'last')} />
                  <span className={m('grow two')}>
                    <span>{s.title}</span>
                    {by ? <span className={m('st', by.yes ? 'ap' : 'no')}>{by.text}</span> : s.failed ? <span className={m('st bl')}>It didn’t work</span> : null}
                  </span>
                  {s.at ? <small className={m('muted num')}>{clockOf(s.at)}</small> : null}
                </div>
              );
            })}
          </div>
        )}
        <Limit i="shield">Kept on your computer</Limit>
      </div>
      <div className={m('sh-foot')}>
        <Btn
          onClick={() => {
            nav.close();
            nav.go({ name: 'chat', id: t.threadId });
          }}
        >
          Ask {t.botName} About This
        </Btn>
      </div>
    </>
  );
}

/** "Approved on this phone · 2:41 PM" when this phone said it, else the computer's own line. */
export function saidOnPhone(a: Approval): { text: string; yes: boolean } {
  if (a.decidedVia === 'phone' && (a.state === 'granted' || a.state === 'denied')) {
    const at = a.decidedAt ? ` · ${clockOf(a.decidedAt)}` : '';
    return { text: `${a.state === 'granted' ? 'Approved' : 'Declined'} on this phone${at}`, yes: a.state === 'granted' };
  }
  return decisionLine(a);
}
