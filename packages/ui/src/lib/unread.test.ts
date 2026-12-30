import { afterEach, describe, expect, it } from 'vitest';
import { finishedUnseen, unread } from './unread.js';

afterEach(() => unread.reset());

describe('unread agents (UX 18)', () => {
  it('marks, clears, and keeps each workspace apart', () => {
    unread.mark('ws_a', 'bot_1');
    unread.mark('ws_a', 'bot_1');
    expect(unread.has('ws_a', 'bot_1')).toBe(true);
    expect(unread.has('ws_b', 'bot_1')).toBe(false);
    unread.clear('ws_a', 'bot_1');
    expect(unread.has('ws_a', 'bot_1')).toBe(false);
  });

  it('a seed is a first look only: once a workspace has a record, it is left alone', () => {
    unread.seedIfUnknown('ws_a', ['bot_1']);
    expect(unread.has('ws_a', 'bot_1')).toBe(true);
    unread.clear('ws_a', 'bot_1');
    unread.seedIfUnknown('ws_a', ['bot_1']);
    expect(unread.has('ws_a', 'bot_1')).toBe(false);
  });

  it('tells its listeners', () => {
    let n = 0;
    const off = unread.subscribe(() => (n += 1));
    unread.mark('ws_a', 'bot_1');
    unread.clear('ws_a', 'bot_1');
    off();
    unread.mark('ws_a', 'bot_2');
    expect(n).toBe(2);
  });

  it('a reply that finished off screen is unread; one you watched, or one that failed, is not', () => {
    expect(finishedUnseen({ status: 'done', botId: 'bot_1' }, null)).toBe(true);
    expect(finishedUnseen({ status: 'done', botId: 'bot_1' }, 'bot_2')).toBe(true);
    expect(finishedUnseen({ status: 'done', botId: 'bot_1' }, 'bot_1')).toBe(false);
    expect(finishedUnseen({ status: 'failed', botId: 'bot_1' }, null)).toBe(false);
    expect(finishedUnseen({ status: 'running', botId: 'bot_1' }, null)).toBe(false);
  });
});
