import { describe, expect, it } from 'vitest';
import type { Approval, Message } from '@harness/core';
import { answered } from './Approval.js';
import { goesOn } from './Chat.js';

const a = (state: Approval['state'], decidedBy: Approval['decidedBy'] = 'person', intention = 'Read the README'): Approval => ({ state, decidedBy, intention, kind: 'read' }) as unknown as Approval;
const did = (x: Approval): string => x.intention;

describe('what was already answered', () => {
  it('is one sentence, however many there were', () => {
    expect(answered([a('granted')], did)).toBe('You said yes: Read the README');
    expect(answered([a('denied')], did)).toBe('You said no: Read the README');
    /* Nobody asked the person: it never says they answered. */
    expect(answered([a('denied', 'policy')], did)).toBe('Your settings don’t allow this: Read the README');
    expect(answered([a('granted'), a('denied', 'policy')], did)).toBe('You said yes once and your settings stopped one');
    expect(answered(Array.from({ length: 11 }, () => a('granted')), did)).toBe('You said yes 11 times');
    expect(answered([a('granted'), a('granted'), a('denied')], did)).toBe('You said yes twice and no once');
    expect(answered([a('denied'), a('denied')], did)).toBe('You said no twice');
    expect(answered([a('granted'), a('granted', 'policy'), a('expired')], did)).toBe('You said yes once, your rules allowed one and one went unanswered');
  });
});
describe('one agent, still talking', () => {
  const m = (authorId: string, at: string, authorKind = 'bot'): Message => ({ authorId, authorKind, createdAt: at }) as unknown as Message;
  it('keeps its name to itself for five minutes', () => {
    expect(goesOn(m('x', '2026-12-30T00:00:00Z'), m('x', '2026-12-30T00:04:00Z'))).toBe(true);
    expect(goesOn(m('x', '2026-12-30T00:00:00Z'), m('x', '2026-12-30T00:06:00Z'))).toBe(false);
    expect(goesOn(m('y', '2026-12-30T00:00:00Z'), m('x', '2026-12-30T00:01:00Z'))).toBe(false);
    expect(goesOn(m('x', '2026-12-30T00:00:00Z', 'human'), m('x', '2026-12-30T00:01:00Z'))).toBe(false);
    expect(goesOn(undefined, m('x', '2026-12-30T00:01:00Z'))).toBe(false);
  });
});
