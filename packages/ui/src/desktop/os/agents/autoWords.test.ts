import { describe, expect, it } from 'vitest';
import { asksFirst, cronOf, readCron, readWords, routineTitle, whenWords } from './autoWords.js';

describe('automations in words', () => {
  it('reads a whole sentence', () => {
    expect(readWords('Every Friday at 4, list what’s still open')).toEqual({ days: '5', h: 16, do: 'list what’s still open' });
    expect(readWords('every weekday at 7:30 am, sum up my email.')).toEqual({ days: 'weekday', h: 7.5, do: 'sum up my email' });
    expect(readWords('Every day at 12 am, back up')).toEqual({ days: 'day', h: 0, do: 'back up' });
    expect(readWords('Every evening, tidy the inbox')).toEqual({ days: 'day', h: 18, do: 'tidy the inbox' });
    expect(readWords('Sum up my email')).toBeNull();
    expect(readWords('Every Friday at 4')).toBeNull();
  });
  it('goes to a schedule and back', () => {
    for (const [d, h] of [['weekday', 7], ['day', 0], ['0', 23.75], ['5', 16.5]] as const) expect(readCron(cronOf(d, h))).toEqual({ days: d, h });
    expect(readCron('*/5 * * * *')).toBeNull();
    expect(readCron('7 9 * * 1')).toBeNull();
    expect(readCron(null)).toBeNull();
  });
  it('says it the way a person would', () => {
    expect(whenWords('weekday', 7)).toBe('Every weekday at 7 AM');
    expect(routineTitle({ name: 'Post the sales summary', scheduleCron: '0 7 * * 1-5' })).toBe('Every weekday at 7 AM, post the sales summary');
    expect(routineTitle({ name: 'CRM tidy', scheduleCron: null })).toBe('CRM tidy');
    expect(asksFirst('send the invoice')).toBe(true);
    expect(asksFirst('draft a reply')).toBe(false);
  });
});
