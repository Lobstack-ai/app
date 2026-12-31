import { describe, expect, it } from 'vitest';
import type { Step, ToolCall } from '@harness/core';
import { worked } from './app.js';

describe('what a run did that worked', () => {
  it('leaves out steps that failed, were refused or never finished', () => {
    const steps = ['Read notes', 'Saved a.md', 'Sent mail', 'Thought'].map((summary, i) => ({ id: `s${i}`, kind: summary === 'Thought' ? 'think' : 'tool', summary }) as Step);
    const toolCalls = [true, false, null].map((ok, i) => ({ id: `c${i}`, stepId: `s${i}`, ok }) as ToolCall);
    expect(worked({ steps, toolCalls })).toEqual(['Read notes']);
    expect(worked(undefined)).toEqual([]);
  });
});
