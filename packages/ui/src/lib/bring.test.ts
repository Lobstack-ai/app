import { describe, expect, it } from 'vitest';
import { csvRows, eventsIn, loginsIn } from './bring.js';

describe('bringing things from another browser', () => {
  it('reads quoted commas, quotes and line ends', () => {
    expect(csvRows('a,"b, c","say ""hi"""\r\n"two\nlines",x,\n')).toEqual([['a', 'b, c', 'say "hi"'], ['two\nlines', 'x', '']]);
  });
  it('finds passwords whatever order the columns are in, and leaves out what is not a site', () => {
    const csv = '\uFEFFname,url,username,password,note\nShop,https://shop.example/login,me,"p,w",\nApp,android://x,me,pw,\nEmpty,https://b.example,me,,\n';
    expect(loginsIn(csv)).toEqual([{ site: 'https://shop.example/login', username: 'me', password: 'p,w' }]);
    expect(() => loginsIn('name,age\nA,3')).toThrow('no passwords');
  });
  it('reads events, a day long and an hour long', () => {
    const ics = ['BEGIN:VEVENT', 'SUMMARY:Lunch\\, with', '  Sam', 'DTSTART;TZID=X:20261224T120000', 'DTEND;TZID=X:20261224T130000', 'LOCATION:Cafe', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261225', 'END:VEVENT'].join('\r\n');
    const [a, b] = eventsIn(ics, 'c1');
    expect(a).toMatchObject({ calendarId: 'c1', title: 'Lunch, with Sam', allDay: false, start: '2026-12-24T12:00', end: '2026-12-24T13:00', place: 'Cafe' });
    expect(b).toMatchObject({ allDay: true, start: '2026-12-25', end: '2026-12-26' });
  });
});
