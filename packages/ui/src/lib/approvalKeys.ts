/**
 * The Approvals page's own keys (views/ApprovalInbox.tsx), written once for
 * the page's hint and the shortcuts sheet (UX 23). Bare letters, so they work
 * only on that page and never while typing; `d` opens the deny box rather
 * than denying, since a denial can't be taken back.
 */
export interface ApprovalKey {
  keys: readonly string[];
  /** On the page, after the keys: "move". */
  short: string;
  /** On the sheet. */
  label: string;
}

export const APPROVAL_KEYS: readonly ApprovalKey[] = [
  { keys: ['j', 'k'], short: 'move', label: 'Next or previous request' },
  { keys: ['a'], short: 'approve', label: 'Approve the selected request' },
  { keys: ['d'], short: 'deny', label: 'Deny it (you confirm first)' },
  { keys: ['Enter'], short: 'open conversation', label: 'Open its conversation' },
];

/** The sheet's rows: "j / k", "a", ... */
export function approvalSheet(): Array<{ label: string; keys: string }> {
  return APPROVAL_KEYS.map((k) => ({ label: k.label, keys: k.keys.join(' / ') }));
}
