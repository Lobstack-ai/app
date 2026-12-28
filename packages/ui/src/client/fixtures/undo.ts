import type { MethodResults, RunUndoPlan } from '@harness/core';

/** Sample mode: one finished job that made and changed files, which can go back and forth like the real one. */
const FILES: RunUndoPlan['files'] = [
  { path: 'docs/fastify-5.md', change: 'added' },
  { path: 'services/api-gateway/README.md', change: 'changed' },
  { path: 'services/api-gateway/notes.txt', change: 'changed' },
];
let back: number | null = null;
const can = (runId: string): boolean => runId === 'run_1';

export const undoFixture = {
  plan: (runId: string): RunUndoPlan =>
    !can(runId)
      ? { state: 'none', files: [], changedSince: [], committed: false }
      : back !== null
        ? { state: 'undone', files: [], changedSince: [], committed: false, back }
        : { state: 'available', files: FILES, changedSince: ['services/api-gateway/notes.txt'], committed: false },
  undo(runId: string, paths?: string[]): MethodResults['run.undo'] {
    if (!can(runId) || back !== null) throw new Error('There is nothing to undo for this run.');
    const going = FILES.filter((f) => (paths ? paths.includes(f.path) : f.path !== 'services/api-gateway/notes.txt'));
    back = going.length;
    return { restored: going.map((f) => f.path), skipped: [] };
  },
  redo(runId: string): MethodResults['run.redo'] {
    if (!can(runId) || back === null) throw new Error('There is nothing to take back here.');
    const files = back;
    back = null;
    return { files };
  },
};
