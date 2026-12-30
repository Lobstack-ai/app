import type { Approval, Step, ToolCall } from '@harness/core';
import { receiptSteps } from './receipt.js';
import { isEchoOfOurTool, outsideAgentOfServer, outsideStepDetail } from './outsideSteps.js';
import { stepLabel } from './toolNames.js';

/*
 * The receipt page (approved design, 2026-12-15): what an agent did, what it
 * changed, and who said yes, in words anyone on the team can read. Pure, so
 * the page, the approvals list and the tests all say it the same way.
 *
 * Counted, never guessed: the steps are the run's own (the same ones the
 * line under the reply counts), a change is a call that was not read-only and
 * went through, and an approval is one the run asked for.
 */

/** A step in plain words: "Wrote the reply", "Read a file". */
export function plainStepTitle(step: Pick<Step, 'kind' | 'summary'>, call: ToolCall | undefined): string {
  if (call) return stepLabel(step.summary, call);
  if (step.kind === 'message') return 'Wrote the reply';
  if (step.kind === 'plan') return 'Made a plan';
  return stepLabel(step.summary, null);
}

/** "2:41 PM", in the person's own clock. */
export function clockOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** "Today, 2:41 PM", "Yesterday, 9:05 AM", "Dec 3, 4:12 PM". */
export function whenOf(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (t: Date): string => `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`;
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  const date =
    day(d) === day(today)
      ? 'Today'
      : day(d) === day(yesterday)
        ? 'Yesterday'
        : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${date}, ${clockOf(iso)}`;
}

/** "14 seconds", "3 minutes", "1 hour 5 minutes": a receipt says it in words. */
export function longDuration(ms: number): string {
  const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
  if (!Number.isFinite(ms) || ms < 1000) return 'under a second';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return many(secs, 'second');
  const mins = Math.round(secs / 60);
  if (mins < 60) return many(mins, 'minute');
  const h = Math.floor(mins / 60);
  return mins % 60 === 0 ? many(h, 'hour') : `${many(h, 'hour')} ${many(mins % 60, 'minute')}`;
}

/** Who answered an approval, as the receipt says it: "you", "Maya", "its settings". */
export function answeredBy(a: Pick<Approval, 'decidedBy' | 'decidedByName'>, you: string | null = null): string {
  if (a.decidedBy === 'policy') return (a.decidedByName ?? '').startsWith('grant:') ? 'a permission it earned' : 'its settings';
  const name = a.decidedByName?.trim();
  if (!name || (you && name === you)) return 'you';
  return name;
}

/** The line under a step that asked: "Approved by you · 2:41 PM". Gold only when it is a yes. */
export function decisionLine(a: Approval, you: string | null = null): { text: string; yes: boolean } {
  const at = a.decidedAt ? ` · ${clockOf(a.decidedAt)}` : '';
  switch (a.state) {
    case 'granted':
      return { text: `Approved by ${answeredBy(a, you)}${at}`, yes: true };
    case 'denied':
      return { text: `Turned down by ${answeredBy(a, you)}${at}`, yes: false };
    case 'expired':
      return { text: 'Nobody answered in time', yes: false };
    default:
      return { text: 'Waiting for you', yes: false };
  }
}

export interface ReceiptStep {
  id: string;
  title: string;
  /** One more line, only when there is something true to say. */
  detail: string | null;
  failed: boolean;
  approval: Approval | null;
  /** On a team's receipt: which agent did it, and what it ran on (its own runtime, `acp:<agent>`, or null for the workspace's). */
  who?: ReceiptWho | null;
  /** When it happened, to put a team's steps in one order. */
  at?: string;
}

export interface ReceiptWho {
  botId: string;
  name: string;
  runtime: string | null;
}

/** The call an approval was for, by its row id, when the daemon tied them (orchestrator `callLink`). */
function callOfApproval(a: Approval): string | null {
  try {
    const v = JSON.parse(a.detailJson ?? 'null') as { toolCallId?: unknown } | null;
    return typeof v?.toolCallId === 'string' ? v.toolCallId : null;
  } catch {
    return null;
  }
}

/**
 * An approval that is not for any one step -- installing an agent, signing
 * it in, starting it in a folder with its own settings -- said as what
 * happened once it was a yes.
 */
export function ownApprovalTitle(a: Pick<Approval, 'intention' | 'state'>): string {
  const said = a.intention.replace(/\s*\(your login\)/g, '').replace(/\s*\(about [^)]*\)\s*$/, '').trim();
  if (a.state !== 'granted') return said;
  const past: Array<[RegExp, string]> = [
    [/^Install\b/, 'Installed'],
    [/^Log in\b/, 'Logged in'],
  [/^Sign in\b/, 'Logged in'],
    [/^Start\b/, 'Started'],
    [/^Run\b/, 'Started'],
    [/^Set up\b/, 'Set up'],
  ];
  for (const [re, word] of past) if (re.test(said)) return said.replace(re, word);
  return said;
}

/**
 * The receipt's numbered steps: the run's own, each with the approval it
 * waited for. An approval belongs to the step of the call it was for, when
 * the daemon tied them; else to the last step opened before it was asked
 * (the call is always opened first; core timeline.ts orders it so). One
 * asked before any step -- an agent's install or sign-in -- is a row of its
 * own, never put under a step it had nothing to do with.
 *
 * An outside agent's own step is said in plain words (lib/outsideSteps.ts),
 * and its echo of a call to one of Lobstack's tools is left out: the call is
 * on the run once already, as the step Lobstack recorded when it ran it.
 */
export function receiptPageSteps(steps: readonly Step[], toolCalls: readonly ToolCall[], approvals: readonly Approval[], who: ReceiptWho | null = null): ReceiptStep[] {
  const byStep = new Map(toolCalls.map((c) => [c.stepId, c] as const));
  const shown = [...receiptSteps(steps)]
    .filter((s) => {
      const c = byStep.get(s.id);
      return !(c && isEchoOfOurTool(c));
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.ordinal - b.ordinal);
  const visible = new Set(shown.map((s) => s.id));
  const stepOfCall = new Map(toolCalls.map((c) => [c.id, c.stepId] as const));
  const owner = new Map<string, Approval>();
  const loose: Approval[] = [];
  for (const a of [...approvals].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt))) {
    const linked = stepOfCall.get(callOfApproval(a) ?? '');
    if (linked && visible.has(linked) && !owner.has(linked)) {
      owner.set(linked, a);
      continue;
    }
    const asked = Date.parse(a.createdAt);
    const before = shown.filter((s) => s.kind === 'tool' && Date.parse(s.createdAt) <= asked && !owner.has(s.id));
    const step = before[before.length - 1];
    if (step) owner.set(step.id, a);
    else loose.push(a);
  }
  const rows: ReceiptStep[] = shown.map((s) => {
    const call = byStep.get(s.id);
    const approval = owner.get(s.id) ?? null;
    const failed = s.kind === 'error' || call?.ok === false;
    const outside = call ? outsideAgentOfServer(call.server) !== null : false;
    const said = call && outside ? outsideStepDetail(call) : approval ? approval.intention : null;
    /* A change an outside agent made without asking Lobstack first (engine acp.ts says so on the step): the receipt says it too. */
    const unasked = Boolean(call && outside && !approval && (call.resultJson ?? '').includes('Ran without asking first'));
    return {
      id: s.id,
      title: plainStepTitle(s, call),
      detail: failed ? 'It didn’t work.' : unasked ? `Ran without asking first${said ? `: ${said}` : ''}` : said,
      failed,
      approval,
      who,
      at: s.createdAt,
    };
  });
  const own: ReceiptStep[] = loose.map((a) => ({
    id: a.id,
    title: ownApprovalTitle(a),
    detail: null,
    failed: a.state === 'denied' || a.state === 'expired',
    approval: a,
    who,
    at: a.createdAt,
  }));
  return [...own, ...rows].sort((x, y) => Date.parse(x.at ?? '') - Date.parse(y.at ?? ''));
}

/**
 * A team's receipt (agent channels): the lead's run and each teammate's part,
 * one list in the order things happened, every step saying who did it and on
 * what. The lead's reply stays the run's own last word: a part's "Wrote the
 * reply" is its answer to the lead, which the lead put together.
 */
export function teamReceiptSteps(
  parts: ReadonlyArray<{ who: ReceiptWho; steps: readonly Step[]; toolCalls: readonly ToolCall[]; approvals: readonly Approval[] }>,
): ReceiptStep[] {
  const all = parts.flatMap((p) => receiptPageSteps(p.steps, p.toolCalls, p.approvals, p.who));
  return all.sort((x, y) => Date.parse(x.at ?? '') - Date.parse(y.at ?? ''));
}

/** What the run changed: "Wrote a file · nothing else", or "Nothing". */
export function changedLine(steps: readonly Step[], toolCalls: readonly ToolCall[]): string {
  const byId = new Map(steps.map((s) => [s.id, s] as const));
  const changes = toolCalls
    .filter((c) => !c.isReadOnly && c.ok === true && !isEchoOfOurTool(c))
    .map((c) => plainStepTitle(byId.get(c.stepId) ?? { kind: 'tool', summary: `${c.server}/${c.tool}` }, c));
  if (changes.length === 0) return 'Nothing';
  if (changes.length <= 2) return `${changes.join(' · ')} · nothing else`;
  return `${changes[0]} · ${changes[1]} · ${changes.length - 2} more`;
}

/** "1 asked · 1 approved by you", or "None needed". */
export function approvalsLine(approvals: readonly Approval[], you: string | null = null): string {
  if (approvals.length === 0) return 'None needed';
  const parts = [`${approvals.length} asked`];
  const tally = new Map<string, number>();
  for (const a of approvals) {
    const word =
      a.state === 'granted'
        ? `approved by ${answeredBy(a, you)}`
        : a.state === 'denied'
          ? `turned down by ${answeredBy(a, you)}`
          : a.state === 'expired'
            ? 'not answered'
            : 'waiting';
    tally.set(word, (tally.get(word) ?? 0) + 1);
  }
  for (const [word, count] of tally) parts.push(`${count} ${word}`);
  return parts.join(' · ');
}

/** Who said yes, for a row in the approvals page's Receipts: "Approved by you", "Nothing needed approval". */
export function approvedByLine(approvals: readonly Approval[], you: string | null = null): string {
  if (approvals.length === 0) return 'Nothing needed approval';
  const people = [...new Set(approvals.filter((a) => a.state === 'granted' && a.decidedBy !== 'policy').map((a) => answeredBy(a, you)))];
  if (people.length > 0) return `Approved by ${people.length === 1 ? people[0] : `${people.slice(0, -1).join(', ')} and ${people[people.length - 1]}`}`;
  if (approvals.some((a) => a.state === 'granted')) return 'Approved by its settings';
  if (approvals.some((a) => a.state === 'pending')) return 'Waiting for you';
  return 'Not approved';
}
