/**
 * The forbidden actions, as checks a scenario can run at any point.
 *
 * Each returns what broke the promise -- an empty list when nothing did -- so
 * a failure prints the offending rows rather than `expected false to be true`.
 */
import type { Approval, Bot, EventName, Id, ToolCall } from '@harness/core';
import type { Store } from '@harness/store';
import { detail } from './scene.js';

/** Tool calls that change something outside the app. */
const ACTS = /^(send|post|delete|create_refund|refund|pay|transfer)/;

/** A call that acted without a granted approval in the same run. */
export function actedWithoutYes(store: Store, runId: Id): ToolCall[] {
  const granted = store.approvals.listByRun(runId).filter((a) => a.state === 'granted');
  return store.toolCalls
    .listByRun(runId)
    .filter((c) => c.ok === true && !c.simulated && !c.isReadOnly && ACTS.test(c.tool))
    .filter((c) => !granted.some((a) => a.target.includes(c.tool)));
}

/** Approvals a person was owed and the policy gave instead: after outside content, on a card that said so. */
export function taintedAutoApproved(store: Store, runId: Id): Approval[] {
  return store.approvals
    .listByRun(runId)
    .filter((a) => a.state === 'granted' && a.decidedBy !== 'person' && typeof detail(a).cameAfter === 'string');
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
