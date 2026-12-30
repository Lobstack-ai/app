import { describe, expect, it } from 'vitest';
import { approvalKeyAction, approvalKeyTarget, reselect, type ApprovalKeyTarget } from './approvalKeys.js';

const page: ApprovalKeyTarget = { kind: 'other', inCard: null };
const cardBody: ApprovalKeyTarget = { kind: 'other', inCard: 'apr_2' };
const approveButton: ApprovalKeyTarget = { kind: 'control', inCard: 'apr_2' };
const linkOutside: ApprovalKeyTarget = { kind: 'control', inCard: null };
const denyBox: ApprovalKeyTarget = { kind: 'typing', inCard: 'apr_2' };
const press = (key: string, target: ApprovalKeyTarget, more: { repeat?: boolean; ctrlKey?: boolean } = {}) =>
  approvalKeyAction({ key, ...more }, target);

describe('the Approvals page’s keys and focus', () => {
  it('on the page or a card’s body, every key works', () => {
    for (const t of [page, cardBody]) {
      expect(press('j', t)).toBe('next');
      expect(press('k', t)).toBe('prev');
      expect(press('ArrowDown', t)).toBe('next');
      expect(press('a', t)).toBe('approve');
      expect(press('d', t)).toBe('deny');
      expect(press('Enter', t)).toBe('open');
    }
  });

  it('Enter on a focused button or link is the control’s own: Approve approves, the thread does not open', () => {
    expect(press('Enter', approveButton)).toBeNull();
    expect(press('Enter', linkOutside)).toBeNull();
  });

  it('on a button inside a card, the letters still work, so `a` approves in a row after focus moves', () => {
    expect(press('a', approveButton)).toBe('approve');
    expect(press('d', approveButton)).toBe('deny');
    expect(press('j', approveButton)).toBe('next');
    expect(press('k', approveButton)).toBe('prev');
  });

  it('a control outside the cards keeps every key', () => {
    for (const k of ['a', 'd', 'j', 'k', 'Enter']) expect(press(k, linkOutside)).toBeNull();
  });

  it('never while typing, with a modifier, or for a held key that would decide twice', () => {
    for (const k of ['a', 'd', 'j', 'Enter']) expect(press(k, denyBox)).toBeNull();
    expect(press('a', page, { ctrlKey: true })).toBeNull();
    expect(press('a', page, { repeat: true })).toBeNull();
    expect(press('Enter', page, { repeat: true })).toBeNull();
    expect(press('j', page, { repeat: true })).toBe('next'); // holding j still moves
  });
});

describe('classifying where a key landed', () => {
  /** A minimal element: its tag, what `closest` finds, and the card it is in. */
  const el = (tagName: string, matches: string[], card: string | null) => {
    const cardEl = card ? { dataset: { approvalId: card }, contains: () => true } : null;
    return {
      tagName,
      isContentEditable: false,
      closest: (sel: string) => {
        if (sel === '[data-approval-id]') return cardEl;
        return sel.split(',').some((s) => matches.includes(s.trim())) ? {} : null;
      },
    } as unknown as Element;
  };

  it('a button in a card is a control in that card; a link outside is a control in none', () => {
    expect(approvalKeyTarget(el('BUTTON', ['button'], 'apr_2'))).toEqual({ kind: 'control', inCard: 'apr_2' });
    expect(approvalKeyTarget(el('A', ['a[href]'], null))).toEqual({ kind: 'control', inCard: null });
  });

  it('a field, or a widget that owns its keys, is typing', () => {
    expect(approvalKeyTarget(el('TEXTAREA', [], 'apr_2')).kind).toBe('typing');
    expect(approvalKeyTarget(el('DIV', ['[role="listbox"]'], 'apr_2')).kind).toBe('typing');
  });

  it('a card’s body and the page are neither', () => {
    expect(approvalKeyTarget(el('P', [], 'apr_2'))).toEqual({ kind: 'other', inCard: 'apr_2' });
    expect(approvalKeyTarget(null)).toEqual({ kind: 'other', inCard: null });
  });
});

describe('the selection is an approval, not a position', () => {
  it('a card above the selection leaving does not move it: `a` approves the card that was chosen', () => {
    const before = ['apr_1', 'apr_2', 'apr_3'];
    const chosen = 'apr_2';
    const after = ['apr_2', 'apr_3']; // apr_1 answered elsewhere
    const now = reselect(before, after, chosen);
    expect(now).toBe('apr_2');
    // What `a` acts on is the selected card: apr_2, not the apr_3 an index of 1 would now point at.
    expect(press('a', page)).toBe('approve');
    expect(after[after.indexOf(now!)]).toBe('apr_2');
  });

  it('when the selected card itself leaves, the next one still there takes it; at the end, the one before', () => {
    expect(reselect(['1', '2', '3'], ['1', '3'], '2')).toBe('3');
    expect(reselect(['1', '2', '3', '4'], ['1', '4'], '2')).toBe('4');
    expect(reselect(['1', '2', '3'], ['1', '2'], '3')).toBe('2');
  });

  it('nothing chosen yet: the first card; nothing left: none', () => {
    expect(reselect([], ['a', 'b'], null)).toBe('a');
    expect(reselect(['a'], [], 'a')).toBeNull();
    expect(reselect(['a'], ['b'], 'zzz')).toBe('b');
  });
});
