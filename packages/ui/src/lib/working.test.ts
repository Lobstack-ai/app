import { describe, expect, it } from 'vitest';
import type { Run } from '@harness/core';
import { formatStopwatch, runToStop, workingLine } from './working.js';

const run = (id: string, status: Run['status'], startedAt: string): Run =>
  ({ id, status, startedAt, messageId: `m_${id}`, threadId: 't', botId: 'b' }) as Run;

describe('the working row (UX 5)', () => {
  it('reads like a stopwatch', () => {
    expect(formatStopwatch(0)).toBe('0:00');
    expect(formatStopwatch(12_400)).toBe('0:12');
    expect(formatStopwatch(72_000)).toBe('1:12');
    expect(formatStopwatch(3_729_000)).toBe('1:02:09');
  });

  it('shows the clock only after three seconds', () => {
    expect(workingLine(null, 2_999)).toEqual({ what: 'Working', clock: null });
    expect(workingLine(null, 12_000)).toEqual({ what: 'Working', clock: '0:12' });
  });

  it('names the step in plain words, never machinery', () => {
    expect(workingLine('Read a file', 5_000).what).toBe('Read a file…');
    expect(workingLine('Searching the web…', 5_000).what).toBe('Searching the web…');
    expect(workingLine('Used request login', 5_000).what).toBe('Working');
  });

  it('Esc stops the newest run still going here, and nothing finished', () => {
    const runs = [
      run('a', 'done', '2026-11-03T10:00:00Z'),
      run('b', 'running', '2026-11-03T10:01:00Z'),
      run('c', 'queued', '2026-11-03T10:02:00Z'),
      run('d', 'cancelled', '2026-11-03T10:03:00Z'),
    ];
    expect(runToStop(runs)?.id).toBe('c');
    expect(runToStop([runs[0]!, runs[3]!])).toBeNull();
  });
});
