import { describe, expect, it } from 'vitest';
import type { Message, Run, Thread, ThreadView } from '@harness/core';
import { Store } from './store.js';

/* Reading further up a long conversation adds to it, and changes nothing that is already there (#213). */

const message = (id: string): Message => ({ id, threadId: 't', authorKind: 'human', authorId: 'user', bodyMd: id, createdAt: '2026-12-29T10:00:00.000Z' }) as unknown as Message;
const run = (id: string, messageId: string, status = 'done'): Run => ({ id, messageId, threadId: 't', botId: 'b', status }) as unknown as Run;
const view = (over: Partial<ThreadView>, id = 't'): ThreadView => ({ thread: { id } as Thread, messages: [], runs: [], steps: [], toolCalls: [], approvals: [], artifacts: [], attachments: [], ...over });

describe('the earlier part of a conversation', () => {
  it('goes in above, once, with the work that belongs to it', () => {
    const store = new Store();
    store.openThreadView(view({ messages: [message('c'), message('d')], runs: [run('r2', 'd', 'running')], earlier: 2 }));
    store.addEarlier(view({ messages: [message('a'), message('b'), message('c')], runs: [run('r1', 'b'), run('r2', 'd')], earlier: 0 }));
    const s = store.getSnapshot();
    expect(s.messageIds).toEqual(['a', 'b', 'c', 'd']);
    expect(s.earlier).toBe(0);
    expect(s.runs.map((r) => `${r.id} ${r.status}`)).toEqual(['r1 done', 'r2 running']);
    expect(store.getMessage('a')?.bodyMd).toBe('a');
  });

  it('is dropped when another conversation was opened meanwhile', () => {
    const store = new Store();
    store.openThreadView(view({ messages: [message('c')], earlier: 0 }, 'other'));
    store.addEarlier(view({ messages: [message('a')] }));
    expect(store.getSnapshot().messageIds).toEqual(['c']);
  });

  it('a service from before this sends the whole conversation, and nothing asks for more', () => {
    const store = new Store();
    store.openThreadView(view({ messages: [message('a')] }));
    expect(store.getSnapshot().earlier).toBe(0);
  });
});
