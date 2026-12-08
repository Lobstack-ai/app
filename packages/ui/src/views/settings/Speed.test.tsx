import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PerfCounters, type PerfSnapshot } from '@harness/core';
import { reportLaunch, resetLaunchMarks, watchFirstPaint } from '../../lib/launchMarks.js';
import { SpeedRows } from './Updates.js';

/* Settings › Updates › Speed and memory (core perf.ts), and the window's two marks. */

const MB = 1024 * 1024;

function snapshot(build: (p: PerfCounters) => void): PerfSnapshot {
  const p = new PerfCounters();
  build(p);
  return p.snapshot();
}

const html = (s: PerfSnapshot): string => renderToStaticMarkup(<SpeedRows snapshot={s} />);

describe('Speed and memory', () => {
  it('says how long opening took and how much memory is in use, in words', () => {
    const out = html(
      snapshot((p) => {
        p.mark('shell.launch', 1_000);
        p.mark('daemon.processStart', 1_200);
        p.mark('daemon.listening', 1_700);
        p.mark('ui.interactive', 3_400);
        p.sampleMemory({ rssBytes: 142 * MB, heapUsedBytes: 40 * MB, heapTotalBytes: 60 * MB, externalBytes: MB });
      }),
    );
    expect(out).toContain('Opened in 2.4 seconds');
    expect(out).toContain('500 ms of that was the background service starting.');
    expect(out).toContain('Using 142 MB of memory');
    expect(out).not.toMatch(/rss|heap|daemon|RPC/i);
  });

  it('with no window time yet, says what it does know', () => {
    const out = html(
      snapshot((p) => {
        p.mark('daemon.processStart', 1_000);
        p.mark('daemon.listening', 1_360);
      }),
    );
    expect(out).toContain('The background service started in 360 ms');
    expect(out).not.toContain('memory');
  });

  it('shows nothing when there is nothing measured', () => {
    expect(html(snapshot(() => undefined))).toBe('');
  });
});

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
