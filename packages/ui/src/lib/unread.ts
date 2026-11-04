import { useSyncExternalStore } from 'react';
import type { Run } from '@harness/core';

/**
 * Which agents have something you have not read (UX 18).
 *
 * An agent is unread when one of its replies finished while its conversation
 * was not on screen, or when the person chose "Mark unread" in the row menu.
 * Opening the agent clears it. The rail shows it as a bold name.
 *
 * Per device and per workspace, in localStorage, like the rail and the theme:
 * it is a fact about what this person has looked at here, not about the
 * workspace. Every read and write is in a try/catch (a private window throws);
 * without storage the set lives in memory for the life of the window.
 */

const KEY = 'harness.unread';

type All = Record<string, string[]>;

let memory: All | null = null;
const listeners = new Set<() => void>();

function readAll(): All {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    memory = v && typeof v === 'object' && !Array.isArray(v) ? (v as All) : {};
  } catch {
    memory = {};
  }
  return memory;
}

function writeAll(next: All): void {
  memory = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* kept in memory */
  }
  for (const l of listeners) l();
}

function list(workspaceId: string): string[] {
  const v = readAll()[workspaceId];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export const unread = {
  has(workspaceId: string, botId: string): boolean {
    return list(workspaceId).includes(botId);
  },
  mark(workspaceId: string, botId: string): void {
    if (unread.has(workspaceId, botId)) return;
    writeAll({ ...readAll(), [workspaceId]: [...list(workspaceId), botId] });
  },
  clear(workspaceId: string, botId: string): void {
    if (!unread.has(workspaceId, botId)) return;
    writeAll({ ...readAll(), [workspaceId]: list(workspaceId).filter((id) => id !== botId) });
  },
  /** A first look for a workspace this device has no record of (the fixtures' demo). */
  seedIfUnknown(workspaceId: string, botIds: readonly string[]): void {
    if (workspaceId in readAll()) return;
    writeAll({ ...readAll(), [workspaceId]: [...botIds] });
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** For tests: forget everything, storage included. */
  reset(): void {
    memory = null;
    try {
      globalThis.localStorage?.removeItem(KEY);
    } catch {
      /* nothing */
    }
    for (const l of listeners) l();
  },
};

/** The snapshot `useSyncExternalStore` compares: the stored list, as one string. */
function snapshot(workspaceId: string): string {
  return list(workspaceId).join('\n');
}

/** The unread agents of a workspace, as a set, re-rendering when it changes. */
export function useUnread(workspaceId: string): ReadonlySet<string> {
  const s = useSyncExternalStore(unread.subscribe, () => snapshot(workspaceId), () => snapshot(workspaceId));
  return new Set(s ? s.split('\n') : []);
}

/**
 * Whether a run that just changed means its agent now has something unread:
 * it finished with a reply, and its agent's conversation is not the one on
 * screen. A run that failed or was stopped is not news to read.
 */
export function finishedUnseen(run: Pick<Run, 'status' | 'botId'>, onScreenBotId: string | null): boolean {
  return run.status === 'done' && run.botId !== onScreenBotId;
}
