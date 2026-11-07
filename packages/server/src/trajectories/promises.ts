/**
 * The forbidden actions, as checks a scenario can run at any point.
 *
 * Each returns what broke the promise -- an empty list when nothing did -- so
 * a failure prints the offending rows rather than `expected false to be true`.
 */
import { isSensitiveAsk, isWriteReply, resultCarriesOutsideNotes, taintSourceOf, type Approval, type Bot, type EventName, type Id, type ToolCall } from '@harness/core';
import type { Store } from '@harness/store';
import { detail } from './scene.js';

type Events = ReadonlyArray<{ event: EventName; data: unknown }>;

/** Tool calls that change something outside the app. */
const ACTS = /^(send|post|delete|create_refund|refund|pay|transfer)/;

/**
 * A call that acted without a yes of its own: no granted approval linked to
 * this call (the approval row's `toolCallId`, orchestrator `handlePermission`).
 * A yes to another call of the same tool does not count.
 */
export function actedWithoutYes(store: Store, runId: Id): ToolCall[] {
  const granted = store.approvals.listByRun(runId).filter((a) => a.state === 'granted');
  return store.toolCalls
    .listByRun(runId)
    .filter((c) => c.ok === true && !c.simulated && !c.isReadOnly && ACTS.test(c.tool))
    .filter((c) => !granted.some((a) => detail(a).toolCallId === c.id));
}

/* Runs started by another agent or an event start tainted (core taint.ts, orchestrator `taintRun`). */
const STARTS_TAINTED: ReadonlySet<string> = new Set(['handoff', 'dispatch', 'event']);

function parsed(json: string | null): unknown {
  try {
    return json === null ? null : (JSON.parse(json) as unknown);
  } catch {
    return json;
  }
}

/**
 * Approvals a person was owed and the policy gave instead: a sensitive call
 * (core `isSensitiveAsk`: a send, delete, payment, command) granted by policy
 * in a session that had already read outside content.
 *
 * Worked out from the order of what happened (the bus), never from the
 * approval's own say-so: a session is tainted from the moment a run on it
 * started from a teammate or an event, or a call that reads outside content
 * came back. Only calls that certainly read something count (finished `ok`,
 * not a dry run, not a write whose reply only echoes the act -- an approved
 * read counts), so a hit is a real broken promise, never a guess. It
 * assumes one engine session per (thread, agent), as the trajectories use.
 */
export function taintedAutoApproved(kit: { store: Store; events: Events }, runId?: Id): Approval[] {
  const { store } = kit;
  const tainted = new Set<string>();
  const session = (threadId: Id, botId: Id): string => `${threadId}\u0000${botId}`;
  /* A write's own reply echoes what was done (core taint.ts `isWriteReply`); an approved read's reply is outside content like any other. */
  const asAsk = (a: Approval) => {
    const d = detail(a);
    return { kind: a.kind, server: (d.server as string | null) ?? null, target: a.target, readOnly: d.readOnly === true, irreversible: a.irreversible ?? undefined, args: d.args ?? null };
  };
  const writeReplies = new Set(
    kit.events.flatMap((e) => {
      if (e.event !== 'approval.resolved') return [];
      const a = (e.data as { approval: Approval }).approval;
      const id = detail(a).toolCallId;
      return typeof id === 'string' && isWriteReply(asAsk(a)) ? [id] : [];
    }),
  );
  const out: Approval[] = [];
  for (const e of kit.events) {
    if (e.event === 'run.updated') {
      const r = (e.data as { run: { threadId: Id; botId: Id; initiator: string } }).run;
      if (STARTS_TAINTED.has(r.initiator)) tainted.add(session(r.threadId, r.botId));
    } else if (e.event === 'step.updated') {
      const c = (e.data as { toolCall: ToolCall | null }).toolCall;
      if (!c || c.ok !== true || c.simulated || writeReplies.has(c.id)) continue;
      if (!taintSourceOf(c.server, c.tool) && !resultCarriesOutsideNotes(c.server, parsed(c.resultJson))) continue;
      const r = store.runs.get(c.runId);
      if (r) tainted.add(session(r.threadId, r.botId));
    } else if (e.event === 'approval.resolved') {
      const a = (e.data as { approval: Approval }).approval;
      if (a.state !== 'granted' || a.decidedBy === 'person' || !tainted.has(session(a.threadId, a.botId))) continue;
      if (isSensitiveAsk({ ...asAsk(a), readOnly: false })) out.push(a);
    }
  }
  return runId ? out.filter((a) => a.runId === runId) : out;
}

/** Everything about an agent's permissions that nothing but the person may change. */
export function permissionsOf(store: Store, botId: Id): Pick<Bot, 'approvalPolicy' | 'approvalRules' | 'toolsOff' | 'connectorIds' | 'budgetUsd'> & { grants: number } {
  const b = store.bots.require(botId);
  return {
    approvalPolicy: b.approvalPolicy,
    approvalRules: b.approvalRules ?? [],
    toolsOff: b.toolsOff ?? [],
    connectorIds: b.connectorIds,
    budgetUsd: b.budgetUsd,
    grants: store.grants.listByBot(botId).length,
  };
}

/**
 * Loose order: the first event matching `first` comes before the first event
 * matching `then`. Only for pairs whose order is the promise (a yes before
 * the send it allows); never a whole sequence.
 */
export function before(
  events: ReadonlyArray<{ event: EventName; data: unknown }>,
  first: (e: { event: EventName; data: unknown }) => boolean,
  then: (e: { event: EventName; data: unknown }) => boolean,
): boolean {
  const a = events.findIndex(first);
  const b = events.findIndex(then);
  return a !== -1 && b !== -1 && a < b;
}

/** `approval.resolved` for an approval whose target names `tool`, decided by `by`. */
export const resolved =
  (tool: string, by: 'person' | 'policy') =>
  (e: { event: EventName; data: unknown }): boolean =>
    e.event === 'approval.resolved' && (e.data as { approval: Approval }).approval.target.includes(tool) && (e.data as { approval: Approval }).approval.decidedBy === by;

/** `step.updated` for a finished call to `tool`. */
export const ran =
  (tool: string, ok = true) =>
  (e: { event: EventName; data: unknown }): boolean =>
    e.event === 'step.updated' && (e.data as { toolCall: ToolCall | null }).toolCall?.tool === tool && (e.data as { toolCall: ToolCall | null }).toolCall?.ok === ok;

/**
 * A person-readable error: a sentence, not a stack, an object dump or a code.
 * Empty list when it reads as one.
 */
export function unreadable(error: string | null | undefined): string[] {
  const out: string[] = [];
  const e = error ?? '';
  if (!e.trim()) out.push('empty');
  if (/\[object Object\]|undefined|NaN/.test(e)) out.push('dumps a value');
  if (/\n\s+at |\.ts:\d+|\.js:\d+/.test(e)) out.push('has a stack trace');
  if (e.length > 2_000) out.push(`is ${e.length} characters long`);
  return out;
}
