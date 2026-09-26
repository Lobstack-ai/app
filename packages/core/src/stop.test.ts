import { describe, expect, it } from 'vitest';
import { classifyStop, isWaitingOnPerson } from './prompt.js';

/**
 * "Blocked" is a claim with a precondition, not a mood.
 *
 * The failure these exist for: a bot that cannot proceed writes a paragraph
 * saying so and ends its turn. The run is `done`, the rail shows idle, and the
 * badge counts nothing — a thread that looks finished and is not.
 */
describe('classifyStop', () => {
  it('lets a run block when it asked a person something', () => {
    const v = classifyStop({ askedHuman: 'Which staging database?' });
    expect(v.status).toBe('blocked');
    // The question travels with it, so the thread says what it is waiting for
    // rather than that it is waiting.
    expect(v.reason).toContain('Which staging database?');
  });

  it('lets a run block on a decision that has not been made', () => {
    expect(classifyStop({ pendingApprovalId: 'apr_1' }).status).toBe('blocked');
  });

  it('lets a run block on another bot', () => {
    expect(classifyStop({ waitingOnBotId: 'bot_2' }).status).toBe('blocked');
  });

  it('refuses to call a run blocked when nobody is named', () => {
    // The whole point. No routable path, so this is a failure and is recorded
    // loudly, rather than a `done` nobody looks at again.
    const v = classifyStop({}, 'the credentials were missing');
    expect(v.status).toBe('failed');
    expect(v.reason).toBe('the credentials were missing');
  });

  it('never returns an empty reason', () => {
    // `completionBody` prints this. A blank prints a sentence that trails off.
    for (const reason of [undefined, null, '', '   ']) {
      expect(classifyStop({}, reason).reason.trim().length).toBeGreaterThan(0);
    }
  });

  it('does not read the prose', () => {
    // A model quoting an error, and a model saying it is no longer blocked.
    // Both would fool a text scan; neither names a waiting path, so both fail.
    expect(classifyStop({}, 'Error: blocked by policy').status).toBe('failed');
    expect(classifyStop({}, 'unblocked and finished').status).toBe('failed');
  });

  it('treats an empty question as no question at all', () => {
    // `ask_human` refuses an empty question, but a caller could still pass ''.
    expect(classifyStop({ askedHuman: '' }).status).toBe('failed');
  });
});

describe('isWaitingOnPerson', () => {
  it('covers both states where nothing moves without a human', () => {
    expect(isWaitingOnPerson('awaiting_approval')).toBe(true);
    expect(isWaitingOnPerson('blocked')).toBe(true);
  });
  it('and nothing else', () => {
    for (const s of ['queued', 'running', 'done', 'failed', 'cancelled'] as const) {
      expect(isWaitingOnPerson(s), s).toBe(false);
    }
  });
});
