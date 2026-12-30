import { describe, expect, it } from 'vitest';
import type { Approval } from '@harness/core';
import { successorOf, withLeaving } from './leaving.js';
import { toastApproved } from '../components/ApprovalCard.js';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';

const a = (id: string): { id: string } => ({ id });
const ids = (l: { id: string }[]): string[] => l.map((x) => x.id);

describe('an answered card folds away in place (UX 6)', () => {
  it('keeps a leaving card where it was', () => {
    const prev = [a('1'), a('2'), a('3')];
    const next = [a('1'), a('3')];
    expect(ids(withLeaving(prev, next, new Map([['2', a('2')]])))).toEqual(['1', '2', '3']);
  });

  it('keeps a leaving first card first, and a new arrival on top', () => {
    const prev = [a('1'), a('2')];
    const next = [a('0'), a('2')];
    expect(ids(withLeaving(prev, next, new Map([['1', a('1')]])))).toEqual(['0', '1', '2']);
  });

  it('is just the list once nothing is leaving', () => {
    expect(ids(withLeaving([a('1')], [a('2')], new Map()))).toEqual(['2']);
  });

  it('hands focus to the next card waiting, else the one before', () => {
    const display = [a('1'), a('2'), a('3'), a('4')];
    expect(successorOf(display, '2', new Set(['2']))?.id).toBe('3');
    expect(successorOf(display, '2', new Set(['2', '3']))?.id).toBe('4');
    expect(successorOf(display, '4', new Set(['4']))?.id).toBe('3');
    expect(successorOf([a('1')], '1', new Set(['1']))).toBeNull();
  });

  it('says Approved with a way to the conversation, one notice at a time', () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    const one = { id: 'apr_1', intention: 'Send the summary', threadId: 'thr_1' } as Approval;
    const two = { id: 'apr_2', intention: 'Post in #ops', threadId: 'thr_2' } as Approval;
    toastApproved(actions, one);
    toastApproved(actions, two);
    const toasts = store.getSnapshot().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]!.message).toBe('Approved: Post in #ops');
    expect(toasts[0]!.action?.label).toBe('Open conversation');
    transport.close();
  });
});
