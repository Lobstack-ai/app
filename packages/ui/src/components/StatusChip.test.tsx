import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { JobStatusChip, RunStatusChip, STATUS, chipClass, jobTone } from './StatusChip.js';

describe('one status chip (UX sweep A-16)', () => {
  it('draws a failed run in the danger style, never the faint one', () => {
    const html = renderToStaticMarkup(<RunStatusChip status="failed" />);
    expect(html).toContain('chip--bad');
    expect(html).toContain('>Failed<');
  });

  it('a failed background task looks exactly like a failed run', () => {
    const run = renderToStaticMarkup(<RunStatusChip status="failed" />);
    const job = renderToStaticMarkup(<JobStatusChip job={{ status: 'failed' }} />);
    expect(job).toBe(run);
  });

  it('waiting on a person is the outline; finished work is quiet', () => {
    expect(chipClass(STATUS.awaiting_approval.tone)).toBe('chip chip--wait');
    expect(chipClass(STATUS.blocked.tone)).toBe('chip chip--wait');
    expect(chipClass(STATUS.done.tone)).toBe('chip');
    expect(jobTone({ status: 'awaiting_plan' })).toBe('wait');
    expect(jobTone({ status: 'in_review' })).toBe('wait');
    expect(jobTone({ status: 'done' })).toBe('quiet');
  });

  it('only failure is red', () => {
    const bad = Object.entries(STATUS).filter(([, s]) => s.tone === 'bad').map(([k]) => k);
    expect(bad).toEqual(['failed']);
  });

  it('a stopped run and a failed one never share a word', () => {
    expect(STATUS.cancelled.label).not.toBe(STATUS.failed.label);
  });
});
