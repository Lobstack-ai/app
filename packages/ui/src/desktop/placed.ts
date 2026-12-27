import { useSyncExternalStore } from 'react';
import { DOCK_APPS, PINNED } from './apps.js';
import { APP_IDS, type AppId } from './windows.js';

/**
 * What the person keeps in the dock, in Start and on the desktop, and in what
 * order: LobstackOS's own apps, apps from the Store and agents. Kept on this
 * computer, for each company, because its agents and apps are its own.
 */
export type ItemKey = AppId | `ag:${string}` | `st:${string}`;
export interface Placed {
  pins: ItemKey[];
  dock: ItemKey[];
  desk: ItemKey[];
  /** Taken off Start's Recent. */
  hid: string[];
}
export type Shelf = 'pins' | 'dock' | 'desk';
export const FIRST_PLACED: Placed = { pins: [...PINNED], dock: [...DOCK_APPS], desk: ['code', 'store'], hid: [] };

/** Windows that are only there while something is open in them, so there is nothing to keep. */
const PASSING: readonly string[] = ['ext', 'review', 'viewer', 'viewer2', 'viewer3', 'viewer4'] satisfies AppId[];
export const mayKeep = (key: ItemKey): boolean => !PASSING.includes(key);
export const isKey = (k: unknown): k is ItemKey => typeof k === 'string' && !PASSING.includes(k) && (/^(ag|st):.+/.test(k) || (APP_IDS as readonly string[]).includes(k));

/** On, off, or to another place in the row. An agent never goes in the dock's apps: it has its own end of it. */
export function setIn(list: readonly ItemKey[], key: ItemKey, on: boolean, at?: number): ItemKey[] {
  const rest = list.filter((k) => k !== key);
  if (on) rest.splice(at ?? rest.length, 0, key);
  return rest;
}
export const mayDock = (key: ItemKey): boolean => !key.startsWith('ag:');

/** What was kept, without anything it can't be. */
export function readPlaced(raw: unknown): Placed {
  const had = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Placed, unknown>>;
  const list = (v: unknown, first: ItemKey[]): ItemKey[] => (Array.isArray(v) ? [...new Set(v.filter(isKey))] : [...first]);
  return {
    pins: list(had.pins, FIRST_PLACED.pins),
    dock: list(had.dock, FIRST_PLACED.dock).filter(mayDock),
    desk: list(had.desk, FIRST_PLACED.desk),
    hid: Array.isArray(had.hid) ? had.hid.filter((x): x is string => typeof x === 'string').slice(-200) : [],
  };
}

const KEY = 'harness.desktop.placed';
let all: Record<string, Placed> = {};
let read = false;
const heard = new Set<() => void>();
function load(): void {
  if (read) return;
  read = true;
  try {
    const got = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Record<string, unknown>;
    all = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, readPlaced(v)]));
  } catch {
    all = {};
  }
}
export const placed = {
  get(company: string): Placed {
    load();
    return all[company] ?? FIRST_PLACED;
  },
  set(company: string, change: Partial<Placed>): void {
    all = { ...all, [company]: { ...placed.get(company), ...change } };
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(all));
    } catch {
      /* kept until the window closes */
    }
    heard.forEach((h) => h());
  },
};
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
export const usePlaced = (company: string): Placed => useSyncExternalStore(hear, () => placed.get(company), () => FIRST_PLACED);
