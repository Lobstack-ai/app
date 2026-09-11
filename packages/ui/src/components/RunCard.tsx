import { useEffect, useState } from 'react';
import { describeSaving, formatUsd, UNPRICED_LABEL } from '@harness/core';
import type { Run, RunStatus, Step, ToolCall } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatDuration, formatTokens, prettyJson } from '../lib/format.js';
import { ChevronDown, ChevronRight, Refresh } from './Icon.js';
import './runcard.css';

/**
 * What a run is called, in words a person would use.
 *
 * `tone` decides whether the line is quiet (`text-muted`), amber (a human is
 * needed) or red (it broke). Everything else about a finished run is metadata,
 * and metadata does not get colour.
 */
const STATUS: Record<RunStatus, { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: 'quiet' },
  running: { label: 'Working', tone: 'quiet' },
  awaiting_approval: { label: 'Needs you', tone: 'wait' },
  done: { label: 'Done', tone: 'quiet' },
  failed: { label: 'Failed', tone: 'bad' },
  cancelled: { label: 'Stopped', tone: 'quiet' },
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

/** What each kind of step is, for the dot's tooltip and its screen-reader name. */
const KIND_LABEL: Record<Step['kind'], string> = {
  think: 'Thought',
  tool: 'Tool call',
  message: 'Reply',
  error: 'Error',
};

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

  /*
   * The receipt, on the step line.
   *
   * Three states, and only the first two used to exist:
   *
   *   nothing        this step never called a model
   *   a figure       priced, either by the engine or by our own rate card
   *   "unpriced"     a model call nobody could put a number on
   *
   * The third is why `costUsd` is nullable. `step.costUsd > 0` hid it: a call to
   * anything outside the six-model rate card scored zero, failed that test, and
   * rendered as though no money had moved. An empty cell is not a smaller
   * mistake than a wrong number -- it is the same mistake, silently.
   */
  const calledAModel = step.tokensIn > 0 || step.tokensOut > 0 || step.model !== null;
  const cost =
    step.costUsd !== null
      ? step.costUsd > 0
        ? formatUsd(step.costUsd)
        : ''
      : calledAModel
        ? UNPRICED_LABEL
        : '';
  const saving = describeSaving(step);
  const served = step.servedModel;
  const routed = served !== null && step.requestedModel !== null && served !== step.requestedModel;

  const line = (
    <>
      <span
        className={`step__kind step__kind--${step.kind}`}
        title={KIND_LABEL[step.kind]}
        aria-hidden="true"
      />
      <span className="step__text">{step.summary}</span>
      <span className="step__model">{served ?? step.model ?? ''}</span>
      <span
        className={`step__cost${step.costUsd === null && calledAModel ? ' step__cost--unpriced' : ''}`}
        title={
          step.costUsd === null && calledAModel
            ? 'The engine served this call and did not price it. No cost is claimed.'
            : step.priced === true
              ? 'From the engine’s own receipt, not an estimate.'
              : undefined
        }
      >
        {cost}
      </span>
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

      {/*
        The routing and the saving, under the step that did it.
        `describeSaving` decides the word: "saved" only when the caller named
        the model it did not get, "vs ceiling" when the choice was delegated and
        the engine measured against the priciest model the plan allows. Nobody
        asked to be measured against that one, so the two may not read the same.
      */}
      {routed || saving ? (
        <p className="step__receipt">
          {routed ? (
            <span className="step__routed">
              asked {step.requestedModel} · served {served}
            </span>
          ) : null}
          {saving ? (
            <span
              className={`step__saving step__saving--${saving.label === 'saved' ? 'named' : 'ceiling'}`}
              {...(saving.note ? { title: saving.note } : {})}
            >
              {saving.label} {formatUsd(saving.usd)}
            </span>
          ) : null}
          {step.requestId ? <span className="step__reqid">{step.requestId}</span> : null}
        </p>
      ) : null}

      {/* Mono is legitimate here and only here: this is the call, as sent. */}
      {open && toolCall ? (
        <div className="step__detail">
          <div className="step__pane">
            <span className="label">Arguments</span>
            <pre className="code">{prettyJson(toolCall.argsJson)}</pre>
          </div>
          <div className="step__pane">
            <span className="label">
              {toolCall.ok === false
                ? 'Result — failed'
                : toolCall.ok === null
                  ? 'Result — pending'
                  : 'Result'}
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

/**
 * A run, under the message it produced.
 *
 * Collapsed it is one line of quiet text -- no border, no card, no chip, no
 * meter -- because the accounting for an answer is not as important as the
 * answer. Expanded it becomes an indented list of steps, and a tool step can
 * open once more onto what was actually sent and returned.
 */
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

  // One line, assembled from whatever is actually known. A run with no steps
  // and no cost says "Working · 2s" rather than padding itself out with zeros.
  const parts: string[] = [status.label];
  if (stepCount > 0) parts.push(`${stepCount} step${stepCount === 1 ? '' : 's'}`);
  if (elapsed > 0) parts.push(formatDuration(elapsed));
  if (run.costUsd > 0) parts.push(formatUsd(run.costUsd));
  // A partial total must not read as a complete one.
  if (run.unpricedCalls > 0) {
    parts.push(`+${run.unpricedCalls} ${UNPRICED_LABEL}`);
  }
  if (run.savingsUsd > 0) parts.push(`saved ${formatUsd(run.savingsUsd)}`);
  if (run.routineId) parts.push('routine');

  return (
    <section className={`run run--${run.status}${open ? ' is-open' : ''}`}>
      <div className="run__head">
        <button
          type="button"
          className={`run__line run__line--${status.tone}`}
          onClick={() => void actions.toggleRun(run.id)}
          aria-expanded={open}
        >
          <span className="run__caret" aria-hidden="true">
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </span>
          <span className="run__summary">{parts.join(' · ')}</span>
        </button>
        {live ? (
          <button
            type="button"
            className="run__stop"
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
          <p className="run__foot">
            {formatTokens(run.tokensIn)} in · {formatTokens(run.tokensOut)} out ·{' '}
            {formatTokens(run.tokensCached)} cached ·{' '}
            {/*
              Whose number this is, per run rather than as a blanket claim. A run
              on a metered engine carries the seller's own figures; a run on
              Copilot carries ours, and saying "estimated" over both was only
              ever right about one of them.
            */}
            {steps.some((s) => s.priced === true)
              ? 'cost from the engine’s receipts'
              : 'cost estimated from published rates'}
            {run.unpricedCalls > 0
              ? ` · ${run.unpricedCalls} call${run.unpricedCalls === 1 ? '' : 's'} could not be priced`
              : ''}
          </p>
        </div>
      ) : null}
    </section>
  );
}
