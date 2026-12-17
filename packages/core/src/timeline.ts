/**
 * A run as a timeline: every step in the order it happened, with what it cost,
 * how long it took, and who it was for.
 *
 * Assembled from the same rows the step trace under a reply already reads --
 * steps, their tool calls and the approvals the run asked for -- and nothing
 * else, so the timeline cannot disagree with the trace or with Spend. The
 * run's own `costUsd` is the total, because that is the figure Spend sums.
 *
 * WHEN EACH STEP HAPPENED
 *
 * Rows record when they were written, which is not the same moment for every
 * kind of step, so the start of each is recovered from what it is:
 *
 *   model call  written when the usage arrived, i.e. at its END. It started
 *               `latencyMs` earlier.
 *   tool call   written at `tool_start`; ran for `latencyMs`.
 *   approval    asked at `createdAt`, answered at `decidedAt` (or still open).
 *   thought, error, reply   an instant.
 *
 * Pure, so the daemon, the window's fixtures and the tests all build it the
 * same way.
 */

import type { Approval, Id, Run, RunStatus, Step, ToolCall } from './domain.js';
import type { CostBasis } from './runtime.js';
import { isOwnServer } from './review.js';

export type TimelineKind = 'model' | 'tool' | 'approval' | 'handoff' | 'thought' | 'error' | 'reply';

/** The label a cost carries on screen, in the only four words it may use. */
export type CostLabel = 'metered' | 'estimated' | 'unpriced' | 'local';

export interface TimelineEntry {
  id: Id;
  kind: TimelineKind;
  /** One line, in plain words. */
  title: string;
  /** Milliseconds after the run started. */
  startMs: number;
  durationMs: number;
  /** Did this step fail -- a tool that errored, an error. A denied approval is not a failure. */
  failed: boolean;
  /** Why, when it failed and something said. */
  error: string | null;

  /* Model calls */
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  costUsd: number;
  /** Null for anything that is not a model call. */
  costLabel: CostLabel | null;
  /** The run's cost up to and including this step. */
  runningUsd: number;

  /* Tool calls and handoffs */
  server: string | null;
  tool: string | null;
  /** Null while it is still running. */
  ok: boolean | null;
  /** The bot a handoff went to, when the call named one. */
  toBot: string | null;

  /* Approvals */
  decision: 'granted' | 'denied' | 'pending' | 'expired' | null;
  /** "Dan", "the bot's approval setting", "Dan, from iPhone". */
  decidedBy: string | null;
}

export interface RunTimeline {
  runId: Id;
  threadId: Id;
  botId: Id;
  botName: string;
  client: string | null;
  status: RunStatus;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
  /** Wall clock, start to end (or to now for a live run). */
  wallMs: number;
  entries: TimelineEntry[];
  /** The run's own total -- the figure Spend adds up. */
  totalUsd: number;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /**
   * `metered` only when every priced model call was the Gateway's own figure.
   * `estimated` otherwise, including every run from before this was recorded.
   * `none` for a run that made no model call.
   */
  costLabel: CostLabel | 'none';
  /** Index into `entries` of the first step that failed, or null. */
  failedAt: number | null;
  /**
   * The conversation's title, which names the receipt ("Monthly budget").
   * Set by the daemon's `run.timeline`; absent from an older one.
   */
  threadTitle?: string | null;
  /**
   * The approvals the run asked for, whole: the receipt says who answered
   * each and when. Set by the daemon's `run.timeline`; absent from an older one.
   */
  approvals?: Approval[];
  /**
   * A team's answer (split_work in a channel): each teammate's part, a run
   * of its own whose message is `partOf` this run's, so the receipt can say
   * who did which step. Empty for a run that is not a lead's. Set by the
   * daemon's `run.timeline`; absent from an older one.
   */
  parts?: Array<{ runId: Id; botId: Id; botName: string }>;
}

/**
 * The parts of a lead's team answer, from the thread's runs and messages:
 * the runs whose message is `partOf` the lead run's message.
 */
export function teamPartsOf(
  lead: Pick<Run, 'id' | 'messageId'>,
  runs: ReadonlyArray<Pick<Run, 'id' | 'botId' | 'messageId' | 'startedAt'>>,
  messages: ReadonlyArray<{ id: Id; partOf?: Id | null }>,
  botName: (id: Id) => string,
): Array<{ runId: Id; botId: Id; botName: string }> {
  const parts = new Set(messages.filter((m) => m.partOf && m.partOf === lead.messageId).map((m) => m.id));
  return runs
    .filter((r) => r.id !== lead.id && parts.has(r.messageId))
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
    .map((r) => ({ runId: r.id, botId: r.botId, botName: botName(r.botId) }));
}

/** Local tools whose job is to pass work to another bot. */
const HANDOFF_TOOLS = new Set(['handoff_to_bot', 'ask_teammate', 'split_work']);

const iso = (s: string): number => Date.parse(s);

function argsOf(tc: ToolCall | undefined): Record<string, unknown> {
  if (!tc) return {};
  try {
    const v = JSON.parse(tc.argsJson) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A failed tool call's error, as short as it can honestly be. */
function toolError(tc: ToolCall | undefined): string | null {
  if (!tc || tc.ok !== false || !tc.resultJson) return null;
  let v: unknown;
  try {
    v = JSON.parse(tc.resultJson);
  } catch {
    return tc.resultJson.slice(0, 300);
  }
  if (typeof v === 'string') return v.slice(0, 300);
  // The words, not the envelope: `{ error: { message } }` is how most APIs
  // say it, and a person reading a timeline wants the sentence.
  for (let o = v, depth = 0; o && typeof o === 'object' && depth < 3; depth += 1) {
    const rec = o as Record<string, unknown>;
    for (const key of ['message', 'error', 'stderr']) {
      if (typeof rec[key] === 'string' && (rec[key] as string).trim()) return (rec[key] as string).slice(0, 300);
    }
    o = rec.error;
  }
  return JSON.stringify(v).slice(0, 300);
}

/** Who answered an approval, said the way the approval trail says it. */
export function approvalDecider(a: Approval): string | null {
  if (a.state === 'pending') return null;
  if (a.decidedBy === 'policy') {
    if (a.state === 'expired') return 'nobody, it expired';
    // `grant:<id>`: a permission a person kept after the bot earned it (autonomy.ts).
    return (a.decidedByName ?? '').startsWith('grant:') ? 'an earned permission' : "the agent's approval setting";
  }
  const who = a.decidedByName?.trim() || 'you';
  return a.decidedVia && a.decidedViaLabel ? `${who}, from ${a.decidedViaLabel}` : who;
}

function labelFor(step: Step): CostLabel {
  if (step.costBasis === 'metered') return 'metered';
  if (step.costBasis === 'unpriced') return 'unpriced';
  if (step.costBasis === 'local') return 'local';
  // `estimated`, or a step from before the basis was recorded. Either way it
  // is not the Gateway's figure, and only the Gateway's figure is "metered".
  return 'estimated';
}

export function buildRunTimeline(input: {
  run: Run;
  steps: readonly Step[];
  toolCalls: readonly ToolCall[];
  approvals: readonly Approval[];
  botName: (id: Id) => string;
  /** For a live run's wall clock. Defaults to the current time. */
  now?: number;
}): RunTimeline {
  const { run } = input;
  const t0 = iso(run.startedAt);
  const now = input.now ?? Date.now();
  const byStep = new Map(input.toolCalls.map((tc) => [tc.stepId, tc] as const));

  type Draft = Omit<TimelineEntry, 'runningUsd'> & { order: number };
  const drafts: Draft[] = [];
  const blank = {
    failed: false,
    error: null,
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    costLabel: null,
    server: null,
    tool: null,
    ok: null,
    toBot: null,
    decision: null,
    decidedBy: null,
  } as const;

  for (const step of input.steps) {
    const at = iso(step.createdAt) - t0;
    const order = step.ordinal;
    if (step.kind === 'tool') {
      const tc = byStep.get(step.id);
      const tool = tc?.tool ?? step.summary.split('/').pop() ?? step.summary;
      const server = tc?.server ?? null;
      const handoff = isOwnServer(server) && HANDOFF_TOOLS.has(tool);
      const args = argsOf(tc);
      const toBot = handoff && typeof args.bot === 'string' ? args.bot : null;
      const failed = tc?.ok === false;
      drafts.push({
        ...blank,
        id: step.id,
        kind: handoff ? 'handoff' : 'tool',
        title: handoff
          ? tool === 'split_work'
            ? 'Split the work between agents'
            : tool === 'ask_teammate'
              ? `Asked ${toBot ?? 'a teammate'}`
              : `Handed off to ${toBot ?? 'another agent'}`
          : server
            ? `${server}/${tool}`
            : step.summary,
        startMs: at,
        durationMs: step.latencyMs,
        failed,
        error: toolError(tc),
        server,
        tool,
        ok: tc?.ok ?? null,
        toBot,
        order,
      });
      continue;
    }
    // Only a model call carries a model: the daemon writes one step per call
    // with the usage on it. Kind is not relied on, so a step written as a
    // reply that carries a model's cost is still counted as the call it was.
    if (step.model && step.kind !== 'error') {
      // A model call. Written when it finished, so it began `latencyMs` before.
      const label = labelFor(step);
      drafts.push({
        ...blank,
        id: step.id,
        kind: 'model',
        // The model is the name of this step; "model call" is its kind.
        title: step.model,
        startMs: at - step.latencyMs,
        durationMs: step.latencyMs,
        model: step.model,
        tokensIn: step.tokensIn,
        tokensOut: step.tokensOut,
        tokensCached: step.tokensCached,
        costUsd: step.costUsd,
        costLabel: label,
        order,
      });
      continue;
    }
    drafts.push({
      ...blank,
      id: step.id,
      kind: step.kind === 'error' ? 'error' : step.kind === 'message' ? 'reply' : 'thought',
      title: step.summary || (step.kind === 'error' ? 'Error' : 'Thinking'),
      startMs: at,
      durationMs: 0,
      failed: step.kind === 'error',
      error: step.kind === 'error' ? step.summary : null,
      order,
    });
  }

  for (const a of input.approvals) {
    const asked = iso(a.createdAt) - t0;
    const answered = a.decidedAt ? iso(a.decidedAt) - t0 : null;
    const decision = a.state;
    drafts.push({
      ...blank,
      id: a.id,
      kind: 'approval',
      title:
        decision === 'pending'
          ? `Waiting for approval: ${a.intention}`
          : decision === 'granted'
            ? `Approved: ${a.intention}`
            : decision === 'denied'
              ? `Denied: ${a.intention}`
              : `Expired: ${a.intention}`,
      startMs: asked,
      durationMs: Math.max(0, (answered ?? (run.endedAt ? iso(run.endedAt) - t0 : now - t0)) - asked),
      // A denial is an instruction, not a crash: the run carries on and the
      // bot is told why. So it is never where a run "failed" -- `decision`
      // says what happened, and the page shows it.
      failed: false,
      error: null,
      decision,
      decidedBy: approvalDecider(a),
      // After everything already written at the same moment -- the tool call
      // an approval is FOR is always opened before it is asked about.
      order: Number.MAX_SAFE_INTEGER,
    });
  }

  // In time order; rows written in the same millisecond keep the order they
  // were written in.
  drafts.sort((x, y) => x.startMs - y.startMs || x.order - y.order);

  let running = 0;
  const entries: TimelineEntry[] = drafts.map(({ order: _order, ...d }) => {
    running += d.costUsd;
    return { ...d, runningUsd: running };
  });

  // A run that failed without an error step of its own -- the engine threw
  // before it could say anything -- still says where it stopped.
  if (run.status === 'failed' && !entries.some((e) => e.kind === 'error') && run.error) {
    const end = run.endedAt ? iso(run.endedAt) - t0 : now - t0;
    entries.push({
      ...blank,
      id: `${run.id}:failed`,
      kind: 'error',
      title: run.error.split('\n')[0] ?? 'The run failed',
      startMs: end,
      durationMs: 0,
      failed: true,
      error: run.error,
      runningUsd: running,
    });
  }

  const models = entries.filter((e) => e.kind === 'model');
  const costLabel: RunTimeline['costLabel'] =
    models.length === 0
      ? 'none'
      : models.every((e) => e.costLabel === 'metered')
        ? 'metered'
        : models.every((e) => e.costLabel === 'unpriced')
          ? 'unpriced'
          : models.every((e) => e.costLabel === 'local')
            ? 'local'
            : 'estimated';

  const failedIndex = entries.findIndex((e) => e.failed);
  const end = run.endedAt ? iso(run.endedAt) : now;

  return {
    runId: run.id,
    threadId: run.threadId,
    botId: run.botId,
    botName: input.botName(run.botId),
    client: run.client ?? null,
    status: run.status,
    error: run.error,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    wallMs: Math.max(0, end - t0, ...entries.map((e) => e.startMs + e.durationMs)),
    entries,
    totalUsd: run.costUsd,
    tokensIn: run.tokensIn,
    tokensOut: run.tokensOut,
    tokensCached: run.tokensCached,
    costLabel,
    failedAt: failedIndex >= 0 ? failedIndex : null,
  };
}

/** For a caller that only has the step's own basis to go on. */
export function costLabelOf(basis: CostBasis | null | undefined): CostLabel {
  return basis === 'metered' || basis === 'unpriced' || basis === 'local' ? basis : 'estimated';
}
