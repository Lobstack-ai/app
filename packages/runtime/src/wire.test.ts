import { describe, expect, it } from 'vitest';
import type { LocalToolSpec } from '@harness/core';
import { irreversibleWord } from './wire.js';

const tool = (over: Partial<LocalToolSpec>): LocalToolSpec => ({
  name: 'delete_table',
  description: '',
  parameters: { type: 'object', properties: {} },
  readOnly: false,
  handler: async () => ({}),
  ...over,
}) as LocalToolSpec;

describe("irreversibleWord: the tool's own word on the ask", () => {
  it('a harness tool always answers; unset means it can be undone', () => {
    expect(irreversibleWord(tool({ irreversible: true }), undefined)).toEqual({ irreversible: true });
    expect(irreversibleWord(tool({ name: 'post_document' }), undefined)).toEqual({ irreversible: false });
  });

  it('a connector tool answers only when its server annotated it destructive', () => {
    expect(irreversibleWord(undefined, { destructive: true })).toEqual({ irreversible: true });
    expect(irreversibleWord(undefined, {})).toEqual({});
    expect(irreversibleWord(undefined, undefined)).toEqual({});
  });
});
