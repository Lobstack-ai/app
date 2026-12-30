/**
 * A request that is still there after the app restarts.
 *
 * An agent asks "may I send this?", the person goes to bed, and overnight the
 * app updates or its cloud computer moves. The request used to be thrown away
 * and the run marked failed, so the morning's yes had nothing to land on.
 *
 * Nothing had happened yet: the call was waiting for the answer. So the
 * request is kept, and a yes starts a NEW run that is told where the work
 * stood and may make that one call without asking twice.
 *
 * WHAT A CARRIED YES IS WORTH: one call, identical to the one on the card.
 *   - It is read only where the policy's answer is "ask". A refusal stays one.
 *   - Kind, server, target, detail and arguments must all be equal to what the
 *     card showed. What the card shows is cleaned of secrets, so a call that
 *     held one never matches and asks again: the safe direction.
 *   - It is spent on first use, and goes with the run.
 *
 * WHAT IS NOT KEPT: money, saved logins, the desktop, a page held for a
 * checkout and files on the computer, whose yes is about a moment that is
 * gone; a part of a job, a workflow, a team answer or an outside app's visit, whose
 * owner has already closed it; a dry run; and a run with more than one request open. An Astac agent's run
 * isn't either: it carries itself on, from the exact step (orchestrator `carryOn`).
 */

import { isDeepStrictEqual } from 'node:util';
import type { Approval, ApprovalKind, Id, PermissionAsk, Run } from '@harness/core';

const KEPT_KINDS: ReadonlySet<ApprovalKind> = new Set<ApprovalKind>(['write', 'shell', 'mcp', 'url', 'artifact', 'custom_tool']);

export const KEPT_WAITING = '_Lobstack restarted. This is still waiting for your answer, and carries on when you approve it._';
export const KEPT_APPROVED = '_You approved this after a restart. It carries on below._';
export const KEPT_DENIED = '_You said no to this after a restart, so it stopped here._';

export interface CarriedYes {
  approvalId: Id;
  kind: ApprovalKind;
  target: string;
  detail: string;
  server: string | null;
  args: unknown;
  /** The words the person changed on the card, sent with the call. */
  edits: Record<string, string> | null;
}

function kept(approval: Approval): { server?: unknown; args?: unknown; movesMoney?: unknown } | null {
  try {
    const d: unknown = JSON.parse(approval.detailJson ?? '');
    return d && typeof d === 'object' ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function canOutliveRestart(input: { run: Run; pending: readonly Approval[]; partOfTeamAnswer: boolean; isJob: boolean; fromOutsideApp: boolean }): boolean {
  const { run, pending } = input;
  if (run.status !== 'awaiting_approval' || run.initiator !== 'person') return false;
  if (run.dryRun || run.workflowRunId || run.routineId || input.partOfTeamAnswer || input.isJob || input.fromOutsideApp) return false;
  const [only] = pending;
  if (!only || pending.length !== 1 || !KEPT_KINDS.has(only.kind)) return false;
  const detail = kept(only);
  return detail !== null && detail.movesMoney !== true;
}

export function carriedYes(approval: Approval, edits: Record<string, string> | null): CarriedYes {
  const detail = kept(approval);
  return {
    approvalId: approval.id,
    kind: approval.kind,
    target: approval.target,
    detail: approval.detail,
    server: typeof detail?.server === 'string' ? detail.server : null,
    args: detail?.args ?? null,
    edits,
  };
}

/** Whether this is the very call the person said yes to. Compared with the ask as the engine sent it, never cleaned first. */
export function isCarriedCall(yes: CarriedYes, ask: PermissionAsk): boolean {
  return (
    ask.kind === yes.kind &&
    (ask.server ?? null) === yes.server &&
    ask.target === yes.target &&
    ask.detail === yes.detail &&
    isDeepStrictEqual(plain(ask.args ?? null), yes.args)
  );
}

/** As it reads once written down and read back, which is how the card's copy is held. */
function plain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

export function carryOnPrompt(input: { approval: Approval; prompt: string; steps: readonly string[]; note: string }): string {
  const { approval, prompt, steps, note } = input;
  const args = kept(approval)?.args;
  return (
    `Lobstack restarted while you were waiting for the person's answer. They have now approved the request below. ` +
    `It has not been done yet.\n\n` +
    `**The original request**\n${prompt}\n\n` +
    (steps.length ? `**What you had already done**\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n(The last one is the approved request, which never ran.)\n\n` : '') +
    `**What they approved**\n${approval.intention}\n${approval.target}\n` +
    (args ? `\`\`\`json\n${JSON.stringify(args, null, 2)}\n\`\`\`\n` : `${approval.detail}\n`) +
    (note ? `\n**They added**\n${note}\n` : '') +
    `\nIf this conversation already shows that call done since the approval, do not make it again. ` +
    `Otherwise make it once, with exactly those arguments. Then finish the original request. ` +
    `Do not repeat steps you already completed. Any other change asks the person again.`
  );
}
