import type { Id } from '@harness/core';

/** Where somebody was in a conversation when they left it: the message at the top of the window. Theirs alone, so it stays in this window's own storage. */

const KEY = 'lob-left-off';
const KEEP = 200;

function read(): Array<[Id, Id]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Array<[Id, Id]>).filter((x) => Array.isArray(x) && x.length === 2) : [];
  } catch {
    return [];
  }
}

export const leftOffAt = (threadId: Id): Id | null => read().find(([t]) => t === threadId)?.[1] ?? null;

/** `null`: they were at the end, so there is nowhere to go back to. */
export function leave(threadId: Id, messageId: Id | null): void {
  try {
    const rest = read().filter(([t]) => t !== threadId);
    localStorage.setItem(KEY, JSON.stringify([...(messageId ? [[threadId, messageId]] : []), ...rest].slice(0, KEEP)));
  } catch {
    /* No storage: they start at the end, as before. */
  }
}
