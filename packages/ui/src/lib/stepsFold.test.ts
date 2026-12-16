import { describe, expect, it } from 'vitest';
import type { Step, ToolCall } from '@harness/core';
import { askSentence, foldLine, liveSteps } from './stepsFold.js';

const at = (s: number): string => new Date(Date.UTC(2026, 11, 15, 12, 0, s)).toISOString();
const step = (id: string, kind: Step['kind'], summary: string, s: number): Step =>
  ({ id, runId: 'run_1', ordinal: s, kind, summary, model: null, costUsd: 0, createdAt: at(s) }) as unknown as Step;
const call = (stepId: string, server: string, tool: string, ok: boolean | null): ToolCall =>
  ({ id: `tc_${stepId}`, runId: 'run_1', stepId, server, tool, argsJson: '{}', resultJson: ok === null ? null : '{}', isReadOnly: true, ok, injection: null, createdAt: '' }) as ToolCall;

describe('the line a finished reply folds its steps into', () => {
  it('names the first two different things it did, and counts the steps', () => {
    const steps = [step('t', 'think', 'Thinking', 0), step('a', 'tool', 'filesystem/read_file', 1), step('b', 'tool', 'filesystem/read_file', 2), step('c', 'tool', 'web/search', 3), step('m', 'message', 'Reply', 4)];
    const calls = [call('a', 'filesystem', 'read_file', true), call('b', 'filesystem', 'read_file', true), call('c', 'web', 'search', true)];
    expect(foldLine(steps, calls)).toBe('Read a file and searched Web · 3 steps');
  });

  it('says one thing once, and nothing for a plain answer', () => {
    expect(foldLine([step('a', 'tool', 'filesystem/read_file', 1)], [call('a', 'filesystem', 'read_file', true)])).toBe('Read a file · 1 step');
    expect(foldLine([step('t', 'think', 'Thinking', 0), step('m', 'message', 'Reply', 1)], [])).toBeNull();
  });
});

describe('the steps while it works', () => {
  it('ticks what is done and marks the newest unanswered call as the one it is on', () => {
    const steps = [step('a', 'tool', 'filesystem/read_file', 1), step('b', 'tool', 'web/search', 2)];
    expect(liveSteps(steps, [call('a', 'filesystem', 'read_file', true), call('b', 'web', 'search', null)])).toEqual([
      { id: 'a', title: 'Read a file', state: 'done' },
      { id: 'b', title: 'Searched Web…', state: 'now' },
    ]);
  });

  it('says Working… while it thinks between calls, and before the first', () => {
    expect(liveSteps([], [])).toEqual([{ id: 'working', title: 'Working…', state: 'now' }]);
    const list = liveSteps([step('a', 'tool', 'filesystem/read_file', 1)], [call('a', 'filesystem', 'read_file', true)]);
    expect(list.map((s) => s.state)).toEqual(['done', 'now']);
  });

  it('says a call that did not work, and only the newest can be "now"', () => {
    const steps = [step('a', 'tool', 'filesystem/read_file', 1), step('b', 'tool', 'web/search', 2), step('c', 'tool', 'web/search', 3)];
    const list = liveSteps(steps, [call('a', 'filesystem', 'read_file', null), call('b', 'web', 'search', false), call('c', 'web', 'search', null)]);
    expect(list.map((s) => s.state)).toEqual(['done', 'failed', 'now']);
  });
});

describe('a request, as a sentence', () => {
  it('reads as the agent wanting to do it, keeping names as written', () => {
    expect(askSentence('Ledger', 'Post “Monthly budget” to the Finance team')).toBe('Ledger wants to post “Monthly budget” to the Finance team.');
    expect(askSentence('Repo Watcher', 'GitHub: merge pull request #12.')).toBe('Repo Watcher wants to GitHub: merge pull request #12.');
  });
});
