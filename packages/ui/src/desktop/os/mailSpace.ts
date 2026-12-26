import { useSyncExternalStore } from 'react';
import type { MailRow } from '@harness/core';

/**
 * Which workspace an email belongs to: the one the person put it in, else one
 * it names. The first workspace, the everyday one, shows everything.
 *
 * The desktop's workspaces come from their own store; until there is more
 * than one, nothing here shows.
 */
export interface MailSpace {
  id: string;
  name: string;
}
export const EVERYDAY: MailSpace = { id: 'main', name: 'Everyday' };

const KEY = 'os.mail.spaces';
const MAX = 1_000;
let put: Record<string, string> = ((): Record<string, string> => {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
})();
const heard = new Set<() => void>();
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
/** Null takes back what the person said, so the email's own words decide again. */
export function putMail(thread: string, space: string | null): void {
  const { [thread]: _was, ...rest } = put;
  put = space === null ? rest : Object.fromEntries([...Object.entries(rest), [thread, space]].slice(-MAX));
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(put));
  } catch {
    // Kept for this visit.
  }
  heard.forEach((h) => h());
}
export const usePutMail = (): Record<string, string> => useSyncExternalStore(hear, () => put, () => put);

const COMMON = new Set(['work', 'project', 'workspace', 'month', 'week', 'with', 'from', 'pilot']);
export function inSpace(row: MailRow, space: MailSpace, puts: Record<string, string>): boolean {
  if (space.id === EVERYDAY.id) return true;
  const own = puts[row.thread];
  if (own) return own === space.id;
  const said = `${row.from.name} ${row.subject} ${row.preview}`.toLowerCase();
  return space.name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && !COMMON.has(w) && said.includes(w));
}
