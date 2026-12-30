import { describe, expect, it } from 'vitest';
import type { Artifact, Message } from '@harness/core';
import { whereTo } from './ChatSide.js';

const plan = { id: 'art_1', messageId: 'msg_1', name: 'next-enhancements.md', title: 'Next enhancements' } as Artifact;
const said = [{ id: 'msg_1' }, { id: 'msg_2' }] as Message[];

describe('a link in what a coding agent wrote', () => {
  it('opens the plan it made, by name or by the message it came with', () => {
    /* Both of these did nothing in 0.13.0. */
    expect(whereTo('next-enhancements.md', [plan], said, [])).toEqual({ kind: 'made', file: plan });
    expect(whereTo('#thread/th_1/msg_1', [plan], said, [])).toEqual({ kind: 'made', file: plan });
  });
  it('opens a file of the project, when there is only one it can be', () => {
    expect(whereTo('src/app.ts#L4', [], said, ['src/app.ts'])).toEqual({ kind: 'project', path: 'src/app.ts' });
    expect(whereTo('./app.ts', [], said, ['src/app.ts'])).toEqual({ kind: 'project', path: 'src/app.ts' });
    expect(whereTo('app.ts', [], said, ['a/app.ts', 'b/app.ts'])).toBeNull();
  });
  it('goes to the message, or to another conversation, and never nowhere', () => {
    expect(whereTo('#thread/th_1/msg_2', [plan], said, [])).toEqual({ kind: 'message', id: 'msg_2' });
    expect(whereTo('#thread/th_9/msg_9', [plan], said, [])).toEqual({ kind: 'elsewhere', threadId: 'th_9', messageId: 'msg_9' });
    expect(whereTo('#thread/th_9', [plan], said, [])).toEqual({ kind: 'elsewhere', threadId: 'th_9', messageId: null });
  });
});
