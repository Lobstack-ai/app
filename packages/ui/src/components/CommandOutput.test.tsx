import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ToolCall } from '@harness/core';
import { CommandOutput, shellResultOf } from './CommandOutput.js';

/**
 * A failing test run is the most important thing a bot ever shows a person.
 *
 * Before this component it arrived as pretty-printed JSON: the stack trace on
 * one 4,000-character line with `\n` spelled out between the frames, quoted and
 * indented inside an object. These pin the two halves of the fix — what gets
 * recognised as a command result, and that its output survives rendering with
 * its newlines intact.
 */

const call = (over: Partial<ToolCall> = {}): ToolCall => ({
  id: 'tc_1',
  stepId: 'stp_1',
  runId: 'run_1',
  server: 'harness',
  tool: 'shell',
  argsJson: '{"command":"npm test"}',
  resultJson: JSON.stringify({
    ok: false,
    exitCode: 1,
    timedOut: false,
    command: 'npm test',
    branch: 'lob/th_a',
    stdout: 'PASS src/a.test.ts\nFAIL src/b.test.ts',
    stderr: 'Expected 2\nReceived 3',
  }),
  isReadOnly: false,
  ok: false,
  injection: null,
  createdAt: '2026-09-21T00:00:00.000Z',
  ...over,
});

describe('shellResultOf', () => {
  it('recognises a command result', () => {
    expect(shellResultOf(call())?.command).toBe('npm test');
  });

  it('ignores a tool that is not shell', () => {
    expect(shellResultOf(call({ tool: 'create_issue' }))).toBeNull();
  });

  /*
   * The shape is checked, not just the name. Somebody's MCP server may well
   * expose a tool called `shell`, and rendering its result as a terminal would
   * be a confident lie about what ran.
   */
  it('ignores a differently-shaped result from a tool that shares the name', () => {
    expect(shellResultOf(call({ resultJson: '{"ok":true,"issues":[]}' }))).toBeNull();
  });

  it('survives a result that is not JSON at all', () => {
    expect(shellResultOf(call({ resultJson: 'not json' }))).toBeNull();
  });

  it('is null while the call is still running', () => {
    expect(shellResultOf(call({ resultJson: null }))).toBeNull();
  });
});

describe('CommandOutput', () => {
  const result = shellResultOf(call())!;
  const html = (over: Partial<typeof result> = {}): string =>
    renderToStaticMarkup(<CommandOutput result={{ ...result, ...over }} />);

  it('shows the command and the exit code', () => {
    const out = html();
    expect(out).toContain('npm test');
    expect(out).toContain('exit 1');
  });

  /*
   * The whole point. Rendered as JSON this was one line reading
   * `"stdout": "PASS src/a.test.ts\nFAIL src/b.test.ts"` — the backslash-n
   * visible as two characters, inside quotes, inside an object.
   */
  it('keeps the output’s line breaks instead of escaping them', () => {
    const out = html();
    expect(out).toContain('PASS src/a.test.ts\nFAIL src/b.test.ts');
    expect(out).not.toContain('\\n');
  });

  /* A warning on a green build reads very differently from a stack trace. */
  it('marks stderr as its own stream rather than merging it', () => {
    const out = html();
    expect(out).toContain('cmdout__stream--err');
    expect(out).toContain('Expected 2');
  });

  it('says exit 0 on success', () => {
    expect(html({ ok: true, exitCode: 0, stderr: '' })).toContain('exit 0');
  });

  it('says so when a command was killed for running too long', () => {
    expect(html({ timedOut: true })).toContain('timed out');
  });

  it('says something rather than nothing when a command printed nothing', () => {
    expect(html({ stdout: '', stderr: '' })).toContain('No output.');
  });

  /* The daemon already kept both ends; the person needs to know why there is a gap. */
  it('explains a truncated log instead of silently showing half of one', () => {
    expect(html({ truncated: true })).toContain('Both ends are here');
  });

  it('names the branch, so a person knows which checkout this was', () => {
    expect(html()).toContain('lob/th_a');
  });
});
