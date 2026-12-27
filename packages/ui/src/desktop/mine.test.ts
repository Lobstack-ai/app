import { describe, expect, it } from 'vitest';
import type { Approval, CalendarEvent, MailMessage, MailRow } from '@harness/core';
import { dueBetween, nextOf, whenWords } from './agenda.js';
import { fitOf, together, type Planned } from './os/CalendarApp.js';
import { addDays, blocksOf, lanesOf, monthGrid, readSaid, spanOf, wallText, weekOf } from './os/calendarTime.js';
import { aboutRow, answerTo, apart, linked, mailPage, reSubject, typed, whenShort } from './os/mailWords.js';

const SAT = new Date(2026, 11, 26, 9, 50);
const at = (d: number, h: number): Date => new Date(2026, 11, d, Math.floor(h), Math.round((h % 1) * 60));
const event = (title: string, s: Date, e: Date, more: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: title, calendarId: 'c', title, allDay: false, start: s.toISOString(), end: e.toISOString(), repeats: false, repeat: '', repeatText: '', place: '', notes: '', remind: 10, guests: [], readOnly: false, yours: true, prep: null, ...more,
});

describe('typing an event the way you’d say it', () => {
  const said = (raw: string): [string, string, number | undefined, number | undefined] => {
    const r = readSaid(raw, SAT);
    return [r.title, r.day ? r.day.toDateString().slice(4, 10) : '', r.h, r.l];
  };
  it('finds the day, the time and the length, and leaves the name', () => {
    expect(said('Lunch with Priya tomorrow 12 to 1')).toEqual(['Lunch with Priya', 'Dec 27', 12, 1]);
    expect(said('Dentist Friday at 3:30pm for 45 min')).toEqual(['Dentist', 'Jan 01', 15.5, 0.75]);
    expect(said('Call mom at 5')).toEqual(['Call mom', '', 17, undefined]);
    expect(said('Stand-up Mar 8 9 to 9:30am')).toEqual(['Stand-up', 'Mar 08', 9, 0.5]);
    expect(said('Dinner tonight')).toEqual(['Dinner', 'Dec 26', 19, undefined]);
    expect(said('Review 11-1')).toEqual(['Review', '', 11, 2]);
    expect(said('Q4 numbers')).toEqual(['Q4 numbers', '', undefined, undefined]);
  });
});

describe('what goes where on a calendar', () => {
  it('splits an event at midnight', () => {
    const got = blocksOf('x', at(26, 22), at(27, 2), [at(26, 0), at(27, 0), at(28, 0)]);
    expect(got.map((b) => [b.day, b.h, b.l, b.starts, b.ends])).toEqual([[0, 22, 2, true, false], [1, 0, 2, false, true]]);
    expect(blocksOf('y', at(26, 22), at(27, 0), [at(26, 0), at(27, 0)])).toHaveLength(1);
  });
  it('puts events that meet side by side, and no others', () => {
    const b = (key: string, h: number, l: number) => ({ key, day: 0, h, l, starts: true, ends: true });
    const got = lanesOf([b('a', 9, 2), b('b', 10, 1), b('c', 11, 1), b('d', 14, 1)]);
    expect([got.get('a'), got.get('b'), got.get('c'), got.get('d')]).toEqual([{ lane: 0, of: 2 }, { lane: 1, of: 2 }, { lane: 0, of: 1 }, { lane: 0, of: 1 }]);
  });
  it('shows whole weeks, from the day the person’s week starts', () => {
    expect(weekOf(SAT)[0]!.getDate()).toBe(20);
    expect(weekOf(SAT, 1)[0]!.getDate()).toBe(21);
    expect(monthGrid(SAT)).toHaveLength(35);
    expect(monthGrid(new Date(2026, 1, 1))).toHaveLength(28);
  });
  it('has seven days, three or one, by its own width', () => {
    expect([fitOf(1180, 720, 'Week').n, fitOf(560, 600, 'Week').n, fitOf(300, 600, 'Week').n, fitOf(1180, 720, 'Day').n]).toEqual([7, 3, 1, 1]);
    expect([fitOf(1180, 720, 'Week').side, fitOf(700, 720, 'Week').side]).toEqual([true, false]);
  });
  it('writes wall time past midnight as the next day', () => {
    expect(wallText(at(31, 0), 24)).toBe('2027-01-01T00:00');
    expect(addDays(at(31, 0), 1).getFullYear()).toBe(2027);
    expect(spanOf(14, 1)).toMatch(/2:00.to.3:00|14:00 to 15:00/);
  });
  it('makes one thing of automations that run together', () => {
    const q = (h: number): Planned => ({ id: String(h), at: at(26, h), routine: {} as Planned['routine'] });
    expect(together([q(9), q(9.25), q(10)]).map((x) => x.length)).toEqual([2, 1]);
  });
});

describe('what is next', () => {
  const events = [event('Past', at(26, 8), at(26, 9)), event('Now', at(26, 9.5), at(26, 10)), event('Later', at(26, 14), at(26, 15)), event('Closed', at(26, 0), at(27, 0), { allDay: true, start: '2026-12-26', end: '2026-12-27' })];
  it('is what is on, then what starts', () => {
    expect(nextOf(events, SAT).map((e) => e.title)).toEqual(['Now', 'Later']);
    expect(whenWords(events[1]!, SAT)).toMatch(/^Now, until 10:00/);
    expect(whenWords(events[2]!, SAT)).toMatch(/^Today, (2:00|14:00)/);
    expect(whenWords(event('x', at(26, 10), at(26, 11)), SAT)).toBe('In 10 minutes');
  });
  it('reminds once, at its moment', () => {
    const list = [event('Call', at(26, 10), at(26, 11)), event('Quiet', at(26, 10), at(26, 11), { remind: null })];
    expect(dueBetween(list, at(26, 9.75), SAT).map((e) => e.title)).toEqual(['Call']);
    expect(dueBetween(list, SAT, at(26, 9.95))).toEqual([]);
  });
});

const person = (address: string, name = '') => ({ name, address });
const message = (more: Partial<MailMessage>): MailMessage => ({ id: '1', mine: false, draft: false, from: person('p@a.example', 'Priya'), to: [person('me@x.example')], cc: [], replyTo: [], subject: 'Hi', at: '', text: '', html: null, blocked: false, attachments: [], ...more });

describe('answering an email', () => {
  it('goes to who wrote it, and to everybody only when asked', () => {
    const m = message({ to: [person('me@x.example'), person('tom@x.example')], cc: [person('sam@x.example'), person('ME@x.example')] });
    expect(answerTo(m, 'me@x.example', false)).toEqual({ to: [person('p@a.example', 'Priya')], cc: [] });
    expect(answerTo(m, 'me@x.example', true)).toEqual({ to: [person('p@a.example', 'Priya'), person('tom@x.example')], cc: [person('sam@x.example')] });
    expect(answerTo(message({ replyTo: [person('list@a.example')] }), 'me@x.example', false).to).toEqual([person('list@a.example')]);
    expect(answerTo(message({ mine: true, from: person('me@x.example'), to: [person('p@a.example')] }), 'me@x.example', false).to).toEqual([person('p@a.example')]);
  });
  it('says Re once', () => {
    expect(reSubject('RE: Re: Fwd: Quote')).toBe('Re: Quote');
    expect(typed(person('p@a.example', 'Nair, Priya'))).toBe('"Nair, Priya" <p@a.example>');
  });
});

describe('showing an email', () => {
  it('folds what it answers, not what was written', () => {
    expect(apart('Yes.\n\nOn Tuesday, Dana wrote:\n> Which day?\n> D')).toEqual({ own: 'Yes.', quoted: 'On Tuesday, Dana wrote:\n> Which day?\n> D' });
    expect(apart('No quote here')).toEqual({ own: 'No quote here', quoted: '' });
    expect(apart('> only a quote').quoted).toBe('');
  });
  it('links web addresses, without the full stop after them', () => {
    expect(linked('See https://a.example/x. Or (https://b.example)')).toEqual([
      { text: 'See ', url: null }, { text: 'https://a.example/x', url: 'https://a.example/x' }, { text: '. Or (', url: null }, { text: 'https://b.example', url: 'https://b.example' }, { text: ')', url: null },
    ]);
    expect(linked('javascript:alert(1)')).toEqual([{ text: 'javascript:alert(1)', url: null }]);
  });
  it('draws HTML on a page that may load nothing', () => {
    expect(mailPage('<p>x</p>')).toContain("default-src 'none'; img-src data:");
  });
  it('says when, the short way', () => {
    expect(whenShort(at(25, 9).toISOString(), SAT)).toBe('Yesterday');
    expect(whenShort(at(3, 9).toISOString(), SAT)).toMatch(/Dec/);
  });
  it('ties an agent’s question to a conversation only by the person and the subject', () => {
    const row = { from: person('p@a.example'), subject: 'Re: Thursday’s call' } as MailRow;
    const a = (detailJson: string): Approval => ({ intention: 'Reply', detailJson }) as Approval;
    expect(aboutRow(a('{"to":"P@a.example","subject":"Re: Thursday’s call"}'), row)).toBe(true);
    expect(aboutRow(a('{"to":"p@a.example","subject":"Invoice"}'), row)).toBe(false);
  });
});
