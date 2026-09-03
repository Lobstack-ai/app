import { useEffect, useState } from 'react';
import { formatUsd } from '@harness/core';
import type { Run, RunStatus, Step, ToolCall } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatDuration, formatTokens, prettyJson } from '../lib/format.js';
import { ChevronDown, ChevronRight, Refresh } from './Icon.js';
import './runcard.css';

const STATUS: Record<RunStatus, { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: 'quiet' },
  running: { label: 'Running', tone: 'run' },
  awaiting_approval: { label: 'Waiting', tone: 'wait' },
  done: { label: 'Done', tone: 'ok' },
  failed: { label: 'Failed', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'quiet' },
};

const LIVE: RunStatus[] = ['queued', 'running', 'awaiting_approval'];

/**
 * The glyph in the trace's second column.
 *
 * Deliberately typographic rather than pictorial: four characters that line up
 * on the mono grid, so a long trace reads as a column of marks the eye can sort
 * without stopping to identify little drawings.
 */
const GLYPH: Record<Step['kind'], string> = {
  think: '·',
  tool: '»',
  message: '¶',
  error: '!',
};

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

/**
 * The shape of the run, at a glance.
 *
 * One segment per step, width proportional to its latency, coloured by kind.
 * It is the closest thing this product has to a waveform: you can see that a
 * run was six quick tool calls and one long think without opening anything,
 * and a red segment tells you where it went wrong before you read a word.
 */
function Meter({ steps }: { steps: Step[] }): JSX.Element | null {
  if (steps.length === 0) return null;
  const total = steps.reduce((sum, s) => sum + Math.max(s.latencyMs, 0), 0);
  return (
    <span className="meter" aria-hidden="true">
      {steps.map((step) => (
        <span
          key={step.id}
          className={`meter__seg meter__seg--${step.kind}`}
          style={{ flexGrow: total > 0 ? Math.max(step.latencyMs, total * 0.01) : 1 }}
        />
      ))}
    </span>
  );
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
  const ord = String(index).padStart(2, '0');

  const line = (
    <>
      <span className="step__ord">{ord}</span>
      <span className={`step__glyph step__glyph--${step.kind}`} aria-hidden="true">
        {GLYPH[step.kind]}
      </span>
      <span className="step__main">
        <span className="step__text">{step.summary}</span>
        {showToolLabel ? <span className="step__tool">{toolLabel}</span> : null}
      </span>
      <span className="step__model">{step.model ?? ''}</span>
      <span className="step__ms">{step.latencyMs > 0 ? formatDuration(step.latencyMs) : ''}</span>
      <span className="step__cost">{step.costUsd > 0 ? formatUsd(step.costUsd) : '·'}</span>
    </>
  );

  return (
    <li className={`step${failed ? ' is-failed' : ''}${open ? ' is-open' : ''}`}>
      {expandable ? (
        <button
          type="button"
          className="step__line step__line--btn"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {line}
        </button>
      ) : (
        <div className="step__line">{line}</div>
      )}

      {open && toolCall ? (
        <div className="step__detail">
          <div className="step__pane">
            <span className="label">args</span>
            <pre className="code">{prettyJson(toolCall.argsJson)}</pre>
          </div>
          <div className="step__pane">
            <span className="label">
              result{toolCall.ok === false ? ' · failed' : toolCall.ok === null ? ' · pending' : ''}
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
      <div className="run__head">
        <button
          type="button"
          className="run__bar"
          onClick={() => void actions.toggleRun(run.id)}
          aria-expanded={open}
        >
          <span className="run__caret">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
          <span className={`stat stat--${status.tone}`}>
            <span className="stat__pip" />
            {status.label}
          </span>
          <span className="run__spacer" />
          <Meter steps={steps} />
          <span className="run__stat" title="Elapsed">
            {formatDuration(elapsed)}
          </span>
          <span className="run__stat run__stat--dim">
            {stepCount > 0 ? `${stepCount} step${stepCount === 1 ? '' : 's'}` : 'trace'}
          </span>
          <span className="run__stat" title="Estimated from published per-token rates">
            {formatUsd(run.costUsd)}
          </span>
          {run.routineId ? <span className="chip">routine</span> : null}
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
      </div>

      {run.error ? <p className="run__error">{run.error}</p> : null}

      {open ? (
        <div className="run__body">
          {stepCount === 0 ? (
            <p className="run__loading">
              {live ? 'waiting for the first step…' : 'this run recorded no steps'}
            </p>
          ) : (
            <>
              <div className="steps__head" aria-hidden="true">
                <span className="step__ord">#</span>
                <span className="step__glyph" />
                <span className="step__main">step</span>
                <span className="step__model">model</span>
                <span className="step__ms">time</span>
                <span className="step__cost">cost</span>
              </div>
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
            </>
          )}
          <footer className="run__foot">
            <span>{formatTokens(run.tokensIn)} in</span>
            <span>{formatTokens(run.tokensOut)} out</span>
            <span>{formatTokens(run.tokensCached)} cached</span>
            <span className="run__spacer" />
            <span className="run__foot-note">estimated from published per-token rates</span>
          </footer>
        </div>
      ) : null}
    </section>
  );
}
