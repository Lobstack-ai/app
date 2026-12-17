import type { Approval, ReceiptShareView, ReceiptSnapshot } from '@harness/core';
import { RECEIPT_SHARE_VERSION } from '@harness/core';
import { approvalsLine, clockOf, decisionLine, type ReceiptStep } from './receiptPage.js';

/*
 * "Copy link" on a receipt (approved design, 2026-12-15): the snapshot that
 * gets sealed, and the words around the link. Pure, so the page and the
 * tests say it the same way.
 *
 * The snapshot is what the receipt page already says, and nothing more: the
 * steps' plain titles and their one extra line, never a tool's input or
 * output. It is read by teammates on lobstack.ai, so nobody is "you" in it:
 * an approval this person gave carries their name, and the times are dates,
 * not "Today".
 */

export interface SnapshotInput {
  title: string;
  botName: string;
  steps: readonly ReceiptStep[];
  approvals: readonly Approval[];
  agent: string;
  runtime: string;
  changed: string;
  cost: string;
  /** "14 seconds" */
  took: string;
  ranAt: string;
  /** The name this person goes by in the shared workspace, for approvals they gave. */
  me: string | null;
  /** The shared workspace's name; the daemon puts its own in, whatever this says. */
  workspace: string;
}

/** An approval as a teammate reads it: this person's own answer carries their name. */
function named(a: Approval, me: string | null): Approval {
  if (a.decidedBy === 'policy' || a.decidedByName?.trim()) return a;
  return { ...a, decidedByName: me ?? 'the person who shared this' };
}

/** "Dec 15, 2:41 PM" */
export function dateTimeOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${clockOf(iso)}`;
}

export function receiptSnapshot(r: SnapshotInput): ReceiptSnapshot {
  const approvals = r.approvals.map((a) => named(a, r.me));
  const byId = new Map(approvals.map((a) => [a.id, a] as const));
  return {
    v: RECEIPT_SHARE_VERSION,
    title: r.title,
    intro: `What ${r.botName} did, what it changed, and who said yes.`,
    steps: r.steps.map((s) => {
      const a = s.approval ? (byId.get(s.approval.id) ?? named(s.approval, r.me)) : null;
      const said = a ? decisionLine(a, null) : null;
      return { title: s.title, detail: s.detail, failed: s.failed, said: said ? { text: said.text, yes: said.yes } : null };
    }),
    approvals: approvals.map((a) => ({
      state: a.state === 'granted' || a.state === 'denied' || a.state === 'expired' ? a.state : 'pending',
      by: a.state === 'granted' || a.state === 'denied' ? (a.decidedBy === 'policy' ? 'its settings' : (a.decidedByName ?? null)) : null,
      at: a.decidedAt ?? null,
    })),
    agent: r.agent,
    runtime: r.runtime,
    changed: r.changed,
    approvalsLine: approvalsLine(approvals, null),
    cost: r.cost,
    time: r.took,
    ranAt: r.ranAt,
    workspace: r.workspace,
  };
}

/** What the link box shows: `lobstack.ai/r/7Kq2…`, never the key. */
export function shortLink(link: string): string {
  try {
    const u = new URL(link);
    const host = u.host.replace(/^www\./, '');
    const id = u.pathname.split('/').pop() ?? '';
    return `${host}/r/${id.slice(0, 4)}…`;
  } catch {
    return 'lobstack.ai/r/…';
  }
}

/** "Link works for 30 days", "Link works for 1 more day". */
export function linkLife(share: Pick<ReceiptShareView, 'expiresAt'>, now = Date.now()): string {
  const days = Math.max(1, Math.ceil((Date.parse(share.expiresAt) - now) / 86_400_000));
  if (days >= 30) return 'Link works for 30 days';
  return `Link works for ${days} more day${days === 1 ? '' : 's'}`;
}
