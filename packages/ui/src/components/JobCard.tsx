import { useEffect, useState } from 'react';
import { JOB_STATUS_LABEL, jobNeedsPerson, jobProgress, type Id, type Job, type JobPlan } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { botById } from '../state/store.js';
import { BotSigil } from './Sigil.js';
import { Check, Plus, Cross, Steps } from './Icon.js';
import { canvasState } from '../lib/canvasState.js';
import { TasteProposals } from './TastePanel.js';
import { ApprovalHead } from './ApprovalCard.js';
import { formatRelative } from '../lib/format.js';
import './jobcard.css';

/**
 * One delegated job, wherever it is shown: in the conversation it came from,
 * at the top of its own thread, and in Approvals. It follows the job live
 * (`job.updated`) and offers exactly the moves its status allows -- the daemon
 * refuses the rest anyway (core/src/jobs.ts).
 */

export function useJob(jobId: Id): Job | null {
  const actions = useActions();
  const [job, setJob] = useState<Job | null>(null);
  useEffect(() => {
    let live = true;
    void actions.ask('job.get', { jobId }).then((j) => live && j && setJob(j));
    const off = actions.listen('job.updated', ({ job: j }) => {
      if (j.id === jobId) setJob(j);
    });
    return () => {
      live = false;
      off();
    };
  }, [actions, jobId]);
  return job;
}

/**
 * A plan that was approved -- the work is under way, waiting for review, or
 * done -- is a recipe that worked, so it can be kept as a workflow (W3). A
 * plan still waiting for approval has not been trusted yet, so it cannot.
 */
export function canSaveAsWorkflow(job: Pick<Job, 'plan' | 'status'>): boolean {
  return Boolean(job.plan?.steps.length) && (job.status === 'running' || job.status === 'in_review' || job.status === 'done');
}

export function JobCard({ jobId, compact = false }: { jobId: Id; compact?: boolean }): JSX.Element | null {
  const job = useJob(jobId);
  const state = useAppState();
  const actions = useActions();
  const [editing, setEditing] = useState<JobPlan | null>(null);
  const [changes, setChanges] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveName, setSaveName] = useState<string | null>(null);
  if (!job) return <div className="job is-loading">Loading the job…</div>;

  const bot = botById(state, job.ownerBotId);
  const from = job.fromBotId ? botById(state, job.fromBotId) : undefined;
  const progress = jobProgress(job);
  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const openWork = (): void => void actions.openThread(job.threadId);
  const final = job.status === 'done' || job.status === 'discarded' || job.status === 'cancelled' || job.status === 'failed';
  /*
   * UX 16: a plan waiting for a yes is an approval, so it is drawn as one --
   * the same card as a tool's: the agent's Lob in its colour, what, why,
   * Approve (gold) · Edit · Deny. Every other state keeps the job's own card.
   */
  const asking = job.status === 'awaiting_plan' && !compact;
  const decidePlan = (action: 'approve' | 'cancel', plan?: JobPlan): Promise<void> =>
    act(async () => {
      const done = await actions.ask('job.decidePlan', { jobId: job.id, action, ...(plan ? { plan } : {}) });
      // A plan's yes says so the way a tool's does (toastApproved): it used to
      // vanish silently while the Approvals count stayed put.
      if (done !== null && action === 'approve') {
        for (const t of actions.store.getSnapshot().toasts) if (t.mark === 'approved') actions.store.dismissToast(t.id);
        actions.store.toast('info', `Approved: ${job.title}`, { label: 'Watch it work', run: openWork }, 'approved');
      }
    });

  return (
    <section
      className={
        asking
          ? 'apr job--asking'
          : `job is-${job.status}${jobNeedsPerson(job.status) ? ' needs-you' : ''}${compact ? ' is-compact' : ''}`
      }
      aria-label={`Delegated job: ${job.title}`}
    >
      {asking ? (
        <>
          <ApprovalHead
            botId={job.ownerBotId}
            name={bot?.name}
            ask={from ? `Has a plan for what ${from.name} handed over` : 'Has a plan for you to approve'}
            when={formatRelative(job.updatedAt)}
          />
          <h3 className="apr__intent">{job.title}</h3>
          {job.plan?.summary && !editing ? <p className="apr__why apr__why--wrap">{job.plan.summary}</p> : null}
        </>
      ) : (
        <>
          <header className="job__head">
            <BotSigil id={bot?.id} name={bot?.name} size={18} />
            <span className="job__who">
              {from ? `${from.name} handed this to ${bot?.name ?? 'an agent'}` : `Delegated to ${bot?.name ?? 'an agent'}`}
            </span>
            <span className="job__status">{JOB_STATUS_LABEL[job.status]}</span>
          </header>
          <p className="job__title">{job.title}</p>
        </>
      )}

      {job.status === 'planning' ? <p className="job__line">Looking around and writing a plan for you to approve.</p> : null}

      {job.plan && (job.status === 'awaiting_plan' || job.status === 'running' || job.status === 'in_review' || job.status === 'changes_requested') && !compact ? (
        editing ? (
          <PlanEditor plan={editing} onChange={setEditing} />
        ) : (
          <div className="job__plan">
            {job.plan.summary && !asking ? <p className="job__summary">{job.plan.summary}</p> : null}
            <ol className="job__steps">
              {job.plan.steps.map((s, i) => (
                <li key={i} className={s.done ? 'is-done' : undefined}>
                  <span className="job__tick" aria-hidden="true">{s.done ? <Check size={11} /> : i + 1}</span>
                  <span>{s.text}</span>
                </li>
              ))}
            </ol>
            <PlanMeta estimate={job.plan.estimate} tools={job.plan.tools} />
          </div>
        )
      ) : null}

      {job.status === 'running' && progress ? (
        <p className="job__line" role="status">
          Step {Math.min(progress.done + 1, progress.total)} of {progress.total}
        </p>
      ) : null}

      {job.status === 'in_review' && job.resultSummary ? <p className="job__result">{job.resultSummary}</p> : null}
      {job.status === 'failed' && job.resultSummary ? <p className="job__line">{job.resultSummary}</p> : null}
      {job.reviewNote && (job.status === 'planning' || job.status === 'awaiting_plan' || job.status === 'changes_requested') ? (
        <p className="job__note">You asked: {job.reviewNote}</p>
      ) : null}

      {changes !== null ? (
        <div className="job__changes">
          <textarea
            className="field"
            rows={3}
            autoFocus
            placeholder="What should change?"
            value={changes}
            onChange={(e) => setChanges(e.target.value)}
          />
        </div>
      ) : null}

      {asking && state.thread?.id !== job.threadId ? (
        <p className="apr__meta">
          <button type="button" className="apr__context" onClick={openWork}>
            Watch it work
          </button>
        </p>
      ) : null}

      <div className={asking ? 'apr__actions' : 'job__actions'}>
        {asking ? (
          editing ? (
            <>
              <button type="button" className="btn btn--yes btn--tall" disabled={busy} onClick={() => void decidePlan('approve', editing).then(() => setEditing(null))}>
                <Check />
                Approve Edited Plan
              </button>
              <button type="button" className="btn btn--tall" onClick={() => setEditing(null)}>
                Keep the Original
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn--yes btn--tall" disabled={busy} onClick={() => void decidePlan('approve')}>
                <Check />
                Approve
              </button>
              <button type="button" className="btn btn--tall" onClick={() => setEditing(job.plan)}>
                Edit
              </button>
              {/* Deny is set apart from the yes, as on every approval card. It cancels the job. */}
              <span className="apr__actions-gap" />
              <button type="button" className="btn btn--deny btn--tall" disabled={busy} title="Say no to this plan. The job is cancelled." onClick={() => void decidePlan('cancel')}>
                Deny
              </button>
            </>
          )
        ) : null}

        {job.status === 'in_review' && !compact ? (
          changes !== null ? (
            <>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy || !changes.trim()}
                onClick={() => void act(() => actions.ask('job.review', { jobId: job.id, action: 'changes', note: changes })).then(() => setChanges(null))}
              >
                Send Back
              </button>
              <button type="button" className="btn btn--sm" onClick={() => setChanges(null)}>
                Never Mind
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void act(() => actions.ask('job.review', { jobId: job.id, action: 'accept' }))}>
                Accept
              </button>
              <button type="button" className="btn btn--sm" onClick={() => setChanges('')}>
                Request Changes
              </button>
              <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => void act(() => actions.ask('job.review', { jobId: job.id, action: 'discard' }))}>
                Discard
              </button>
            </>
          )
        ) : null}

        {(job.status === 'planning' || job.status === 'running') && !compact ? (
          <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => void act(() => actions.ask('job.cancel', { jobId: job.id }))}>
            Stop
          </button>
        ) : null}

        {canSaveAsWorkflow(job) && !compact && saveName === null ? (
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setSaveName(job.title)}>
            <Steps size={12} />
            Save as Workflow
          </button>
        ) : null}

        {state.thread?.id !== job.threadId && !asking ? (
          <button type="button" className="linkish job__open" onClick={openWork}>
            {final ? 'Open the conversation' : 'Watch it work'}
          </button>
        ) : null}
      </div>

      {saveName !== null ? (
        <form
          className="job__save"
          onSubmit={(e) => {
            e.preventDefault();
            const name = saveName.trim();
            if (!name) return;
            void act(async () => {
              const routine = await actions.ask('workflow.fromJob', { jobId: job.id, name });
              if (!routine) return;
              setSaveName(null);
              actions.store.toast('info', `Saved “${routine.name}” as a workflow, one step per plan step. It is off until you turn it on.`, {
                label: 'Open',
                run: () => canvasState.openRoutine(routine.id),
              });
            });
          }}
        >
          <input
            className="field"
            autoFocus
            aria-label="Name for the workflow"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setSaveName(null);
              }
            }}
          />
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !saveName.trim()}>
            Save
          </button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setSaveName(null)}>
            Cancel
          </button>
        </form>
      ) : null}

      {/* After a review: what the review taught, as a quiet suggestion (E7). Nothing is kept unless kept here. */}
      {!compact && (job.status === 'done' || job.status === 'discarded' || job.status === 'changes_requested') ? (
        <TasteProposals botId={job.ownerBotId} limit={2} compact />
      ) : null}
    </section>
  );
}

/**
 * How long the plan should take, and the tools it uses. In Simple the tool
 * names (`shell`, `post_spreadsheet`) are behind "Show details" (UX 15).
 */
export function PlanMeta({ estimate, tools }: { estimate?: string | null; tools?: readonly string[] | null }): JSX.Element | null {
  const simple = useSimple();
  const [open, setOpen] = useState(false);
  const uses = tools?.length ? <span>Uses {tools.join(', ')}</span> : null;
  if (!estimate && !uses) return null;
  return (
    <p className="job__meta">
      {estimate ? <span>{estimate}</span> : null}
      {simple && uses ? (
        <>
          <button type="button" className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : 'Show details'}
          </button>
          {open ? uses : null}
        </>
      ) : (
        uses
      )}
    </p>
  );
}

function PlanEditor({ plan, onChange }: { plan: JobPlan; onChange: (p: JobPlan) => void }): JSX.Element {
  const set = (i: number, text: string): void => onChange({ ...plan, steps: plan.steps.map((s, j) => (j === i ? { ...s, text } : s)) });
  return (
    <div className="job__edit">
      <ol className="job__steps">
        {plan.steps.map((s, i) => (
          <li key={i}>
            <span className="job__tick" aria-hidden="true">{i + 1}</span>
            <input className="field" value={s.text} aria-label={`Step ${i + 1}`} onChange={(e) => set(i, e.target.value)} />
            <button
              type="button"
              className="job__remove"
              aria-label={`Remove step ${i + 1}`}
              disabled={plan.steps.length <= 1}
              onClick={() => onChange({ ...plan, steps: plan.steps.filter((_, j) => j !== i) })}
            >
              <Cross size={11} />
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="btn btn--quiet btn--sm" onClick={() => onChange({ ...plan, steps: [...plan.steps, { text: '' }] })}>
        <Plus size={11} /> Add a Step
      </button>
    </div>
  );
}
