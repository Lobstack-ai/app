import { useEffect, useState } from 'react';
import type { Approval, RunUndoPlan } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, presenceFor } from '../../state/store.js';
import { G, p } from '../p.js';
import { Btn, Link } from '../parts.js';
import { ApprovalCard } from './Approval.js';
import { Bar, StepMark, StepRow } from './Cards.js';
import { jobsAt, type Laid } from './jobWords.js';
import { PutBack, type Changed } from './PutBack.js';

const clock = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');

/** Home › Jobs: every step shows who has it, what's next and what needs you. */
export function Jobs({ jobs }: { jobs: readonly Laid[] }): JSX.Element {
  const over = jobs.filter((j) => j.relay.state === 'done' || j.relay.state === 'stopped');
  return (
    <div className={p('jbs')}>
      <div className={p('sh')}>
        <b>Jobs</b>
        {over.length > 1 ? <Link onClick={() => jobsAt.clear(over.map((j) => j.id))}>Clear Finished</Link> : null}
      </div>
      {jobs.map((j) => (
        <Job key={j.id} job={j} />
      ))}
    </div>
  );
}

function Job({ job }: { job: Laid }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const relay = job.relay;
  const steps = relay.steps;
  const n = steps.length;
  const over = relay.state === 'done' || relay.state === 'stopped';
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  /* "Not Now" to a step that hadn't started: nothing is asked of the service until you ask again or skip it. */
  const [no, setNo] = useState(false);
  const name = (id: string): string => botById(state, id)?.name ?? 'An agent';
  const ask = (runId: string | null): Approval | undefined => (runId ? state.pendingApprovals.find((a) => a.runId === runId) : undefined);
  const done = steps.filter((s) => s.status === 'done' || s.status === 'skipped' || (s.status === 'failed' && over)).length;
  const at = steps.findIndex((s) => s.status === 'working' || s.status === 'waiting' || (s.status === 'failed' && !over) || (s.status === 'asked' && !over));
  const cur = at >= 0 ? steps[at] : undefined;
  const paused = relay.state === 'held' && relay.hold === 'paused';
  const waits = relay.state === 'held' && relay.hold === 'yes';
  const waiting = Boolean(cur && (ask(cur.runId) || cur.status === 'asked' || (waits && !no)));

  const act = async (method: 'relay.continue' | 'relay.pause' | 'relay.stop', more: { retry?: boolean; skip?: boolean } = {}): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const got = method === 'relay.continue' ? await actions.ask(method, { messageId: job.id, ...more }) : await actions.ask(method, { messageId: job.id });
    setBusy(false);
    setNo(false);
    if (!got) return;
    jobsAt.put(got);
    if (method === 'relay.stop') actions.store.toast('info', 'Job stopped. Nothing else will be sent');
  };
  const open = (): void => void actions.openThread(job.threadId);

  const say = over
    ? `${relay.state === 'done' ? 'Finished' : 'Stopped'} ${clock(relay.endedAt)}`.trim()
    : paused
      ? 'Paused'
      : waiting
        ? 'Waiting for you'
        : no
          ? 'You said not now'
          : cur?.status === 'failed'
            ? 'It ran into a problem'
            : cur && presenceFor(state, cur.botId).budgetPaused
              ? `${name(cur.botId)} is paused`
              : !cur
                ? 'Finishing'
                : n > 1
                  ? `Step ${done + 1} of ${n}`
                  : `${name(cur.botId)} is on it`;

  if (over && !show)
    return (
      <div className={p('jb over')}>
        <div className={p('jb-h')}>
          <StepMark s={relay.state === 'done' ? 'done' : 'skip'} />
          <button type="button" className={p('two grow jb-t')} onClick={() => setShow(true)}>
            <b>{job.bodyMd}</b>
            <small className={p('muted')}>{say}</small>
          </button>
          <BackButton job={job} />
          <Btn onClick={open}>Open</Btn>
          <Btn kind="ghost icon" aria-label="Clear from Home" title="Clear from Home" onClick={() => jobsAt.clear([job.id])}>
            <G i="x" s={14} />
          </Btn>
        </div>
      </div>
    );

  return (
    <div className={p('jb')} role="group" aria-label={job.bodyMd}>
      <div className={p('jb-h')}>
        <span className={p('two grow')}>
          <b>{job.bodyMd}</b>
          <small className={p(waiting && !over ? 'amb' : 'muted')}>{say}</small>
        </span>
        {over ? (
          <Btn kind="ghost" onClick={() => setShow(false)}>
            Close
          </Btn>
        ) : (
          <>
            <Btn kind="ghost icon" disabled={busy || (relay.state === 'held' && !paused)} aria-label={paused ? 'Resume' : 'Pause'} title={paused ? 'Resume' : 'Pause'} onClick={() => void act(paused ? 'relay.continue' : 'relay.pause')}>
              <G d={paused ? 'M8 5l11 7-11 7z' : 'M8 6v12M16 6v12'} s={16} />
            </Btn>
            <Btn kind="ghost" disabled={busy} onClick={() => void act('relay.stop')}>
              Stop
            </Btn>
          </>
        )}
      </div>
      {n > 1 ? <Bar done={done} of={n} /> : null}
      <div className={p('jb-l', n === 1 && 'one')}>
        {steps.map((s, i) => {
          const card = s.status === 'working' ? ask(s.runId) : undefined;
          const soft = waits && i === at && !no;
          const st = s.status === 'done' ? 'done' : s.status === 'skipped' ? 'skip' : card || soft || (s.status === 'asked' && !over) ? 'wait' : s.status === 'failed' || (no && i === at) ? 'held' : s.status === 'working' ? 'work' : s.status === 'asked' ? 'done' : 'next';
          const held = !over && ((s.status === 'failed' && i === at) || (no && i === at) || s.status === 'asked');
          if (n === 1 && !card && !held && !soft) return null;
          return (
            <div key={i} className={p('jb-s', st)}>
              {n > 1 ? <StepRow s={st} text={s.part} bot={botById(state, s.botId)} onBot={() => (s.messageId ? void actions.openThreadAt(job.threadId, s.messageId) : void actions.openBot(s.botId))} /> : null}
              {card ? <ApprovalCard approval={card} away /> : null}
              {soft ? (
                <div className={p('card apr')} role="group" aria-label={`${name(s.botId)} needs your yes. ${s.part}`}>
                  <div className={p('apr-h')}>
                    <G i="check" s={14} />
                    <span>{name(s.botId)} needs your yes</span>
                  </div>
                  <div className={p('apr-b')}>
                    <div className={p('apr-t')}>{s.part}</div>
                    <div className={p('apr-x')}>You wanted to say yes before this step. Nothing is sent or paid</div>
                  </div>
                  <div className={p('row g8 apr-f')}>
                    <button type="button" className={p('btn gold')} disabled={busy} onClick={() => void act('relay.continue')}>
                      Approve
                    </button>
                    <Btn kind="ghost" onClick={() => setNo(true)}>
                      Not Now
                    </Btn>
                  </div>
                </div>
              ) : null}
              {held ? (
                <div className={p('jb-q')}>
                  <span className={p('muted grow')}>{s.status === 'asked' ? `${name(s.botId)} asked you something` : s.error && s.status === 'failed' ? s.error : n > 1 ? 'The steps after this one wait' : 'Nothing was sent'}</span>
                  {s.status === 'asked' ? (
                    <>
                      <Btn kind="white" onClick={() => void (s.messageId ? actions.openThreadAt(job.threadId, s.messageId) : actions.openThread(job.threadId))}>
                        Answer It
                      </Btn>
                      <Btn kind="ghost" disabled={busy} onClick={() => void act('relay.continue')}>
                        Carry On
                      </Btn>
                    </>
                  ) : (
                    <>
                      <Btn disabled={busy} onClick={() => (no ? setNo(false) : void act('relay.continue', { retry: true }))}>
                        {no ? 'Ask Again' : 'Try Again'}
                      </Btn>
                      {n > 1 ? (
                        <Btn kind="ghost" disabled={busy} onClick={() => void act('relay.continue', no ? { skip: true } : {})}>
                          Skip This Step
                        </Btn>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Put It Back, when a finished job left files that can go back. */
function BackButton({ job }: { job: Laid }): JSX.Element | null {
  const actions = useActions();
  const runs = job.relay.steps.flatMap((s) => (s.runId ? [{ runId: s.runId, botId: s.botId }] : []));
  const [found, setFound] = useState<{ runId: string; botId: string; plan: RunUndoPlan } | null>(null);
  const [open, setOpen] = useState(false);
  const read = async (): Promise<void> => {
    for (const r of [...runs].reverse()) {
      const plan = await actions.undoPlan(r.runId);
      if (plan?.state === 'available') return setFound({ ...r, plan });
    }
    setFound(null);
  };
  useEffect(() => void read(), [job.id, job.relay.state]);
  if (!found) return null;
  const changed: Changed = { plan: found.plan, gone: [], acted: true, can: found.plan.files.length, words: '', read };
  return (
    <>
      <Btn kind="ghost" onClick={() => setOpen(true)}>
        Put It Back
      </Btn>
      {open ? <PutBack runId={found.runId} botId={found.botId} title={job.bodyMd} at={job.relay.endedAt ?? job.createdAt} changed={changed} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
