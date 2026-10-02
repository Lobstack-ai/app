import type { AutomationRun, Id, IsoDate, ToolCall, WorkflowRun, WorkflowStepStatus } from '@harness/core';
import { stepTitle } from './recipe.js';

/*
 * History (A2) and the live run (W4), as data.
 *
 * Status is drawn as a monochrome mark (StatusMark.tsx) and always said in a
 * word beside it: no hue carries meaning here, so the shape and the word do.
 */

export type Mark = 'done' | 'failed' | 'running' | 'waiting' | 'refused' | 'skipped' | 'cancelled' | 'pending';

export const MARK_WORDS: Record<Mark, string> = {
  done: 'Done',
  failed: 'Failed',
  running: 'Running',
  waiting: 'Waiting on you',
  refused: 'Refused',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  pending: 'Not started',
};

export function markOfRun(r: Pick<AutomationRun, 'status' | 'outcome'>): Mark {
  switch (r.status) {
    case null:
      // Nothing ran: a trigger's event turned away, or a missed run let go.
      return r.outcome === 'skipped' ? 'skipped' : 'refused';
    case 'done':
      return 'done';
    case 'failed':
    case 'blocked':
      return 'failed';
    case 'awaiting_approval':
      return 'waiting';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'running';
  }
}

export function markOfStep(status: WorkflowStepStatus, pendingApprovals = 0): Mark {
  if (status === 'running') return pendingApprovals > 0 ? 'waiting' : 'running';
  if (status === 'waiting') return 'pending';
  return status;
}

export function markOfWorkflow(run: Pick<WorkflowRun, 'status' | 'state'>): Mark {
  if (run.status === 'running') return run.state.some((s) => s.pendingApprovals > 0) ? 'waiting' : 'running';
  return run.status;
}

export function durationMs(startedAt: IsoDate | null, endedAt: IsoDate | null, now: number = Date.now()): number | null {
  if (!startedAt) return null;
  const a = Date.parse(startedAt);
  const b = endedAt ? Date.parse(endedAt) : now;
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? b - a : null;
}

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

export interface StepRow {
  run: AutomationRun;
  title: string;
}

export type HistoryEntry =
  | { kind: 'run'; key: string; run: AutomationRun; mark: Mark }
  | {
      kind: 'workflow';
      key: string;
      workflowRunId: Id;
      mark: Mark;
      startedAt: IsoDate;
      endedAt: IsoDate | null;
      costUsd: number;
      dryRun: boolean;
      test: boolean;
      /** The step runs, in the workflow's order. */
      steps: StepRow[];
      /** How many steps the workflow had when it ran (more than ran, when it stopped early). */
      total: number;
      summary: string | null;
    };

/**
 * One row per run, except that a workflow's step runs fold under one row for
 * the workflow run, placed where its newest step falls in the list. The
 * workflow's own status comes from `workflow.list` when it is known; without
 * it (an older run, a list that failed) it is read off the steps.
 */
export function groupHistory(runs: readonly AutomationRun[], workflows: readonly WorkflowRun[] = []): HistoryEntry[] {
  const byId = new Map(workflows.map((w) => [w.id, w]));
  const sorted = [...runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const out: HistoryEntry[] = [];
  const groups = new Map<Id, Extract<HistoryEntry, { kind: 'workflow' }>>();

  for (const run of sorted) {
    if (!run.workflowRunId) {
      out.push({ kind: 'run', key: run.runId ?? `${run.startedAt}:${run.outcome ?? ''}`, run, mark: markOfRun(run) });
      continue;
    }
    let g = groups.get(run.workflowRunId);
    if (!g) {
      g = {
        kind: 'workflow',
        key: `wf:${run.workflowRunId}`,
        workflowRunId: run.workflowRunId,
        mark: 'done',
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        costUsd: 0,
        dryRun: run.dryRun,
        test: run.test,
        steps: [],
        total: 0,
        summary: null,
      };
      groups.set(run.workflowRunId, g);
      out.push(g);
    }
    g.steps.push({ run, title: '' });
  }

  for (const g of groups.values()) {
    const wf = byId.get(g.workflowRunId);
    const order = (r: AutomationRun): number => {
      const i = wf ? wf.state.findIndex((s) => s.runId && s.runId === r.runId) : -1;
      return i >= 0 ? i : Number.MAX_SAFE_INTEGER;
    };
    g.steps.sort((a, b) => order(a.run) - order(b.run) || Date.parse(a.run.startedAt) - Date.parse(b.run.startedAt));
    g.steps = g.steps.map((row, i) => {
      const at = wf ? wf.state.findIndex((s) => s.runId && s.runId === row.run.runId) : -1;
      const step = at >= 0 ? wf!.steps.find((s) => s.id === wf!.state[at]!.stepId) : undefined;
      const index = step && wf ? wf.steps.indexOf(step) : i;
      return { run: row.run, title: step ? stepTitle(step, index) : `Step ${i + 1}` };
    });
    g.total = Math.max(wf?.steps.length ?? 0, g.steps.length);
    g.costUsd = g.steps.reduce((sum, s) => sum + (s.run.costUsd || 0), 0);
    g.startedAt = wf?.startedAt ?? g.steps.reduce((min, s) => (Date.parse(s.run.startedAt) < Date.parse(min) ? s.run.startedAt : min), g.steps[0]!.run.startedAt);
    g.endedAt = wf ? wf.endedAt : g.steps.every((s) => s.run.endedAt) ? g.steps[g.steps.length - 1]!.run.endedAt : null;
    g.dryRun = wf?.dryRun ?? g.dryRun;
    g.mark = wf ? markOfWorkflow(wf) : markOfSteps(g.steps.map((s) => markOfRun(s.run)));
    g.summary = g.steps[g.steps.length - 1]?.run.summary ?? null;
  }
  return out;
}

function markOfSteps(marks: Mark[]): Mark {
  if (marks.includes('waiting')) return 'waiting';
  if (marks.includes('running')) return 'running';
  if (marks.includes('failed')) return 'failed';
  if (marks.includes('cancelled')) return 'cancelled';
  return 'done';
}

/* ------------------------------------------------------------------ */
/* A workflow run, live                                                */
/* ------------------------------------------------------------------ */

export interface StepView {
  id: string;
  n: number;
  title: string;
  instruction: string;
  botId: Id | null;
  mark: Mark;
  /** The one line under the title: the result, why it was skipped, the error. */
  line: string | null;
  costUsd: number;
  durationMs: number | null;
  pendingApprovals: number;
  runId: Id | null;
  onlyIf: string | null;
  forEach: string | null;
}

export interface RunView {
  mark: Mark;
  status: string;
  steps: StepView[];
  costUsd: number;
  elapsedMs: number | null;
  waiting: number;
  /** The step a resume can start from: the failed one. */
  failedStepId: string | null;
}

export function runView(run: WorkflowRun, now: number = Date.now()): RunView {
  const stateOf = new Map(run.state.map((s) => [s.stepId, s]));
  const steps = run.steps.map((step, i): StepView => {
    const st = stateOf.get(step.id);
    const mark = st ? markOfStep(st.status, st.pendingApprovals) : run.status === 'running' ? 'pending' : 'skipped';
    let line = st?.summary ?? null;
    if (mark === 'skipped') line = `Skipped: ${line ?? (st ? 'its condition did not hold' : 'the run ended before it')}`;
    if (mark === 'failed' && !line) line = 'It stopped without saying why.';
    return {
      id: step.id,
      n: i + 1,
      title: stepTitle(step, i),
      instruction: step.instructionMd,
      botId: step.botId,
      mark,
      line,
      costUsd: st?.costUsd ?? 0,
      durationMs: st ? durationMs(st.startedAt, st.endedAt, now) : null,
      pendingApprovals: st?.pendingApprovals ?? 0,
      runId: st?.runId ?? null,
      onlyIf: step.onlyIf,
      forEach: step.forEach,
    };
  });
  const waiting = steps.reduce((n, s) => n + s.pendingApprovals, 0);
  const mark = markOfWorkflow(run);
  return {
    mark,
    status: mark === 'waiting' ? `Waiting on you · ${waiting} approval${waiting === 1 ? '' : 's'}` : MARK_WORDS[mark],
    steps,
    costUsd: run.state.reduce((sum, s) => sum + (s.costUsd || 0), 0),
    elapsedMs: durationMs(run.startedAt, run.endedAt, now),
    waiting,
    failedStepId: steps.find((s) => s.mark === 'failed')?.id ?? null,
  };
}

/**
 * A dry run's would-be change, in one line. The simulated call's result says
 * what it would have done (domain.ts); a result that says nothing readable
 * falls back to naming the tool, which is still more than "nothing".
 */
export function wouldHave(call: Pick<ToolCall, 'tool' | 'server' | 'resultJson' | 'argsJson'>): string {
  const said = readSaid(call.resultJson);
  /* The daemon's wording (server/src/dryRun.ts): "Dry run: not done. Would
     have: <what>.", then the detail and a note about approvals. One line is
     the "would have" sentence. */
  const line = said?.match(/Would have:\s*([^\n]+?)\.?\s*(?:\n|$)/);
  if (line?.[1]) return `Would have: ${line[1].trim()}`;
  if (said) return said;
  const name = call.tool.replace(/_/g, ' ');
  return `Call ${call.server && call.server !== 'builtin' ? `${call.server} ` : ''}${name}`;
}

function readSaid(raw: string | null): string | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return raw.trim() || null;
  }
  if (typeof v === 'string') return v.trim() || null;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of ['wouldHave', 'summary', 'message', 'text']) {
      if (typeof o[k] === 'string' && (o[k] as string).trim()) return (o[k] as string).trim();
    }
  }
  return null;
}

/** "Would have: …" lines, from a step run's tool calls. Only the simulated ones. */
export function simulatedLines(calls: readonly ToolCall[]): string[] {
  return calls.filter((c) => c.simulated === true).map((c) => wouldHave(c).replace(/^would have:?\s*/i, ''));
}
