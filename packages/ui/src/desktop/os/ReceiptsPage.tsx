import { useEffect, useMemo, useState } from 'react';
import type { LedgerRun, RunTimeline } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { copyText } from '../../lib/clipboard.js';
import { formatCents } from '../../lib/format.js';
import { approvedByLine } from '../../lib/receiptPage.js';
import { runRuntime, workName, workPlan } from '../../lib/runtimes.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { botRuntime } from '@harness/core';
import { G, p } from '../p.js';
import { Body, Btn, Grow, Head, Nothing } from '../parts.js';

/** Lobstack › Receipts: every job that finished, and beside it who said yes, what it ran on and what it cost. */

const PAGE = 60;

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
const nameOf = (r: LedgerRun): string => r.threadTitle?.trim() || r.prompt || 'A job';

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

export function ReceiptsPage({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const [runs, setRuns] = useState<LedgerRun[] | null>(null);
  const [records, setRecords] = useState<ReadonlyMap<string, RunTimeline>>(new Map());
  const [limit, setLimit] = useState(PAGE);
  const [more, setMore] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<string | null>(null);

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

  const shown = useMemo(() => (runs ?? []).filter((r) => filter === 'all' || saidOf(records.get(r.runId)) === filter), [runs, filter, records]);
  const one = shown.find((r) => r.runId === picked) ?? shown[0];
  const today = (runs ?? []).filter((r) => new Date(r.endedAt ?? r.startedAt).toDateString() === new Date().toDateString()).length;
  const record = one ? records.get(one.runId) : undefined;
  const bot = one ? botById(state, one.botId) : undefined;
  const runtime = one ? runRuntime(record?.entries ?? [], bot ? botRuntime(bot) : null) : null;
  const said = saidOf(record);
  const facts: Array<readonly [string, string]> = one
    ? [
        ['Agent', one.botName],
        ['Decided by', record ? approvedByLine(record.approvals ?? [], null) || 'Nobody was asked' : 'Reading…'],
        ['Model', workName(runtime, state.models, own)],
        ['Cost', workPlan(runtime, own) ?? costOf(one)],
        ['Steps', String(one.steps)],
      ]
    : [];

  return (
    <>
      <Head title="Receipts" sub={runs ? `${today} today · kept on this computer` : undefined}>
        <Grow />
      </Head>
      <div className={p('row g8 fbar')}>
        {FILTERS.map(([id, name]) => (
          <button key={id} type="button" className={p('pill', filter === id && 'on')} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {name}
          </button>
        ))}
      </div>
      {runs !== null && runs.length === 0 ? (
        <Body front={front}>
          <Nothing i="receipt" title="No Receipts Yet">
            When an agent finishes a job, what it did and what it cost is kept here
          </Nothing>
        </Body>
      ) : (
        <div className={p('rsplit')}>
          <Body front={front} className="scroll rlist">
            {runs === null ? <p className={p('muted pad20')}>Reading your receipts…</p> : null}
            {byDay(shown).map((d) => (
              <div key={d.day}>
                {d.day === 'Today' ? null : <div className={p('cap')}>{d.day}</div>}
                {d.runs.map((r) => {
                  const what = saidOf(records.get(r.runId));
                  return (
                    <button key={r.runId} type="button" className={p('rrow wide', one?.runId === r.runId && 'sel')} aria-current={one?.runId === r.runId ? 'true' : undefined} onClick={() => setPicked(r.runId)} onDoubleClick={() => actions.setView({ kind: 'run', runId: r.runId })}>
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
            {runs !== null && shown.length === 0 ? <p className={p('muted pad20')}>None like that here</p> : null}
            {more ? (
              <div className={p('pad20')}>
                <Btn onClick={() => setLimit(limit + PAGE)}>Show Older</Btn>
              </div>
            ) : null}
          </Body>
          {one ? (
            <aside className={p('rdet')} aria-label={nameOf(one)}>
              <div className={p('row g8')}>
                <BotSigil id={one.botId} name={one.botName} size={32} />
                <span className={p('two')}>
                  <b>{nameOf(one)}</b>
                  <small style={{ color: said ? SAID_COLOR[said] : 'var(--t3)' }}>
                    {said ? `${SAID[said]} · ` : ''}
                    {clock(one.endedAt ?? one.startedAt)}
                  </small>
                </span>
              </div>
              {facts.map(([k, v]) => (
                <div key={k} className={p('frow')}>
                  <span className={p('muted')}>{k}</span>
                  <span>{v}</span>
                </div>
              ))}
              <div className={p('row g8')} style={{ marginTop: 'auto' }}>
                <Btn kind="white" onClick={() => actions.setView({ kind: 'run', runId: one.runId })}>
                  See Every Step
                </Btn>
                <Btn
                  onClick={() =>
                    void copyText([nameOf(one), ...facts.map(([k, v]) => `${k}: ${v}`), `When: ${new Date(one.endedAt ?? one.startedAt).toLocaleString()}`].join('\n')).then((ok) =>
                      actions.store.toast(ok ? 'info' : 'warn', ok ? 'Copied' : 'Couldn’t copy. Try again'),
                    )
                  }
                >
                  <G i="copy" s={14} />
                  &nbsp;Copy as Text
                </Btn>
              </div>
            </aside>
          ) : null}
        </div>
      )}
    </>
  );
}
