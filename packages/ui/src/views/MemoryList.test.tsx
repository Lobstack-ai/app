import { describe, expect, it } from 'vitest';
import type { ToolCall } from '@harness/core';
import { readable } from './MemoryList.js';
import { rememberedBy } from '../components/RunCard.js';

describe('the Memory page', () => {
  it('shows a line the way a person reads it: no bullet, no pin marker', () => {
    expect(readable('- [pin] Ships on Thursdays')).toBe('Ships on Thursdays');
    expect(readable('  * Likes tables')).toBe('Likes tables');
    expect(readable('Based in Chicago')).toBe('Based in Chicago');
  });
});

describe('a note remembered during a run', () => {
  const call = (over: Partial<ToolCall>): ToolCall =>
    ({ id: 'tc', tool: 'harness/remember', argsJson: '{}', resultJson: null, ok: true, ...over }) as ToolCall;

  it('is offered back with an undo when the call wrote something', () => {
    expect(rememberedBy(call({ resultJson: JSON.stringify({ ok: true, id: 'mem_1', remembered: 'Prefers PDFs' }) }))).toEqual({
      id: 'mem_1',
      remembered: 'Prefers PDFs',
    });
    expect(rememberedBy(call({ tool: 'remember_about_person', resultJson: JSON.stringify({ ok: true, id: 'mem_2', remembered: 'Chicago' }) }))?.id).toBe('mem_2');
  });

  it('is not when the call failed, was something else, or wrote no id', () => {
    expect(rememberedBy(call({ resultJson: JSON.stringify({ ok: false, error: 'fact was empty' }) }))).toBeNull();
    expect(rememberedBy(call({ tool: 'recall_memory', resultJson: JSON.stringify({ ok: true, id: 'x', remembered: 'y' }) }))).toBeNull();
    expect(rememberedBy(call({ resultJson: 'not json' }))).toBeNull();
    expect(rememberedBy(null)).toBeNull();
  });
});
