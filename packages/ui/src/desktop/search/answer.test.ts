import { describe, expect, it } from 'vitest';
import { answerTo, moneyAsked, seconds, sum } from './answer.js';

const rates = { date: '2026-12-24', source: 'European Central Bank', rates: { EUR: 1, USD: 1.0695, GBP: 0.83718, JPY: 173.21 } };
const say = (q: string): string | undefined => answerTo(q, { rates, now: new Date('2026-12-26T18:00:00Z'), here: 'America/Chicago' })?.answer;

describe('sums', () => {
  it.each([
    ['2+2', 4],
    ['1,200 * 3', 3600],
    ['20% of 85', 17],
    ['100 + 8%', 108],
    ['2 ^ 3 ^ 2', 512],
    ['(4 + 6) x 2', 20],
    ['10 minus 4 times 2', 2],
    ['-3 - -5', 2],
  ])('%s', (q, v) => expect(sum(q)).toBeCloseTo(v));
  it.each(['2026-12-26', '312-555-0142', '12/26/2026', 'alert(1)', '1/0', '4', '(2+', 'invoice 4021', '2+2; process'])('leaves %s alone', (q) => expect(sum(q)).toBeNull());
  it('keeps dollars as dollars', () => expect(say('$1,240 + $19.5')).toBe('$1,259.50'));
});

describe('units, places and money', () => {
  it.each([
    ['5 miles in km', '8.047 km'],
    ['72 f to c', '22.2 °C'],
    ['2 cups to ml', '473.176 ml'],
    ['100 euros in dollars', '$106.95 USD'],
    ['$2k to yen', '¥323,908'],
    ['time in Tokyo', '3:00 AM'],
    ["what's the time in london?", '6:00 PM'],
  ])('%s', (q, a) => expect(say(q)).toBe(a));
  it('says where a rate is from, and when', () => expect(answerTo('100 euros in dollars', { rates })?.note).toBe('€100.00 EUR · European Central Bank rate, December 24'));
  it('has no money answer without a rate, and knows it was asked', () => {
    expect(answerTo('100 euros in dollars')).toBeNull();
    expect(moneyAsked('100 euros in dollars')).toEqual({ amount: 100, from: 'EUR', to: 'USD' });
    expect(moneyAsked('5 miles in km')).toBeNull();
  });
  it('does not mix kinds, or take a word from the language itself for one', () => {
    expect(say('5 miles in kg')).toBeUndefined();
    expect(say('5 constructor in constructor')).toBeUndefined();
  });
  it('says how far a place is from here', () => expect(answerTo('time in tokyo', { now: new Date('2026-12-26T18:00:00Z'), here: 'America/Chicago' })?.note).toBe('Tokyo · Sunday · 15 hours ahead'));
});

describe('timers', () => {
  it('reads lengths', () => expect([seconds('1h 30m'), seconds('90 sec'), seconds('2 hours'), seconds('soon')]).toEqual([5400, 90, 7200, 0]));
  it.each([
    ['timer 10 min', 'Start a 10 min timer', 'Timer', 600],
    ['set a tea timer for 4 minutes', 'Start a 4 min timer', 'tea', 240],
    ['5 minute timer', 'Start a 5 min timer', 'Timer', 300],
    ['remind me in 20 min to call Priya', 'Remind me in 20 min', 'Call Priya', 1200],
  ])('%s', (q, title, name, s) => expect(answerTo(q)).toMatchObject({ title, timer: { name, seconds: s } }));
});
