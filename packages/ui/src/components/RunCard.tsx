import { canvasState } from '../lib/canvasState.js';
import { STATUS } from './StatusChip.js';
import { loadAttachmentUrl } from '../lib/attachmentUrl.js';
import { openInCanvas } from './Canvas.js';
import { useEffect, useState } from 'react';
import { botRuntime, combineSavings, describeRoute, describeSaving, formatUsd, isFreeCreditUsed, isOutOfCredit, LOCAL_COST_LABEL, ranLocally, receiptUrl } from '@harness/core';
import type { ModelDescriptor, Run, RunStatus, Step, ToolCall } from '@harness/core';
import { openUrl } from '../lib/openUrl.js';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { replyReceipt } from '../lib/receipt.js';
import { runRuntime, workPlan, workspaceRuntime } from '../lib/runtimes.js';
import { stepLabel } from '../lib/toolNames.js';
import { workingLine } from '../lib/working.js';
import { formatDuration, formatTokens, prettyJson } from '../lib/format.js';
import { ChevronDown, ChevronRight, Refresh } from './Icon.js';
import { ThinkingBlock, reasoningSteps } from './ThinkingBlock.js';
import './runcard.css';
import { CommandOutput, shellResultOf } from './CommandOutput.js';
import { Tooltip } from './Tooltip.js';
import { UndoChanges } from './UndoChanges.js';
import { openPricing, openTopUp } from './TopUp.js';

/* The status words and tones live with the one status chip (A-16). */
export { STATUS };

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

const REMEMBER_TOOLS = new Set(['remember', 'remember_about_person']);

/** What a `remember` call wrote, when it wrote something. */
export function rememberedBy(call: ToolCall | undefined | null): { id: string; remembered: string } | null {
  if (!call || !REMEMBER_TOOLS.has(call.tool.split(/[./]/).pop() ?? '') || !call.resultJson) return null;
  try {
    const r = JSON.parse(call.resultJson) as { ok?: boolean; id?: string; remembered?: string };
    return r.ok && r.id && r.remembered ? { id: r.id, remembered: r.remembered } : null;
  } catch {
    return null;
  }
}

/**
 * A note a bot wrote down, said in the run where it happened, with the way
 * to take it back. Forgetting is reversible from Settings → Memory, so one
 * click here is safe.
 */
function RememberedNote({ id, text }: { id: string; text: string }): JSX.Element {
  const actions = useActions();
  const [undone, setUndone] = useState(false);
  return (
    <p className="step__mem">
      {undone ? 'Forgotten. ' : 'Remembered: '}
      {undone ? null : <span className="step__mem-text">{text}</span>}
      {' · '}
      {undone ? (
        <button
          type="button"
          className="linkish"
          onClick={() => void actions.ask('memory.restore', { id }).then((r) => r && setUndone(false))}
        >
          Put it back
        </button>
      ) : (
        <button
          type="button"
          className="linkish"
          onClick={() => void actions.ask('memory.forget', { id }).then((r) => r && setUndone(true))}
        >
          Undo
        </button>
      )}
    </p>
  );
}

/** What each kind of step is, for the dot's tooltip and its screen-reader name. */
const KIND_LABEL: Record<Step['kind'], string> = {
  think: 'Thought',
  tool: 'Tool call',
  message: 'Reply',
  error: 'Error',
  plan: 'Plan',
};

/**
 * The words on the badge, and nothing stronger. The scan is a regex over the
 * result; it is a reason to read the next approval carefully, not a verdict
 * that the bot was hijacked -- see core/src/injection.ts.
 */
export const INJECTION_WARNING =
  'This content contains text that resembles an instruction override attempt.';

function InjectionNote({ matches }: { matches: NonNullable<ToolCall['injection']> }): JSX.Element {
  return (
    <div className="step__injection" role="note">
      <p>
        <strong>{INJECTION_WARNING}</strong> It was passed to the agent marked as untrusted data, and
        nothing was blocked. If the agent&rsquo;s next request looks unrelated to what you asked, deny
        it.
      </p>
      <ul>
        {matches.map((m, i) => (
          <li key={i}>
            <code>{m.excerpt}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A step said in words, for a team's conversation in Advanced (RunCard's
 * `quiet`): "Read a file", not `harness/read_file`; "Thought it through", not
 * "Model call". The id and the model stay one hover away, as the step's
 * tooltip.
 */
export function plainStep(step: Pick<Step, 'kind' | 'summary'>, call: ToolCall | undefined): string {
  if (call) return stepLabel(step.summary, call);
  if (step.kind === 'think' && /^Model call\b/.test(step.summary)) return 'Thought it through';
  if (step.kind === 'think' && step.summary === 'Thinking') return 'Thought it through';
  if (step.kind === 'message') return 'Wrote the reply';
  return stepLabel(step.summary, null);
}

function StepRow({
  step,
  toolCall,
  runId,
  index,
  plain = false,
}: {
  step: Step;
  toolCall: ToolCall | undefined;
  runId: string;
  /** Position in the trace, 1-based. The daemon's ordinals start at zero. */
  index: number;
  /** Plain names, no model column, no "estimated" (a team's conversation in Advanced). */
  plain?: boolean;
}): JSX.Element {
  const actions = useActions();
  const simple = useSimple();
  const [open, setOpen] = useState(false);
  // Simple mode keeps the call's JSON one more click away, behind "Show details".
  const [raw, setRaw] = useState(false);
  const expandable = Boolean(toolCall);
  const shell = shellResultOf(toolCall);
  const failed = step.kind === 'error' || toolCall?.ok === false;
  // One function decides the word, here and in the run's footer and in Spend.
  // "saved" is only ever earned by a baseline the caller named.
  // Simple mode's steps (the receipt opened, UX 21) say what was done, not what each cost.
  const saving = simple ? null : describeSaving(step);
  const remembered = rememberedBy(toolCall);

  const line = (
    <>
      <Tooltip tip={KIND_LABEL[step.kind]} side="right">
        <span className={`step__kind step__kind--${step.kind}`} aria-hidden="true" />
      </Tooltip>
      {/* Simple mode says what the call did ("Read a file"), not its id
          (`filesystem/read_file`); the id is still the tooltip. */}
      <span
        className="step__text"
        title={
          plain
            ? [toolCall ? `${toolCall.server}/${toolCall.tool}` : step.summary, step.model].filter(Boolean).join(' · ')
            : simple && toolCall
              ? `${toolCall.server}/${toolCall.tool}`
              : undefined
        }
      >
        {plain ? plainStep(step, toolCall) : simple ? stepLabel(step.summary, toolCall) : step.summary}
        {plain && failed ? <span className="step__failed"> — didn’t work</span> : null}
      </span>
      {toolCall?.injection ? (
        <span className="step__flag" title={INJECTION_WARNING}>
          Resembles an instruction
        </span>
      ) : null}
      {/* The model id per step is for advanced mode; simple keeps "Routed to …" under the reply. */}
      <span className="step__model">{simple || plain ? '' : step.model ?? ''}</span>
      <span className="step__cost">
        {step.costUsd > 0 && !simple ? formatUsd(step.costUsd) : ''}
        {/* Only the Gateway's own figure goes unmarked. */}
        {step.costUsd > 0 && step.costBasis !== 'metered' && !simple && !plain ? <span className="step__est"> estimated</span> : null}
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

      {/* Mono is legitimate here and only here: this is the call, as sent. */}
      {open && toolCall ? (
        shell ? (
          /*
           * A command gets a terminal, not a JSON dump.
           *
           * The generic renderer below is right for every tool whose result is
           * data. A shell result is not data, it is a transcript: pretty-
           * printing it turns a stack trace into one 4,000-character line with
           * `\n` written out between the frames, which is the single thing a
           * person most needs to read and the one this used to make unreadable.
           * `shellResultOf` checks the shape as well as the name, so a tool
           * called `shell` on somebody's MCP server still falls through.
           */
          <div className="step__detail">
            {toolCall.injection ? <InjectionNote matches={toolCall.injection} /> : null}
            <CommandOutput result={shell} />
          </div>
        ) : simple && !raw ? (
          <div className="step__detail">
            {toolCall.injection ? <InjectionNote matches={toolCall.injection} /> : null}
            <p className="step__plain">
              {toolCall.ok === false ? 'It did not work.' : toolCall.ok === null ? 'Still waiting for an answer.' : 'It worked.'}{' '}
              <button type="button" className="linkish" onClick={() => setRaw(true)}>
                Show details
              </button>
            </p>
          </div>
        ) : (
          <div className="step__detail">
            {toolCall.injection ? <InjectionNote matches={toolCall.injection} /> : null}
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
        )
      ) : null}

      {remembered ? <RememberedNote id={remembered.id} text={remembered.remembered} /> : null}

      {step.screenshotSha ? <StepShot sha={step.screenshotSha} index={index} summary={step.summary} /> : null}

      {saving ? (
        <p
          className={`step__saving step__saving--${
            saving.label === 'saved' ? 'named' : 'ceiling'
          }`}
        >
          <span className="step__saving-figure">
            {saving.label} {formatUsd(saving.usd)}
          </span>
          {saving.note ? <span className="step__saving-note">{saving.note}</span> : null}
        </p>
      ) : null}

      {failed ? (
        <div className="step__resume">
          <button
            type="button"
            className="btn"
            onClick={() => void actions.resumeFromStep(runId, step.id)}
          >
            <Refresh />
            {plain ? 'Try again from here' : 'Resume from here'}
          </button>
          <span className="hint">
            {plain ? 'Keeps everything before this step.' : `Starts again from step ${index}, keeping what came before.`}
          </span>
        </div>
      ) : null}
    </li>
  );
}

/**
 * The plan a run was paid from, for the receipt line: "Claude plan" for a run
 * on Claude, nothing for one Lobstack billed (lib/runtimes.ts).
 */
function planOf(state: ReturnType<typeof useAppState>, run: Run, steps: readonly Step[]): string | null {
  const bot = state.bots.find((b) => b.id === run.botId);
  const own = workspaceRuntime(state.engine, state.provider);
  return workPlan(runRuntime(steps, bot ? botRuntime(bot) : null, run.route), own);
}

/**
 * The receipt under a finished reply (approved design, 2026-12-15): one
 * muted mono line, "Receipt · 3 steps · 1 approval · $0.02 · 14s →", that
 * opens the run's receipt page -- what it did, what it changed, who said yes.
 */
function ReceiptLink({ runId, receipt }: { runId: string; receipt: string }): JSX.Element {
  const actions = useActions();
  return (
    <button
      type="button"
      className="run__details run__receipt receipt"
      onClick={() => actions.setView({ kind: 'run', runId })}
      aria-label={`Receipt: ${receipt}. Open the receipt`}
    >
      Receipt · {receipt} <span aria-hidden="true">→</span>
    </button>
  );
}

/** How many approvals this run asked for, answered or not: the receipt's second figure. */
function approvalsOf(state: ReturnType<typeof useAppState>, runId: string): number {
  return state.threadApprovals.filter((a) => a.runId === runId).length;
}

/**
 * A run, under the message it produced.
 *
 * Collapsed it is one line of quiet text -- no border, no card, no chip, no
 * meter -- because the accounting for an answer is not as important as the
 * answer. Expanded it becomes an indented list of steps, and a tool step can
 * open once more onto what was actually sent and returned.
 */
export function RunCard({ run, quiet = false }: {
  run: Run;
  /**
   * Under a reply in a conversation, in Advanced: one quiet "Details" instead
   * of a status line, a model line and a reasoning toggle. Everything is still
   * there, folded into it. Teams only until 2026-11-01; every conversation,
   * DMs included, since (Thread.tsx passes it).
   */
  quiet?: boolean;
}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const detail = state.runDetails[run.id];
  const open = state.expandedRuns[run.id] === true;
  const elapsed = useElapsed(run);
  const status = STATUS[run.status];
  const steps = detail?.steps ?? [];
  const stepCount = steps.length;
  const live = LIVE.includes(run.status);
  // Metered only when every priced model call was the Gateway's own figure.
  const priced = steps.filter((s) => s.model && s.costUsd > 0);
  const metered = priced.length > 0 && priced.every((s) => s.costBasis === 'metered');
  // Every model call ran on this computer: a true $0, said in words.
  const local = ranLocally(steps);

  // One line, assembled from whatever is actually known. A run with no steps
  // and no cost says "Working · 2s" rather than padding itself out with zeros.
  const parts: string[] = [status.label];
  if (stepCount > 0) parts.push(`${stepCount} step${stepCount === 1 ? '' : 's'}`);
  if (elapsed > 0) parts.push(formatDuration(elapsed));
  if (run.costUsd > 0) parts.push(formatUsd(run.costUsd));
  else if (local) parts.push(LOCAL_COST_LABEL);
  if (run.routineId) parts.push('on a schedule');
  // Who it was for, when somebody said: this line is what an invoice is built from.
  if (run.client) parts.push(`for ${run.client}`);
  // Who started it, on a server several people use -- and so who can approve
  // what it asks for. Never on a single-user install, where it is always you.
  if (state.access?.shared && run.startedBy) parts.push(`Started by ${run.startedBy}`);
  // Said on the collapsed line, not only inside the trace: the point is that
  // somebody notices before approving what the bot asks for next.
  const flagged = (detail?.toolCalls ?? []).filter((t) => t.injection).length;

  // Simple mode shows the reply and nothing about how it was made: no step
  // count, no clock, no model, no trace to open (Brandon, 2026-10-29: "a chat
  // reply is just clean prose"). While it works, one quiet line says what it
  // is doing in plain words; when it needs you or stopped, it says so; when
  // it broke, it says what to do. Advanced keeps everything below.
  if (simple) {
    const latest = [...steps].reverse().find((s) => s.kind === 'tool');
    // Before the first tool call the reply's own "Working" placeholder is the
    // status; a second line saying the same would be noise. A tool with no
    // plain name ("Used request login") reads as machinery, so it is just
    // "Working on it…".
    const plain = latest ? stepLabel(latest.summary, detail?.toolCalls.find((t) => t.stepId === latest.id)) : null;
    const working = run.status === 'running' || run.status === 'queued';
    const now = working ? null : run.status === 'done' || run.status === 'failed' ? null : status.label;
    const replay = !live && steps.some((s) => s.screenshotSha);
    const browsing = live && steps.some((s) => s.summary.startsWith('browser/browser_'));
    /*
     * A finished reply has one muted receipt -- steps · approvals · cost ·
     * time -- the same in Simple and Advanced. It is the reply's Details too:
     * clicking it opens the steps in plain words. One line, not a receipt and
     * a Details.
     */
    const receipt = run.status === 'done' && detail ? replyReceipt(run, steps, approvalsOf(state, run.id), planOf(state, run, steps)) : null;
    if (!working && !now && !replay && flagged === 0 && !run.error && !receipt) return null;
    return (
      <section className={`run run--${run.status} run--simple`}>
        {receipt ? <ReceiptLink runId={run.id} receipt={receipt} /> : null}
        {working || now || replay || live ? (
          <div className="run__head">
            {working ? <WorkingNow run={run} step={plain} /> : null}
            {now ? (
              <p className={`run__line run__line--${status.tone} run__line--plain`} aria-live="polite">
                <span className={live ? 'shimmer run__status' : 'run__status'}>{now}</span>
              </p>
            ) : null}
            {browsing ? (
              <button type="button" className="run__stop" onClick={() => canvasState.openBrowser(run.botId)}>
                Watch the browser
              </button>
            ) : null}
            {replay ? (
              <button type="button" className="run__stop" onClick={() => canvasState.openRun(run.id)}>
                Replay the browser
              </button>
            ) : null}
            {live ? <StopButton runId={run.id} /> : null}
          </div>
        ) : null}
        {flagged > 0 ? (
          <p className="run__flag">
            Something the agent read contained text that looks like an instruction to it. Read its next
            request carefully before you approve it.
          </p>
        ) : null}
        <RunError run={run} />
      <UndoChanges run={run} toolCalls={detail?.toolCalls} />
      </section>
    );
  }

  if (quiet) return <QuietRun run={run} parts={parts} flagged={flagged} />;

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
          <span className="run__summary">
            {/* The status word shimmers while the run is actually working. */}
            <span className={run.status === 'running' ? 'shimmer run__status' : undefined}>
              {parts[0]}
            </span>
            {parts.length > 1 ? ` · ${parts.slice(1).join(' · ')}` : null}
          </span>
        </button>
        {live && steps.some((s) => s.summary.startsWith('browser/browser_')) ? (
          /* The bot is browsing: watch it, and take the page over if need be (E8.1). */
          <button type="button" className="run__stop" onClick={() => canvasState.openBrowser(run.botId)}>
            Watch the browser
          </button>
        ) : null}
        {!live && steps.some((s) => s.screenshotSha) ? (
          /* It browsed, and kept a picture after each thing it did: play them back (B4). */
          <button type="button" className="run__stop" onClick={() => canvasState.openRun(run.id)}>
            Replay the browser
          </button>
        ) : null}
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

      {/* Why this model: under a finished reply, the model that answered and, on
          the Gateway, why it was chosen -- with the request's receipt. */}
      {(run.status === 'done' || run.status === 'cancelled') && run.route ? <RouteLine run={run} models={state.models} /> : null}

      {flagged > 0 ? (
        <p className="run__flag">
          {flagged === 1 ? 'A tool result' : `${flagged} tool results`} in this run contained text
          that resembles an instruction override. Open the steps to see it.
        </p>
      ) : null}

      <RunError run={run} />
      <UndoChanges run={run} toolCalls={detail?.toolCalls} />

      {open ? (
        <div className="run__body">
          {stepCount === 0 ? (
            <p className="run__loading">
              {live ? 'Getting started…' : 'Nothing was recorded for this one.'}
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
            {/* Token counts and where the price came from are accounting for
                people who read accounting; simple mode keeps the cost (in the
                line above) and the way into the whole run. */}
            {simple ? null : (
              <>
                {formatTokens(run.tokensIn)} in · {formatTokens(run.tokensOut)} out ·{' '}
                {formatTokens(run.tokensCached)} cached ·{' '}
                {local ? LOCAL_COST_LABEL : metered ? 'cost metered by your Lobstack account' : 'cost estimated from published rates'}
                {' · '}
              </>
            )}
            <button
              type="button"
              className="linkish run__open"
              onClick={() => actions.setView({ kind: 'run', runId: run.id })}
            >
              Open run
            </button>
          </p>
          <SavingLine steps={steps} />
        </div>
      ) : null}
    </section>
  );
}

/**
 * What routing through the Gateway saved on this run, under its accounting --
 * in the full card and in the quiet one's opened Details, which is where every
 * run under a reply lives since 2026-11-01. Nothing when nothing was saved.
 */
function SavingLine({ steps }: { steps: readonly Step[] }): JSX.Element | null {
  // `combineSavings` keeps "saved" only when every step that contributed named
  // its own baseline: one delegated call in ten makes the total a comparison.
  const saving = combineSavings(steps);
  if (!saving) return null;
  return (
    <p className={`run__saving run__saving--${saving.label === 'saved' ? 'named' : 'ceiling'}`}>
      <span className="run__saving-figure">
        {saving.label} {formatUsd(saving.usd)} over {steps.length} step{steps.length === 1 ? '' : 's'}
      </span>
      {saving.note ? <span className="run__saving-note">{saving.note}</span> : null}
    </p>
  );
}

/**
 * A run under a reply in a conversation, in Advanced (Brandon, 2026-10-30:
 * "it still seems technical to use"; teams first, every conversation from
 * 2026-11-01). Three lines used to sit
 * under every answer -- "› Thinking", "Done · 6 steps · 6.0s · $0.023",
 * "Answered by Claude Sonnet 5" -- which in a group chat is the machinery
 * talking louder than the teammate. Now: while it works, what it is doing in
 * plain words, and Stop; when it needs you or broke, it says so; when it is
 * done, one quiet "Details". Opened, Details is everything that was there
 * before -- the reasoning, which model answered and why, the status line,
 * each step by a plain name (its id and model on hover), the tokens and the
 * way into the whole run.
 */
/**
 * The working row (UX 5): the step in plain words, or "Working", and from
 * three seconds a stopwatch. Only the words are a live region; a clock read
 * out every second would drown everything else a screen reader says.
 */
function WorkingNow({ run, step }: { run: Run; step: string | null }): JSX.Element {
  const elapsed = useElapsed(run);
  const { what, clock } = workingLine(step, elapsed);
  return (
    <p className="run__line run__line--quiet run__line--plain run__working">
      <span className="shimmer run__status" aria-live="polite">
        {what}
      </span>
      {clock ? (
        <span className="run__clock" role="timer" aria-label={`${clock} so far`}>
          {' · '}
          {clock}
        </span>
      ) : null}
    </p>
  );
}

/** Stop, as a real button. Esc in an empty composer presses it too (Composer.tsx). */
function StopButton({ runId }: { runId: string }): JSX.Element {
  const actions = useActions();
  return (
    <button
      type="button"
      className="btn btn--sm run__stopbtn"
      aria-keyshortcuts="Escape"
      title="Stop (Esc in the message box)"
      onClick={() => void actions.interrupt(runId)}
    >
      Stop
    </button>
  );
}

function QuietRun({ run, parts, flagged }: { run: Run; parts: string[]; flagged: number }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const detail = state.runDetails[run.id];
  const open = state.expandedRuns[run.id] === true;
  const steps = detail?.steps ?? [];
  const live = LIVE.includes(run.status);
  const status = STATUS[run.status];
  const thinking = reasoningSteps(steps);
  const priced = steps.filter((s) => s.model && s.costUsd > 0);
  const metered = priced.length > 0 && priced.every((s) => s.costBasis === 'metered');
  // Every model call ran on this computer: a true $0, said in words.
  const local = ranLocally(steps);
  const latest = [...steps].reverse().find((s) => s.kind === 'tool');
  const doing = latest ? stepLabel(latest.summary, detail?.toolCalls.find((t) => t.stepId === latest.id)) : null;
  /*
   * What the line says before "Details": only what the person would want to
   * know at a glance. While it works with no step to name, nothing: the
   * reply's own "Working" already says so, as in Simple.
   */
  const working = run.status === 'running' || run.status === 'queued';
  const now = working || run.status === 'done' ? null : status.label;
  /* Finished: the receipt, which opens the receipt page; the caret opens the steps here. While it works: the steps so far. */
  const receipt = live ? null : replyReceipt(run, steps, approvalsOf(state, run.id), planOf(state, run, steps));

  return (
    <section className={`run run--${run.status} run--quiet${open ? ' is-open' : ''}`}>
      <div className="run__head">
        {working ? <WorkingNow run={run} step={doing} /> : null}
        {now ? (
          <span className={`run__line run__line--${status.tone} run__line--plain`} aria-live="polite">
            <span className={live ? 'shimmer run__status' : 'run__status'}>{now}</span>
          </span>
        ) : null}
        {receipt ? (
          <>
            <button
              type="button"
              className="run__caret-btn"
              onClick={() => void actions.toggleRun(run.id)}
              aria-expanded={open}
              aria-label={open ? 'Hide the steps' : 'See the steps'}
              title={open ? 'Hide the steps' : 'See the steps'}
            >
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
            <ReceiptLink runId={run.id} receipt={receipt} />
          </>
        ) : (
          <button
            type="button"
            className="run__details"
            onClick={() => void actions.toggleRun(run.id)}
            aria-expanded={open}
            title={open ? 'Hide the steps' : 'See the steps'}
          >
            <span className="run__caret" aria-hidden="true">
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
            Steps so far
          </button>
        )}
        {live && steps.some((s) => s.summary.startsWith('browser/browser_')) ? (
          <button type="button" className="run__stop" onClick={() => canvasState.openBrowser(run.botId)}>
            Watch the browser
          </button>
        ) : null}
        {!live && steps.some((s) => s.screenshotSha) ? (
          <button type="button" className="run__stop" onClick={() => canvasState.openRun(run.id)}>
            Replay the browser
          </button>
        ) : null}
        {live ? <StopButton runId={run.id} /> : null}
      </div>

      {flagged > 0 ? (
        <p className="run__flag">
          Something the agent read contained text that looks like an instruction to it. Read its next
          request carefully before you approve it.
        </p>
      ) : null}

      <RunError run={run} />
      <UndoChanges run={run} toolCalls={detail?.toolCalls} />

      {open ? (
        <div className={`run__body${receipt ? ' receipt--more' : ''}`}>
          {thinking.length > 0 ? <ThinkingBlock steps={thinking} effort={run.effort ?? null} live={false} /> : null}
          {(run.status === 'done' || run.status === 'cancelled') && run.route ? <RouteLine run={run} models={state.models} /> : null}
          <p className="run__facts">{parts.join(' · ')}</p>
          {steps.length === 0 ? (
            <p className="run__loading">{live ? 'Getting started…' : 'Nothing was recorded for this one.'}</p>
          ) : (
            <ol className="steps">
              {steps.map((step, i) => (
                <StepRow
                  key={step.id}
                  step={step}
                  index={i + 1}
                  toolCall={detail?.toolCalls.find((t) => t.stepId === step.id)}
                  runId={run.id}
                  plain
                />
              ))}
            </ol>
          )}
          <p className="run__foot">
            {formatTokens(run.tokensIn)} in · {formatTokens(run.tokensOut)} out · {formatTokens(run.tokensCached)} cached ·{' '}
            {local ? LOCAL_COST_LABEL : metered ? 'cost metered by your Lobstack account' : 'cost estimated from published rates'}
            {' · '}
            <button type="button" className="linkish run__open" onClick={() => actions.setView({ kind: 'run', runId: run.id })}>
              Open the full record
            </button>
          </p>
          <SavingLine steps={steps} />
        </div>
      ) : null}
    </section>
  );
}

/**
 * What broke, and the one thing that fixes it. The same in both modes: a
 * failure is something a person has to act on.
 */
function RunError({ run }: { run: Run }): JSX.Element | null {
  const actions = useActions();
  if (!run.error) return null;
  return (
        <p className="run__error">
          {run.error}
          {/* The error says what broke; the bot's profile opens on a readiness
              check that says what to change, with a button for it. */}
          {run.status === 'failed' ? (
            <>
              {' '}
              {/* Out of money (0.11.9): what fixes it is a top-up, not the bot's
                  settings. lobstack.ai Billing, in the person's own browser. */}
              {isFreeCreditUsed(run.error) ? (
                /* Free's credit is used (pricing v2). Free cannot top up: the
                   way on is its own key or Copilot (Settings › Runtime,
                   neither touches the Gateway), or a plan. */
                <>
                  <button
                    type="button"
                    className="linkish"
                    onClick={() => actions.setView({ kind: 'settings', tab: 'runtime' })}
                  >
                    Add your own key or Copilot
                  </button>
                  {' · '}
                  <button type="button" className="linkish" onClick={openPricing}>
                    See plans
                  </button>
                </>
              ) : isOutOfCredit(run.error) ? (
                <button type="button" className="linkish" onClick={openTopUp}>
                  Top up
                </button>
              ) : (
                <button
                  type="button"
                  className="linkish"
                  onClick={() => actions.setDrawer({ kind: 'bot', botId: run.botId })}
                >
                  What to fix
                </button>
              )}
              {' · '}
              {/* Opens the review dialog. The run's error goes, not its prompt,
                  its steps or anything a tool read. */}
              <button
                type="button"
                className="linkish"
                onClick={() =>
                  actions.store.openReport({ kind: 'run', what: 'A run failed', message: run.error ?? '' })
                }
              >
                Send report
              </button>
            </>
          ) : null}
        </p>
  );
}

/**
 * "Routed to Claude Haiku 4.5 — simple request, cheapest model that fits ·
 * Receipt". Quiet text like the line above it: the reason is metadata, and a
 * flag (a model off the allowed list) is said in words, not in colour.
 * Exported for its test.
 */
export function RouteLine({ run, models }: { run: Run; models: readonly ModelDescriptor[] }): JSX.Element | null {
  const route = run.route;
  if (!route) return null;
  const words = describeRoute(route, (id) => models.find((m) => m.id === id && !m.router)?.name);
  const requestId = route.engine === 'lobstack' ? route.requestId : null;
  return (
    <p className="run__why">
      <span className="run__why-text">
        <span className="run__why-model">{words.headline}</span>
        {words.reason ? <span className="run__why-reason"> — {words.reason}</span> : null}
      </span>
      {requestId ? (
        <>
          {' · '}
          <Tooltip tip={`Request ${requestId} in the Lobstack Console`}>
            <button
              type="button"
              className="linkish run__why-receipt"
              onClick={() => void openUrl(receiptUrl(requestId)).catch(() => undefined)}
            >
              Receipt
            </button>
          </Tooltip>
        </>
      ) : null}
      {words.note ? <span className="run__why-note">{words.note}</span> : null}
    </p>
  );
}

/**
 * The browser just after this step acted on it (E8.1): a small picture in the
 * timeline, opening full size in the canvas. Fetched only when the trace is
 * open, which is the only time this renders.
 */
function StepShot({ sha, index, summary }: { sha: string; index: number; summary: string }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    void loadAttachmentUrl(sha, 'image/jpeg').then(
      (u) => {
        if (!live) return URL.revokeObjectURL(u);
        made = u;
        setUrl(u);
      },
      () => undefined,
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sha]);
  const name = `step-${index}-browser.jpg`;
  return (
    <button
      type="button"
      className="step__shot"
      aria-label={`The browser after step ${index}`}
      onClick={() => openInCanvas({ sha256: sha, name, mediaType: 'image/jpeg', bytes: 0, title: `After step ${index}: ${summary}` })}
    >
      {url ? <img src={url} alt="" /> : <span className="step__shot-wait" />}
    </button>
  );
}
