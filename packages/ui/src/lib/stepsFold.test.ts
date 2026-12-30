import { describe, expect, it } from 'vitest';
import type { Step, ToolCall } from '@harness/core';
import { askSentence, foldLine, liveSteps } from './stepsFold.js';

const at = (s: number): string => new Date(Date.UTC(2026, 11, 15, 12, 0, s)).toISOString();
const step = (id: string, kind: Step['kind'], summary: string, s: number): Step =>
  ({ id, runId: 'run_1', ordinal: s, kind, summary, model: null, costUsd: 0, createdAt: at(s) }) as unknown as Step;
const call = (stepId: string, server: string, tool: string, ok: boolean | null): ToolCall =>
  ({ id: `tc_${stepId}`, runId: 'run_1', stepId, server, tool, argsJson: '{}', resultJson: ok === null ? null : '{}', isReadOnly: true, ok, injection: null, createdAt: '' }) as ToolCall;

/* Runs as the fixtures have them: [server, tool, read-only]. */
type Call = [string, string, boolean];
function run(calls: Call[], ok: Array<boolean | null> = []): { steps: Step[]; calls: ToolCall[] } {
  const steps = [step('t', 'think', 'Thinking', 0), ...calls.map(([srv, tool], i) => step(`s${i}`, 'tool', `${srv}/${tool}`, i + 1)), step('m', 'message', 'Reply', 99)];
  const tcs = calls.map(([srv, tool, ro], i) => ({ ...call(`s${i}`, srv, tool, ok[i] === undefined ? true : ok[i]!), isReadOnly: ro }) as ToolCall);
  return { steps, calls: tcs };
}
const art = (name: string, mediaType: string) => ({ kind: 'file' as const, name, mediaType });

describe('the line a finished reply folds its steps into', () => {
  it('a look-up in apps is not a web search', () => {
    const r = run([['notion', 'search', true], ['notion', 'fetch', true], ['zapier', 'gmail_find_email', true]]);
    expect(foldLine(r.steps, r.calls)).not.toContain('the web');
    const t = run([['tavily', 'tavily_search', true]]);
    expect(foldLine(t.steps, t.calls)).toBe('Searched the web · 1 step');
  });

  it('a spreadsheet: the outcome, then "checked it"; a third thing past the word cap is dropped', () => {
    const r = run([['lobstack', 'create_table', false], ['lobstack', 'query_table', true], ['lobstack', 'post_to_channel', false]]);
    // Was "Created a table and looked in a table · 3 steps".
    // "posted in a channel" would make nine words: it is dropped, not cut.
    expect(foldLine(r.steps, r.calls)).toBe('Made a spreadsheet and checked it · 3 steps');
    expect(foldLine(r.steps, r.calls, [art('monthly-budget.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')])).toBe(
      'Made a spreadsheet and checked it · 3 steps',
    );
  });

  it('a spreadsheet filled in: one outcome, not "made" and "updated" the same thing', () => {
    const r = run([['lobstack', 'create_table', false], ['lobstack', 'add_row', false], ['lobstack', 'add_row', false], ['lobstack', 'query_table', true]]);
    // Was "Created a table and added a row · 4 steps".
    expect(foldLine(r.steps, r.calls)).toBe('Made a spreadsheet and checked it · 4 steps');
  });

  it('a document: the reads it was written from are not said', () => {
    const r = run([['builtin', 'web_search', true], ['builtin', 'fetch', true], ['lobstack', 'write_document', false]]);
    // Was "Searched the web and read a web page · 3 steps".
    expect(foldLine(r.steps, r.calls, [art('brief.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])).toBe('Wrote a document · 3 steps');
  });

  it('an email draft', () => {
    const r = run([['zapier', 'gmail_find_email', true], ['gmail', 'read_email', true], ['gmail', 'create_draft', false]]);
    // Was "Found an email in Gmail and read an email in Gmail · 3 steps".
    expect(foldLine(r.steps, r.calls)).toBe('Drafted an email · 3 steps');
  });

  it('a code change, checked after', () => {
    const r = run([['github', 'search_code', true], ['github', 'get_file_contents', true], ['builtin', 'apply_patch', false], ['builtin', 'grep', true]]);
    // Was "Searched code in GitHub and looked up file contents in GitHub · 4 steps".
    expect(foldLine(r.steps, r.calls)).toBe('Changed the code and checked it · 4 steps');
  });

  it('research: what it looked up, in plain words', () => {
    const r = run([['builtin', 'web_search', true], ['builtin', 'fetch', true], ['builtin', 'fetch', true], ['builtin', 'fetch', true]]);
    // Was "Searched the web and read a web page · 4 steps".
    expect(foldLine(r.steps, r.calls)).toBe('Searched the web and read 3 pages · 4 steps');
  });

  it('a look through the books: never "looked in"', () => {
    const r = run([['stripe', 'list_payouts', true], ['lobstack', 'query_table', true]]);
    // Was "Listed payouts in Stripe and looked in a table · 2 steps".
    expect(foldLine(r.steps, r.calls)).toBe('Listed payouts in Stripe and checked a table · 2 steps');
  });

  it('an image, said as what was made, not which app made it', () => {
    const r = run([['higgsfield', 'generate_image', false]]);
    expect(foldLine(r.steps, r.calls)).toBe('Made an image · 1 step');
  });

  it('keeps to the word cap, dropping later things rather than cutting one', () => {
    const r = run([['lobstack', 'create_table', false], ['lobstack', 'query_table', true], ['slack', 'post_message', false], ['gmail', 'create_draft', false]]);
    const line = foldLine(r.steps, r.calls)!;
    expect(line.split(' · ')[0]!.split(' ').length).toBeLessThanOrEqual(8);
    expect(line).toBe('Made a spreadsheet and checked it · 4 steps');
    const short = run([['higgsfield', 'generate_image', false], ['slack', 'post_message', false]]);
    expect(foldLine(short.steps, short.calls)).toBe('Made an image and posted a message · 2 steps');
  });

  it('leaves out bookkeeping and calls that did not work, but counts every step', () => {
    const r = run([['harness', 'update_brief', false], ['filesystem', 'read_file', true], ['builtin', 'write_file', false]], [true, true, false]);
    expect(foldLine(r.steps, r.calls)).toBe('Read a file · 3 steps');
  });

  it('says nothing for a plain answer', () => {
    expect(foldLine([step('t', 'think', 'Thinking', 0), step('m', 'message', 'Reply', 1)], [])).toBeNull();
  });
});

describe('the steps while it works', () => {
  it('ticks what is done and marks the newest unanswered call as the one it is on', () => {
    const steps = [step('a', 'tool', 'filesystem/read_file', 1), step('b', 'tool', 'web/search', 2)];
    expect(liveSteps(steps, [call('a', 'filesystem', 'read_file', true), call('b', 'web', 'search', null)])).toEqual([
      { id: 'a', title: 'Read a file', state: 'done' },
      { id: 'b', title: 'Searched the web…', state: 'now' },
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
