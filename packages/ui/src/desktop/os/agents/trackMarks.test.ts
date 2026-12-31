import type { Approval, FeedbackEvent } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { compare, kindOf, marksOf, spans, summary, type Mark } from './trackMarks.js';

const now = Date.parse('2026-12-26T12:00:00Z');
const a = (x: Partial<Approval>): Approval => ({ id: 'a', botId: 'b', runId: 'r', decidedBy: 'person', state: 'granted', kind: 'mcp', target: 'gmail/send_email', detail: '', intention: 'Send it', createdAt: '2026-12-20T00:00:00Z', decidedAt: '2026-12-20T00:00:00Z', ...x }) as Approval;

describe('an agent’s track record', () => {
  it('counts only what the person decided, in the last 90 days', () => {
    const marks = marksOf('b', [a({ id: '1' }), a({ id: '2', state: 'denied' }), a({ id: '3', decidedBy: 'policy' }), a({ id: '4', botId: 'other' }), a({ id: '5', decidedAt: '2026-01-01T00:00:00Z' })], [{ id: 'e', kind: 'edit', botId: 'b', text: 'Reply', before: 'a', after: 'b', createdAt: '2026-12-21T00:00:00Z' } as FeedbackEvent], now);
    expect(marks.map((m) => m.how)).toEqual(['same', 'no', 'edit']);
    expect(summary(marks).title).toBe('Too early to say. 3 decisions so far');
    expect(summary(marks).rest).toBe('You changed 1 first, you said no to 1');
  });
  it('puts each in its own week when they go back that far, and says a command without the walk to its folder', () => {
    const marks = marksOf('b', [a({ id: '1', decidedAt: '2026-12-26T09:00:00Z', kind: 'shell', intention: 'cd "C:/Users/me/wt/th_1" && git show main' }), a({ id: '2', decidedAt: '2026-10-05T12:00:00Z' })], [], now);
    const w = spans(marks, now, 'en-US');
    expect(w).toHaveLength(13);
    expect(w[12]!.label).toBe('This week');
    expect(w[12]!.marks.map((m) => m.words)).toEqual(['git show main']);
    expect(w.flatMap((x) => x.marks)).toHaveLength(2);
    expect(w.at(-1)!.tick).toBe('This week');
  });
  it('is only as wide as there is time to show: hours for a first day, then days', () => {
    const at = (iso: string): Mark[] => marksOf('b', [a({ id: '1', decidedAt: iso }), a({ id: '2', decidedAt: '2026-12-26T12:00:00Z' })], [], now);
    const hours = spans(at('2026-12-26T08:00:00Z'), now, 'en-US');
    expect(hours).toHaveLength(8);
    expect(hours.at(-1)!.marks).toHaveLength(1);
    const days = spans(at('2026-12-20T08:00:00Z'), now, 'en-US');
    expect([days.length, days.at(-1)!.label, days.flatMap((d) => d.marks).length]).toEqual([7, 'Today', 2]);
  });
  it('counts one yes once, and says what was done', () => {
    const marks = marksOf('b', [a({ id: '1', target: 'notion-hosted/notion-update-page', intention: 'Run notion-update-page on notion-hosted' }), a({ id: '2', target: 'x', intention: 'lobstack-2d1c66: notion-hosted__notion-update-page' })], [], now);
    expect(marks.map((m) => m.words)).toEqual(['Updated a page in Notion']);
  });
  it('sorts by what it was', () => {
    expect(kindOf(a({}))).toBe('mail');
    expect(kindOf(a({ kind: 'payment', target: 'x' }))).toBe('pay');
    expect(kindOf(a({ kind: 'shell', target: 'git push' }))).toBe('push');
    expect(kindOf(a({ target: 'googlecalendar/create_event' }))).toBe('ev');
    expect(kindOf(a({ target: 'notion/create_page' }))).toBe('work');
  });
  it('shows what changed between two drafts', () => {
    const d = compare('Hi Jen, I hope this finds you well. See the quote', 'Hi Jen, did you see the quote');
    expect(d.was).toEqual([{ words: 'Hi Jen,', changed: false }, { words: 'I hope this finds you well. See', changed: true }, { words: 'the quote', changed: false }]);
    expect(d.now[1]).toEqual({ words: 'did you see', changed: true });
  });
});
