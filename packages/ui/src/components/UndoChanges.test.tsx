import { describe, expect, it } from 'vitest';
import type { Run, ToolCall } from '@harness/core';
import { couldHaveChangedFiles } from './UndoChanges.js';

const run = (status: Run['status']): Pick<Run, 'status'> => ({ status });
const call = (tool: string, over: Partial<ToolCall> = {}): ToolCall => ({
  id: 't',
  stepId: 's',
  runId: 'r',
  server: 'builtin',
  tool,
  argsJson: '{}',
  resultJson: '{}',
  isReadOnly: false,
  ok: true,
  injection: null,
  createdAt: '2026-11-10T00:00:00.000Z',
  ...over,
});

describe('when a finished reply is asked whether it can be undone', () => {
  it('after a command or a file change that went through, once the run is over', () => {
    for (const tool of ['shell', 'edit_file', 'write_file']) {
      expect(couldHaveChangedFiles(run('done'), [call(tool)])).toBe(true);
    }
    expect(couldHaveChangedFiles(run('failed'), [call('edit_file')])).toBe(true);
    expect(couldHaveChangedFiles(run('cancelled'), [call('shell')])).toBe(true);
  });

  it('never while it is still working, and never for calls that could not change a file', () => {
    expect(couldHaveChangedFiles(run('running'), [call('shell')])).toBe(false);
    expect(couldHaveChangedFiles(run('awaiting_approval'), [call('edit_file')])).toBe(false);
    expect(couldHaveChangedFiles(run('done'), [call('edit_file', { ok: false })])).toBe(false);
    expect(couldHaveChangedFiles(run('done'), [call('edit_file', { ok: null })])).toBe(false);
    expect(couldHaveChangedFiles(run('done'), [call('write_file', { simulated: true })])).toBe(false);
    expect(couldHaveChangedFiles(run('done'), [call('send_email')])).toBe(false);
    expect(couldHaveChangedFiles(run('done'), [call('read_local_file', { isReadOnly: true })])).toBe(false);
    expect(couldHaveChangedFiles(run('done'), undefined)).toBe(false);
  });
});
