import { useEffect, useRef, useState } from 'react';
import { formatUsd, type Bot, type Id, type WorkflowRun } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { canvasState } from '../../lib/canvasState.js';
import { formatDuration } from '../../lib/format.js';
import { ArrowOut, Refresh, Spinner, Steps } from '../Icon.js';
import { BotSigil } from '../Sigil.js';
import { Tooltip } from '../Tooltip.js';
import { PaneBar, PaneBody, PaneEmpty, PaneTitle } from './Pane.js';
import { Flow, FlowItem, useNow } from './workflow/parts.js';
import { StatusMark } from './workflow/StatusMark.js';
import { firstLine } from './workflow/recipe.js';
import { MARK_WORDS, runView, simulatedLines, type RunView } from './workflow/history.js';
import './workflow/workflow.css';

/**
 * A workflow run, live (W4): the recipe's steps down the rail, each node lit
 * as its step runs. Done steps say what they did, what it cost and how long
 * it took; a failed one says why, in words, with Resume from here; a step
 * waiting on an approval says so and opens the conversation where it waits.
 * A dry run says on its face that nothing was changed, and lists each step's
 * would-be changes.
 */
export function WorkflowRunTab({ workflowRunId }: { workflowRunId: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [missing, setMissing] = useState(false);
  const [would, setWould] = useState<Record<Id, string[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const asked = useRef(new Set<Id>());

  useEffect(() => {
    let live = true;
    setRun(null);
    setMissing(false);
    void actions.ask('workflow.get', { workflowRunId }).then((r) => {
      if (!live) return;
      if (r) setRun(r);
      else setMissing(true);
    });
    const off = actions.listen('workflow.updated', ({ run: r }) => {
      if (r.id === workflowRunId) setRun(r);
    });
    return () => {
      live = false;
      off();
    };
  }, [actions, workflowRunId]);

  // A dry run's would-be changes, read once per finished step.
  useEffect(() => {
    if (!run?.dryRun) return;
    for (const s of run.state) {
      if (!s.runId || asked.current.has(s.runId) || (s.status !== 'done' && s.status !== 'failed')) continue;
      const runId = s.runId;
      asked.current.add(runId);
      void actions.ask('run.get', { runId }).then((d) => {
        if (d) setWould((w) => ({ ...w, [runId]: simulatedLines(d.toolCalls) }));
      });
    }
  }, [actions, run]);

  const now = useNow(run?.status === 'running');

  if (missing) {
    return (
      <>
        <PaneBar>
          <PaneTitle glyph={<Steps size={15} />} name="Workflow run" />
        </PaneBar>
        <PaneBody>
          <PaneEmpty title="This run is not here any more">It may belong to a schedule that was deleted.</PaneEmpty>
        </PaneBody>
      </>
    );
  }
  if (!run) {
    return (
      <>
        <PaneBar>
          <PaneTitle glyph={<Steps size={15} />} name="Workflow run" meta="Loading…" />
        </PaneBar>
        <PaneBody>
          <div className="wfrun__loading" aria-busy="true" />
        </PaneBody>
      </>
    );
  }

  const routine = state.routines.find((r) => r.id === run.routineId);
  const view = runView(run, now);

  return (
    <WorkflowRunView
      run={run}
      view={view}
      name={routine?.name ?? 'Workflow run'}
      workflowBotId={routine?.botId ?? null}
      bots={state.bots}
      would={would}
      busy={busy}
      onOpenThread={() => void actions.openThread(run.threadId)}
      onOpenRecipe={routine ? () => canvasState.openRoutine(routine.id) : null}
      onCancel={() => {
        setBusy('cancel');
        void actions.ask('workflow.cancel', { workflowRunId: run.id }).then((r) => {
          setBusy(null);
          if (r) setRun(r);
        });
      }}
      onResume={(stepId) => {
        setBusy(stepId);
        void actions.ask('workflow.resume', { workflowRunId: run.id, fromStepId: stepId }).then((r) => {
          setBusy(null);
          if (!r) return;
          // A resume is a new run that keeps what came before; it gets its own tab.
          if (r.id !== run.id) canvasState.openWorkflowRun(r.id);
          else setRun(r);
        });
      }}
    />
  );
}

/** The run, drawn from data alone: everything above is fetching and listening. */
export function WorkflowRunView({
  run,
  view,
  name,
  workflowBotId,
  bots,
  would,
  busy,
  onOpenThread,
  onOpenRecipe,
  onCancel,
  onResume,
}: {
  run: WorkflowRun;
  view: RunView;
  name: string;
  workflowBotId: Id | null;
  bots: Bot[];
  would: Record<Id, string[]>;
  busy: string | null;
  onOpenThread: () => void;
  onOpenRecipe: (() => void) | null;
  onCancel: () => void;
  onResume: (stepId: string) => void;
}): JSX.Element {
  const running = run.status === 'running';
  const meta = [view.status, run.dryRun ? 'Dry run' : null, view.costUsd > 0 ? formatUsd(view.costUsd) : null, view.elapsedMs !== null ? formatDuration(view.elapsedMs) : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <PaneBar label={`${name} run`}>
        <PaneTitle glyph={<StatusMark mark={view.mark} size={15} />} name={name} meta={<span className="tnum">{meta}</span>} />
        {onOpenRecipe ? (
          <button type="button" className="btn btn--sm btn--quiet" onClick={onOpenRecipe}>
            Recipe
          </button>
        ) : null}
        <Tooltip tip="Open the conversation" side="bottom">
          <button type="button" className="btn btn--sm btn--quiet wfrun__thread" aria-label="Open the conversation" onClick={onOpenThread}>
            <ArrowOut size={14} />
          </button>
        </Tooltip>
        {running ? (
          <button type="button" className="btn btn--sm" disabled={busy === 'cancel'} onClick={onCancel}>
            {busy === 'cancel' ? <Spinner /> : null}
            Cancel
          </button>
        ) : null}
      </PaneBar>
      <PaneBody label="Steps">
        <div className="recipe wfrun" data-status={run.status}>
          {run.dryRun ? (
            <div className="wfrun__dry" role="note">
              <p className="wfrun__dry-title">{running ? 'Dry run — nothing will be changed' : 'Dry run — nothing was changed'}</p>
              <p className="flow__detail">
                {running
                  ? 'Reads are real. Anything that would change something is only described, under its step.'
                  : 'Reads were real. Anything that would have changed something is listed under its step instead.'}
              </p>
            </div>
          ) : null}
          <Flow label="Steps, in order">
            {view.steps.map((s) => {
              const other = s.botId && s.botId !== workflowBotId ? bots.find((b) => b.id === s.botId) : undefined;
              const lines = s.runId ? would[s.runId] : undefined;
              return (
                <FlowItem
                  key={s.id}
                  className="wfs wfrun__step"
                  state={s.mark}
                  node={<StatusMark mark={s.mark} size={18} label={MARK_WORDS[s.mark]} />}
                  aside={
                    s.durationMs !== null || s.costUsd > 0 ? (
                      <span className="wfrun__nums tnum">
                        {s.durationMs !== null && s.mark !== 'pending' ? <span>{formatDuration(s.durationMs)}</span> : null}
                        {s.costUsd > 0 ? <span>{formatUsd(s.costUsd)}</span> : null}
                      </span>
                    ) : undefined
                  }
                >
                  <p className="wfs__title">
                    <span className="wfrun__n">{s.n}</span>
                    {s.title}
                    {other ? (
                      <span className="wfs__bot">
                        <BotSigil id={other.id} name={other.name} size={14} />
                        {other.name}
                      </span>
                    ) : null}
                  </p>
                  {s.mark === 'running' && !s.line ? (
                    <p className="wfs__line shimmer">Working on it…</p>
                  ) : s.mark === 'pending' ? (
                    <p className="wfs__line">{firstLine(s.instruction, 140)}</p>
                  ) : s.line ? (
                    <p className={`wfs__line${s.mark === 'failed' ? ' wfs__line--failed' : ''}`}>{s.line}</p>
                  ) : null}

                  {s.mark === 'waiting' ? (
                    <div className="wfrun__ask">
                      <span>
                        Waiting on you · {s.pendingApprovals} approval{s.pendingApprovals === 1 ? '' : 's'}
                      </span>
                      <button type="button" className="btn btn--sm btn--primary" onClick={onOpenThread}>
                        Open
                      </button>
                    </div>
                  ) : null}

                  {s.mark === 'failed' && !running ? (
                    <div className="wfrun__ask">
                      <span>Fix what it says, then run it again from this step. The steps before it keep what they did.</span>
                      <button type="button" className="btn btn--sm" disabled={busy === s.id} onClick={() => onResume(s.id)}>
                        {busy === s.id ? <Spinner /> : <Refresh size={13} />}
                        Resume from here
                      </button>
                    </div>
                  ) : null}

                  {run.dryRun && lines && lines.length > 0 ? (
                    <ul className="wfrun__would" aria-label="What it would have changed">
                      {lines.map((l, i) => (
                        <li key={i}>
                          <span className="wfrun__would-k">Would have</span>
                          {l}
                        </li>
                      ))}
                    </ul>
                  ) : run.dryRun && lines && lines.length === 0 && s.mark === 'done' ? (
                    <p className="flow__detail">Only read; nothing it would have changed.</p>
                  ) : null}
                </FlowItem>
              );
            })}
          </Flow>
        </div>
      </PaneBody>
    </>
  );
}
