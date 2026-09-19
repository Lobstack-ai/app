import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_MESSAGE_CHARS,
  composeConversationContext,
  type ContextMessage,
} from './prompt.js';

/**
 * The transcript a bot in a channel is shown.
 *
 * The one thing it must get right is that a bot can tell its own words from
 * everyone else's: a model that reads its own previous reply as somebody
 * else's contribution answers it, then answers that, and the thread fills with
 * one participant agreeing with itself.
 */

const msg = (over: Partial<ContextMessage>): ContextMessage => ({
  authorKind: 'bot',
  authorName: 'Ana',
  isSelf: false,
  bodyMd: 'something',
  ...over,
});

describe('composeConversationContext', () => {
  it('says nothing when there is nothing to say', () => {
    expect(composeConversationContext([])).toBe('');
    // An empty body is the run's own placeholder message, mid-stream.
    expect(composeConversationContext([msg({ bodyMd: '   ' })])).toBe('');
  });

  it('marks the reader as "(you)" and nobody else', () => {
    const out = composeConversationContext([
      msg({ authorKind: 'human', authorName: null, bodyMd: 'are the totals right?' }),
      msg({ authorName: 'Ana', isSelf: true, bodyMd: 'four cents out' }),
      msg({ authorName: 'Ben', isSelf: false, bodyMd: 'I will fix the ledger' }),
      msg({ authorKind: 'system', authorName: null, bodyMd: 'Ana needs an answer' }),
    ]);

    expect(out).toContain('Ana (you): four cents out');
    expect(out).toContain('Ben (bot): I will fix the ledger');
    expect(out).toContain('Person: are the totals right?');
    expect(out).toContain('Workspace: Ana needs an answer');

    // "You:" is the single most likely line for a bot to mistake for its own,
    // so the human is never labelled that way.
    expect(out).not.toMatch(/^You:/m);
    // One labelled line, not counting the preamble that explains the label.
    expect(out.match(/^\S+ \(you\):/gm)).toHaveLength(1);
  });

  it('keeps the newest messages when there are too many', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      msg({ authorName: 'Ana', bodyMd: `line ${i}` }),
    );
    const out = composeConversationContext(many, { limit: 5 });

    expect(out).toContain('line 39');
    expect(out).toContain('line 35');
    expect(out).not.toContain('line 34');
    expect(out).toMatch(/35 earlier messages are not shown/);
  });

  it('spends the character budget on the newest messages, not the oldest', () => {
    const wall = Array.from({ length: 10 }, (_, i) =>
      msg({ authorName: 'Ana', bodyMd: `${i} ${'x'.repeat(400)}` }),
    );
    const out = composeConversationContext(wall, { maxChars: 1_000 });

    expect(out.length).toBeLessThan(2_000);
    expect(out).toContain('9 xxx');
    expect(out).not.toContain('0 xxx');
  });

  it('truncates one enormous message rather than letting it evict the room', () => {
    const out = composeConversationContext([
      msg({ authorName: 'Ana', bodyMd: 'y'.repeat(MAX_CONTEXT_MESSAGE_CHARS * 3) }),
      msg({ authorName: 'Ben', bodyMd: 'and here is my point' }),
    ]);

    expect(out).toContain('[truncated]');
    // The other voice survived, which is the entire reason for the cap.
    expect(out).toContain('and here is my point');
    expect(out.length).toBeLessThan(MAX_CONTEXT_CHARS);
  });
});
