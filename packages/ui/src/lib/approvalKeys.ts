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
  { keys: ['d'], short: 'not now', label: 'Not now (Enter to confirm)' },
  { keys: ['Enter'], short: 'open conversation', label: 'Open its conversation' },
];

/** The sheet's rows: "j / k", "a", ... */
export function approvalSheet(): Array<{ label: string; keys: string }> {
  return APPROVAL_KEYS.map((k) => ({ label: k.label, keys: k.keys.join(' / ') }));
}

/* ------------------------------------------------------------------ */
/* Which key does what, and where                                      */
/* ------------------------------------------------------------------ */

export type ApprovalKeyAction = 'next' | 'prev' | 'approve' | 'deny' | 'open';

/**
 * Where a key landed, as far as the page's keys care:
 *  - `typing`: a text field, a select, or a widget that owns its own arrows
 *    and letters (a list, a menu, a combobox, a dialog) -- the page stands down;
 *  - `control`: a button, a link or another control that Enter activates;
 *  - `other`: the page, a card's body, anything that is not a control.
 * `inCard` is the approval whose card holds focus, if any.
 */
export interface ApprovalKeyTarget {
  kind: 'typing' | 'control' | 'other';
  inCard: string | null;
}

export interface ApprovalKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
}

/**
 * The page's action for a key, or null to leave the key alone.
 *
 * Enter on a focused button or link is that control's own: it runs, and the
 * page does not also open the conversation (UX 6 moves focus to the next
 * card's Approve, and Enter there must approve). Outside the cards, a control
 * keeps every key. Inside a card, `a`, `d`, `j` and `k` (and the arrows) still
 * work -- letters and arrows mean nothing to a button -- and act on that card,
 * so approving in a row with `a` keeps working after focus has moved. A key
 * held down moves, but never approves, denies or opens twice.
 */
export function approvalKeyAction(e: ApprovalKeyEvent, target: ApprovalKeyTarget): ApprovalKeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return null;
  if (target.kind === 'typing') return null;
  if (target.kind === 'control' && target.inCard === null) return null;
  switch (e.key) {
    case 'j':
    case 'ArrowDown':
      return 'next';
    case 'k':
    case 'ArrowUp':
      return 'prev';
    case 'a':
      return e.repeat ? null : 'approve';
    case 'd':
      return e.repeat ? null : 'deny';
    case 'Enter':
      return e.repeat || target.kind === 'control' ? null : 'open';
    default:
      return null;
  }
}

/** Widgets that own their keys, and controls that Enter activates. */
const OWNS_KEYS =
  '[role="listbox"], [role="menu"], [role="menubar"], [role="combobox"], [role="slider"], [role="spinbutton"], [role="radiogroup"], [role="tablist"], [role="tree"], [role="grid"], [role="dialog"], [role="alertdialog"]';
const CONTROL =
  'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="tab"], [role="option"], [role="radio"]';

/** Classify the element a key landed on, for `approvalKeyAction`. */
export function approvalKeyTarget(el: Element | null): ApprovalKeyTarget {
  if (!el || typeof el.closest !== 'function') return { kind: 'other', inCard: null };
  const card = el.closest<HTMLElement>('[data-approval-id]');
  const inCard = card?.dataset.approvalId ?? null;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable === true) {
    return { kind: 'typing', inCard };
  }
  // A widget inside the card owns its keys; the page's own container does not count.
  const owner = el.closest(OWNS_KEYS);
  if (owner && (!card || card.contains(owner))) return { kind: 'typing', inCard };
  if (el.closest(CONTROL)) return { kind: 'control', inCard };
  return { kind: 'other', inCard };
}

/**
 * The selected approval after the list changed under it.
 *
 * The selection is an approval, not a position: a card above it leaving must
 * not move it, or `a` would approve a card nobody chose. Only when the
 * selected card itself leaves does it move -- to the next card that is still
 * there, in the order the list had, or else the one before; with nothing
 * chosen yet, the first card.
 */
export function reselect(prev: readonly string[], next: readonly string[], selected: string | null): string | null {
  if (next.length === 0) return null;
  if (selected !== null && next.includes(selected)) return selected;
  const at = selected === null ? -1 : prev.indexOf(selected);
  if (at < 0) return next[0]!;
  const still = new Set(next);
  for (let i = at + 1; i < prev.length; i++) if (still.has(prev[i]!)) return prev[i]!;
  for (let i = at - 1; i >= 0; i--) if (still.has(prev[i]!)) return prev[i]!;
  return next[0]!;
}
