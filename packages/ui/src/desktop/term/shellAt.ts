import { useSyncExternalStore } from 'react';
import { goApp } from '../goApp.js';

/** Opens Terminal on Lobstack Shell and runs something in it, from a menu anywhere. */
let said: { line: string; seq: number } = { line: '', seq: 0 };
const heard = new Set<() => void>();
export function sayInShell(line: string): void {
  said = { line, seq: said.seq + 1 };
  goApp('terminal');
  heard.forEach((h) => h());
}
export const useSaid = (): typeof said =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => said,
    () => said,
  );
