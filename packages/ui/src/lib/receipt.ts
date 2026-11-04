import type { Run, Step, ToolCall } from '@harness/core';
import { formatDuration } from './format.js';

/**
 * The receipt under a finished reply in Simple mode (UX 21): one muted line,
 * "Read 2 files · changed nothing · 14s", counted from the run's own steps --
 * what it read, what it changed, how long it took. It is also the reply's
 * Details: clicking it opens the steps in plain words.
 *
 * Counted, never guessed: a read is a tool call the runtime marked read-only,
 * a change is one it did not that went through. A call that failed or was
 * turned down changed nothing, so it is not a change.
 */

/** A file read, by its tool's own name: read_file, read_local_file, view_file, get_file_contents. */
const FILE_READ = /(?:^|[_.-])(?:read|view|open|get)_(?:local_)?(?:text_)?(?:file|document)(?:_contents)?s?$/i;

const n = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

export interface ReceiptCounts {
  filesRead: number;
  /** Other reads: a search, a page, a lookup in an app. */
  lookedUp: number;
  changed: number;
  ms: number;
}

export function receiptCounts(run: Pick<Run, 'startedAt' | 'endedAt'>, toolCalls: readonly ToolCall[]): ReceiptCounts {
  let filesRead = 0;
  let lookedUp = 0;
  let changed = 0;
  for (const c of toolCalls) {
    if (c.isReadOnly) {
      if (FILE_READ.test(c.tool)) filesRead += 1;
      else lookedUp += 1;
    } else if (c.ok) {
      changed += 1;
    }
  }
  const ms = run.endedAt ? Math.max(0, Date.parse(run.endedAt) - Date.parse(run.startedAt)) : 0;
  return { filesRead, lookedUp, changed, ms };
}

/** The line itself. Its first word is capitalised; the rest reads as one sentence. */
export function receiptLine(run: Pick<Run, 'startedAt' | 'endedAt'>, toolCalls: readonly ToolCall[]): string {
  const c = receiptCounts(run, toolCalls);
  const parts: string[] = [];
  if (c.filesRead > 0) parts.push(`read ${n(c.filesRead, 'file')}`);
  if (c.lookedUp > 0) parts.push(`looked up ${n(c.lookedUp, 'thing')}`);
  parts.push(c.changed > 0 ? `changed ${n(c.changed, 'thing')}` : 'changed nothing');
  if (c.ms > 0) parts.push(formatDuration(c.ms));
  const line = parts.join(' · ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** The steps worth opening onto: the tool calls and the answer, not bookkeeping. */
export function receiptSteps(steps: readonly Step[]): Step[] {
  return steps.filter((s) => s.kind !== 'think');
}
