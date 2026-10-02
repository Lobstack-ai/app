import { useCallback, useEffect, useRef, useState } from 'react';
import { formatUsd, type AutomationRun, type WorkflowRun } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { canvasState } from '../../../lib/canvasState.js';
import { formatDuration, formatRelative } from '../../../lib/format.js';
import { Tooltip } from '../../Tooltip.js';
import { ArrowOut } from '../../Icon.js';
import { SkeletonRows } from '../../Skeleton.js';
import { PaneEmpty } from '../Pane.js';
import { StatusMark } from './StatusMark.js';
import { durationMs, groupHistory, markOfRun, MARK_WORDS, type HistoryEntry, type Mark } from './history.js';

/*
 * History (A2): every run of a routine or trigger, newest first. A workflow's
 * step runs fold under the run they belong to. A row opens the conversation
 * the run happened in; a workflow run opens in its own tab.
 */

export function AutomationHistory({ kind, id }: { kind: 'routine' | 'trigger'; id: string }): JSX.Element {
  const actions = useActions();
  const [data, setData] = useState<{ runs: AutomationRun[]; workflows: WorkflowRun[] } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (): Promise<void> => {
    const [runs, workflows] = await Promise.all([
      kind === 'routine' ? actions.ask('routine.runs', { routineId: id, limit: 50 }) : actions.ask('trigger.runs', { triggerId: id, limit: 50 }),
      kind === 'routine' ? actions.ask('workflow.list', { routineId: id, limit: 20 }) : Promise.resolve([] as WorkflowRun[]),
    ]);
    setData({ runs: runs ?? [], workflows: workflows ?? [] });
  }, [actions, kind, id]);

  useEffect(() => {
    void load();
    // A burst of updates (a workflow moving step to step) is one re-read.
    const soon = (): void => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(), 400);
    };
    const offs = [
      actions.listen('routine.updated', ({ routine }) => kind === 'routine' && routine.id === id && soon()),
      actions.listen('trigger.updated', ({ trigger }) => kind === 'trigger' && trigger.id === id && soon()),
      actions.listen('workflow.updated', ({ run }) => kind === 'routine' && run.routineId === id && soon()),
    ];
    return () => {
      for (const off of offs) off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [actions, load, kind, id]);

  if (!data) {
    return (
      <div className="hist hist--loading" aria-busy="true">
        <SkeletonRows rows={5} />
      </div>
    );
  }

  return (
    <HistoryList
      entries={groupHistory(data.runs, data.workflows)}
      now={Date.now()}
      onOpenThread={(threadId) => void actions.openThread(threadId)}
      onOpenRun={(workflowRunId) => canvasState.openWorkflowRun(workflowRunId)}
      kind={kind}
    />
  );
}

function exact(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function Meta({
  mark,
  startedAt,
  endedAt,
  costUsd,
  dryRun,
  test,
  now,
}: {
  mark: Mark;
  startedAt: string;
  endedAt: string | null;
  costUsd: number;
  dryRun: boolean;
  test: boolean;
  now: number;
}): JSX.Element {
  const ms = mark === 'refused' || mark === 'skipped' ? null : durationMs(startedAt, endedAt, now);
  const parts: JSX.Element[] = [
    <span key="state" className="hist__state">
      {MARK_WORDS[mark]}
    </span>,
    <Tooltip key="when" tip={exact(startedAt)}>
      <time dateTime={startedAt}>{formatRelative(startedAt, now)}</time>
    </Tooltip>,
  ];
  if (ms !== null && ms > 0) parts.push(<span key="ms" className="tnum">{formatDuration(ms)}</span>);
  if (costUsd > 0) parts.push(<span key="usd" className="tnum">{formatUsd(costUsd)}</span>);
  return (
    <span className="hist__meta">
      {parts.flatMap((p, i) => (i === 0 ? [p] : [<span key={`sep${i}`} className="hist__sep" aria-hidden="true">·</span>, p]))}
      {dryRun ? <span className="hist__tag">Dry run</span> : null}
      {test ? <span className="hist__tag">Test</span> : null}
    </span>
  );
}

export function HistoryList({
  entries,
  now,
  onOpenThread,
  onOpenRun,
  kind,
}: {
  entries: HistoryEntry[];
  now: number;
  onOpenThread: (threadId: string) => void;
  onOpenRun: (workflowRunId: string) => void;
  kind: 'routine' | 'trigger';
}): JSX.Element {
  if (entries.length === 0) {
    return (
      <PaneEmpty title="No runs yet">
        {kind === 'routine'
          ? 'Each run shows here when it happens: what it said, how long it took and what it cost.'
          : 'Each event shows here when it arrives: the run it started, or why it was turned away.'}
      </PaneEmpty>
    );
  }
  return (
    <ul className="hist" aria-label="Runs, newest first">
      {entries.map((e) =>
        e.kind === 'run' ? (
          <li key={`${e.key}:${e.run.startedAt}`} className="hist__item">
            <RunRow
              mark={e.mark}
              summary={e.run.summary}
              threadId={e.run.threadId}
              onOpen={onOpenThread}
              meta={<Meta mark={e.mark} startedAt={e.run.startedAt} endedAt={e.run.endedAt} costUsd={e.run.costUsd} dryRun={e.run.dryRun} test={e.run.test} now={now} />}
            />
          </li>
        ) : (
          <li key={e.key} className="hist__item hist__item--wf">
            <div className="hist__row hist__row--wf">
              <button type="button" className="hist__main" onClick={() => onOpenRun(e.workflowRunId)}>
                <StatusMark mark={e.mark} />
                <span className="hist__body">
                  <span className="hist__summary">{workflowLine(e)}</span>
                  <Meta mark={e.mark} startedAt={e.startedAt} endedAt={e.endedAt} costUsd={e.costUsd} dryRun={e.dryRun} test={e.test} now={now} />
                </span>
              </button>
              <button type="button" className="btn btn--sm hist__open" onClick={() => onOpenRun(e.workflowRunId)}>
                Open Run
                <ArrowOut size={12} />
              </button>
            </div>
            <ol className="hist__steps">
              {e.steps.map((s, i) => (
                <li key={s.run.runId ?? i}>
                  <RunRow
                    small
                    mark={markOfRun(s.run)}
                    title={s.title}
                    summary={s.run.summary}
                    threadId={s.run.threadId}
                    onOpen={onOpenThread}
                    meta={null}
                    cost={s.run.costUsd}
                  />
                </li>
              ))}
            </ol>
          </li>
        ),
      )}
    </ul>
  );
}

/** A workflow run in one line: how far it got, in the person's words. */
export function workflowLine(e: Extract<HistoryEntry, { kind: 'workflow' }>): string {
  const at = e.steps.length;
  const of = `${at} of ${e.total}`;
  switch (e.mark) {
    case 'done':
      return e.total === 1 ? 'The one step done' : `All ${e.total} steps done`;
    case 'running':
      return `Step ${of} running`;
    case 'waiting':
      return `Waiting on you at step ${of}`;
    case 'failed':
      return `Stopped at step ${of}`;
    case 'cancelled':
      return `Cancelled at step ${of}`;
    default:
      return `Workflow run, ${of} steps`;
  }
}

function RunRow({
  mark,
  title,
  summary,
  threadId,
  onOpen,
  meta,
  small = false,
  cost,
}: {
  mark: Mark;
  title?: string;
  summary: string | null;
  threadId: string | null;
  onOpen: (threadId: string) => void;
  meta: JSX.Element | null;
  small?: boolean;
  cost?: number;
}): JSX.Element {
  const body = (
    <>
      <StatusMark mark={mark} size={small ? 12 : 14} />
      <span className="hist__body">
        <span className="hist__summary">
          {meta ? null : <span className="sr-only">{MARK_WORDS[mark]}: </span>}
          {title ? <span className="hist__title">{title}</span> : null}
          {summary ?? (title ? '' : MARK_WORDS[mark])}
        </span>
        {meta}
      </span>
      {cost !== undefined && cost > 0 ? <span className="hist__cost tnum">{formatUsd(cost)}</span> : null}
    </>
  );
  return threadId ? (
    <button
      type="button"
      className={`hist__row hist__main${small ? ' hist__row--step' : ''}`}
      onClick={() => onOpen(threadId)}
      title="Open the conversation"
    >
      {body}
    </button>
  ) : (
    <div className={`hist__row hist__main is-static${small ? ' hist__row--step' : ''}`}>{body}</div>
  );
}
