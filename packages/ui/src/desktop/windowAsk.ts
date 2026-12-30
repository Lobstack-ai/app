import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { FileEntry } from '@harness/core';
import { goApp } from './goApp.js';
import type { AppId } from './windows.js';

/**
 * What the bar, Start and a right-click ask of a window ("New Email", "Go to
 * Today"). The window answers with `useAsked`; one that is still opening gets
 * it when it is up.
 */
type Answers = Record<string, (detail?: unknown) => void>;
/* A window can answer from more than one of its parts. */
const windows = new Map<AppId, Set<Answers>>();
let waiting: { app: AppId; what: string; detail?: unknown; at: number } | null = null;
const SOON_MS = 8_000;

export function askWindow(app: AppId, what: string, detail?: unknown): void {
  goApp(app);
  const now = [...(windows.get(app) ?? [])].map((a) => a[what]).find(Boolean);
  if (now) return void setTimeout(() => now(detail));
  waiting = { app, what, detail, at: Date.now() };
}

export function useAsked(app: AppId, answers: Answers): void {
  const now = useRef(answers);
  now.current = answers;
  const names = Object.keys(answers).join();
  useEffect(() => {
    const mine: Answers = Object.fromEntries(names.split(',').map((k) => [k, (detail?: unknown) => now.current[k]?.(detail)]));
    const all = windows.get(app) ?? new Set<Answers>();
    windows.set(app, all.add(mine));
    if (waiting?.app === app && mine[waiting.what]) {
      const { what, at, detail } = waiting;
      waiting = null;
      if (Date.now() - at < SOON_MS) setTimeout(() => mine[what]?.(detail));
    }
    return () => void all.delete(mine);
  }, [app, names]);
}

/** What the menus must know about a window: which file is picked in Files, whether Lobstack Code has changes. */
export interface Facts {
  picked?: FileEntry | null;
  /** The folder Files shows. */
  folder?: string | null;
  changed?: boolean;
}
let facts: Partial<Record<AppId, Facts>> = {};
const heard = new Set<() => void>();
export function useTellBar(app: AppId, now: Facts): void {
  const { picked = null, folder = null, changed = false } = now;
  useEffect(() => {
    facts = { ...facts, [app]: { picked, folder, changed } };
    heard.forEach((h) => h());
  }, [app, picked, folder, changed]);
}
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
export const factsNow = (app: AppId): Facts | undefined => facts[app];
export const useFacts = (): typeof facts => useSyncExternalStore(hear, () => facts, () => facts);
