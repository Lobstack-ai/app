import { afterEach, describe, expect, it, vi } from 'vitest';
import { addMinute, clockOf, holdTimer, leftOf, lengthWords, setTimers, startTimer, stopTimer, takeDone, timersNow } from './timers.js';

afterEach(() => {
  setTimers([]);
  vi.useRealTimers();
});

describe('timers', () => {
  it('counts down, holds and goes on', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    startTimer(600);
    const id = timersNow()[0]!.id;
    vi.setSystemTime(1_060_000);
    expect(clockOf(leftOf(timersNow()[0]!))).toBe('9:00');
    holdTimer(id);
    vi.setSystemTime(1_160_000);
    expect(clockOf(leftOf(timersNow()[0]!))).toBe('9:00');
    addMinute(id);
    holdTimer(id);
    expect(clockOf(leftOf(timersNow()[0]!))).toBe('10:00');
  });
  it('is over once, and only then', () => {
    vi.useFakeTimers({ now: 0 });
    startTimer(60, 'Tea');
    startTimer(120);
    expect(takeDone(59_000)).toEqual([]);
    expect(takeDone(60_000).map((t) => t.name)).toEqual(['Tea']);
    expect(takeDone(60_000)).toEqual([]);
    stopTimer(timersNow()[0]!.id);
    expect(timersNow()).toEqual([]);
  });
  it('says how long in words', () => {
    expect([lengthWords(45), lengthWords(600), lengthWords(90), lengthWords(3600), lengthWords(5400)]).toEqual(['45 sec', '10 min', '1 min 30 sec', '1 hr', '1 hr 30 min']);
    expect(clockOf(3_661_000)).toBe('1:01:01');
  });
});
