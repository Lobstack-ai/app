import { approveRefusal, type Approval } from '@harness/core';
import type { AppState } from '../state/store.js';
import { isInChatSetup } from '../components/SetupCard.js';
import { structuredDetail } from '../components/ApprovalCard.js';
import { cantUndo } from './approvalLines.js';

/**
 * "Approve next" in the palette (UX 23): which request it is, said in full.
 *
 * The same order as the Approvals page and its `a` key, newest first, less
 * what a yes from here cannot settle: an app or a skill an agent asked for
 * (its card has a form to fill in) and, on a shared server, a request somebody
 * else started. The row names the request it will approve, in the card's own
 * plain sentence, and running it approves that request by its id or nothing:
 * if it was answered meanwhile, nothing else is approved in its place.
 */
export function approveNextCandidate(state: Pick<AppState, 'pendingApprovals' | 'access'>): Approval | null {
  const access = state.access;
  const order = [...state.pendingApprovals].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return (
    order.find(
      (a) =>
        a.state === 'pending' &&
        !isInChatSetup(a) &&
        !(access?.shared && approveRefusal(a.startedBy ?? null, access.you) !== null),
    ) ?? null
  );
}

/** The row's second line: who asked, how many more, and that it can't be undone when it can't. */
export function approveNextHint(approval: Approval, agentName: string | undefined, waiting: number): string {
  const more = waiting > 1 ? ` · ${waiting - 1} more waiting` : '';
  // The card's own reading, so the row and the card never disagree.
  const final = cantUndo(approval, structuredDetail(approval)?.readOnly === true) ? ' · This can’t be undone.' : '';
  return `${agentName ?? 'An agent'} asks${more}${final}`;
}

/** Still waiting, by id: the only request "Approve next" will approve. */
export function stillWaiting(state: Pick<AppState, 'pendingApprovals'>, id: string): Approval | null {
  return state.pendingApprovals.find((a) => a.id === id && a.state === 'pending') ?? null;
}
