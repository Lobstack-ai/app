import { useEffect, useState } from 'react';
import { formatUsd } from '@harness/core';
import type { Run, RunStatus, Step, ToolCall } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatDuration, formatTokens, prettyJson } from '../lib/format.js';
import { ChevronDown, ChevronRight, Refresh, Spark, Speech, Alert, Wrench } from './Icon.js';
import './runcard.css';

const STATUS: Record<RunStatus, { label: string; cls: string }> = {
  queued: { label: 'Queued', cls: 'chip' },
  running: { label: 'Running', cls: 'chip chip--run' },
  awaiting_approval: { label: 'Waiting on you', cls: 'chip chip--wait' },
  done: { label: 'Done', cls: 'chip chip--ok' },
  failed: { label: 'Failed', cls: 'chip chip--bad' },
  cancelled: { label: 'Cancelled', cls: 'chip' },
};

const LIVE: RunStatus[] = ['queued', 'running', 'awaiting_approval'];

/** Ticks once a second, but only while a run is actually live. */
function useElapsed(run: Run): number {
  const live = LIVE.includes(run.status);
  const [, force] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  const end = run.endedAt ? Date.parse(run.endedAt) : Date.now();
  return Math.max(0, end - Date.parse(run.startedAt));
}

function StepIcon({ kind }: { kind: Step['kind'] }): JSX.Element {
  if (kind === 'tool') return <Wrench />;
  if (kind === 'message') return <Speech />;
  if (kind === 'error') return <Alert />;
  return <Spark />;
}

function StepRow({
  step,
  toolCall,
  runId,
  index,
}: {
  step: Step;
  toolCall: ToolCall | undefined;
  runId: string;
  /** Position in the trace, 1-based. The daemon's ordinals start at zero. */
  index: number;
}): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const expandable = Boolean(toolCall);
  const failed = step.kind === 'error' || toolCall?.ok === false;
  // The daemon summarises a tool step as "server/tool", so naming the call
  // again on the right of the same row says nothing twice.
  const toolLabel = toolCall ? `${toolCall.server}/${toolCall.tool}` : '';
  const showToolLabel = Boolean(toolCall) && !step.summary.startsWith(toolLabel);

  return (
    <li className={`step${failed ? ' step--failed' : ''}`}>
      <div className="step__line">
        <span className="step__ord num">{index}</span>
        <span className={`step__icon step__icon--${step.kind}`}>
          <StepIcon kind={step.kind} />
        </span>
        {expandable ? (
          <button
            type="button"
            className="step__summary step__summary--btn"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <span className="step__caret">{open ? <ChevronDown /> : <ChevronRight />}</span>
            <span className="step__text">{step.summary}</span>
            {showToolLabel ? <span className="step__tool mono">{toolLabel}</span> : null}
          </button>
        ) : (
          <span className="step__summary">
            <span className="step__text">{step.summary}</span>
          </span>
        )}
        <span className="step__model mono">{step.model ?? ''}</span>
        <span className="step__cost num">{step.costUsd > 0 ? formatUsd(step.costUsd) : '—'}</span>
      </div>

      {open && toolCall ? (
        <div className="step__detail">
          <div className="step__pane">
            <span className="label">Arguments</span>
            <pre className="code">{prettyJson(toolCall.argsJson)}</pre>
          </div>
          <div className="step__pane">
            <span className="label">
              Result{toolCall.ok === false ? ' — failed' : toolCall.ok === null ? ' — pending' : ''}
            </span>
            <pre className="code">
              {toolCall.resultJson ? prettyJson(toolCall.resultJson) : 'No result yet.'}
            </pre>
          </div>
        </div>
      ) : null}

      {failed ? (
        <div className="step__resume">
          <button
            type="button"
            className="btn"
            onClick={() => void actions.resumeFromStep(runId, step.id)}
          >
            <Refresh />
            Resume from here
          </button>
          <span className="hint">Forks the run and continues from step {index}.</span>
        </div>
      ) : null}
    </li>
  );
}

export function RunCard({ run }: { run: Run }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const detail = state.runDetails[run.id];
  const open = state.expandedRuns[run.id] === true;
  const elapsed = useElapsed(run);
  const status = STATUS[run.status];
  const steps = detail?.steps ?? [];
  const stepCount = steps.length;
  const live = LIVE.includes(run.status);

  return (
    <section className={`run run--${run.status}${open ? ' is-open' : ''}`}>
      <header className="run__head">
        <button
          type="button"
          className="run__bar"
          onClick={() => void actions.toggleRun(run.id)}
          aria-expanded={open}
        >
          <span className="run__caret">{open ? <ChevronDown /> : <ChevronRight />}</span>
          <span className={status.cls}>{status.label}</span>
          <span className="run__stat num" title="Elapsed">
            {formatDuration(elapsed)}
          </span>
          <span className="run__sep" />
          <span className="run__stat">
            {stepCount > 0 ? `${stepCount} step${stepCount === 1 ? '' : 's'}` : 'trace'}
          </span>
          <span className="run__sep" />
          <span className="run__stat num" title="Estimated from published per-token rates">
            {formatUsd(run.costUsd)}
          </span>
          {run.routineId ? <span className="chip">routine</span> : null}
          <span className="run__spacer" />
        </button>
        {live ? (
          <button
            type="button"
            className="run__interrupt"
            onClick={() => void actions.interrupt(run.id)}
          >
            Stop
          </button>
        ) : null}
      </header>

      {run.error ? <p className="run__error">{run.error}</p> : null}

      {open ? (
        <div className="run__body">
          {stepCount === 0 ? (
            <p className="run__loading">
              {live ? 'Waiting for the first step…' : 'This run recorded no steps.'}
            </p>
          ) : (
            <ol className="steps">
              {steps.map((step, i) => (
                <StepRow
                  key={step.id}
                  step={step}
                  index={i + 1}
                  toolCall={detail?.toolCalls.find((t) => t.stepId === step.id)}
                  runId={run.id}
                />
              ))}
            </ol>
          )}
          <footer className="run__foot">
            <span className="num">{formatTokens(run.tokensIn)} in</span>
            <span className="num">{formatTokens(run.tokensOut)} out</span>
            <span className="num">{formatTokens(run.tokensCached)} cached</span>
            <span className="run__spacer" />
            <span>Costs are estimates from published per-token rates.</span>
          </footer>
        </div>
      ) : null}
    </section>
  );
}
