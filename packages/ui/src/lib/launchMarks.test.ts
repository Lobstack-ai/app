import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportLaunch, resetLaunchMarks, watchFirstPaint } from './launchMarks.js';

describe('the window’s marks', () => {
  afterEach(() => {
    resetLaunchMarks();
    vi.unstubAllGlobals();
  });

  it('are sent once, the paint no later than the usable moment', async () => {
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
      fn();
      return 1;
    });
    const sent: Array<[string, number]> = [];
    const send = async (name: string, at: number): Promise<void> => {
      sent.push([name, at]);
    };
    watchFirstPaint();
    reportLaunch(send);
    reportLaunch(send);
    expect(sent.map(([name]) => name)).toEqual(['ui.firstPaint', 'ui.interactive']);
    expect(sent[0]![1]).toBeLessThanOrEqual(sent[1]![1]);
    expect(Math.abs(Date.now() - sent[1]![1])).toBeLessThan(5_000);
  });

  it('a daemon that does not answer costs nothing', () => {
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
      fn();
      return 1;
    });
    expect(() => reportLaunch(() => Promise.reject(new Error('offline')))).not.toThrow();
  });
});
