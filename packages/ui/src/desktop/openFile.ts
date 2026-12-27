import { useSyncExternalStore } from 'react';
import type { Artifact, Attachment, FileEntry } from '@harness/core';
import type { ViewerTarget } from '../components/ArtifactViewer.js';
import { nameWindow } from './apps.js';
import { filesAt } from './filesAt.js';
import { goApp } from './goApp.js';
import { kindOfFile } from './os/files/look.js';
import type { AppId } from './windows.js';

/**
 * One way to open a file, from anywhere: Files, the desktop, search, mail and
 * chats all call `openFile`. The Viewer (os/ViewerApp.tsx) shows it.
 *
 *   openFile('C:\\Users\\dan\\Desktop\\notes.txt')        a file on this computer
 *   openFile(attachment) / openFile(artifact)            one kept with a conversation
 *   openFile(entry, { list: entries })                   and what Next and Previous go through
 *   openFile(entry, { newWindow: true })                 beside the one already open
 *
 * A folder goes to Files.
 */

/** A file on this computer. */
export interface DiskFile {
  path: string;
  name: string;
  size: number | null;
  modifiedAt: string | null;
  /** In the Trash: its id there. */
  trash?: string;
}
/** A file the app keeps: something an agent made, or what came with a message. */
export type KeptFile = ViewerTarget;
/** A small table agents keep (Files, Made by Agents). */
export interface KeptTable {
  tableId: string;
  name: string;
}
export type Shown = DiskFile | KeptFile | KeptTable;
export type Openable = string | FileEntry | DiskFile | KeptFile | KeptTable | Attachment | Artifact;

export const isDisk = (f: Shown): f is DiskFile => 'path' in f;
export const isTable = (f: Shown): f is KeptTable => 'tableId' in f;

const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Anything that can be opened, as the Viewer keeps it. */
export function shownOf(what: Openable): Shown {
  if (typeof what === 'string') return { path: what, name: nameOf(what), size: null, modifiedAt: null };
  if ('path' in what) return { path: what.path, name: what.name || nameOf(what.path), size: what.size, modifiedAt: what.modifiedAt };
  if ('tableId' in what) return what;
  if ('runId' in what) {
    /* Something an agent made: the Viewer reads its versions and its conversation by this id. */
    return { sha256: what.sha256, name: what.name, mediaType: what.mediaType, bytes: what.bytes, artifactId: what.id, kind: what.kind, createdAt: what.createdAt, seriesId: what.seriesId ?? what.id, ...(what.title ? { title: what.title } : {}), ...(what.version ? { version: what.version } : {}), ...(what.author ? { author: what.author } : {}) };
  }
  if ('messageId' in what) return { sha256: what.sha256, name: what.name, mediaType: what.mediaType, bytes: what.bytes };
  return what;
}

export const sameFile = (a: Shown, b: Shown): boolean =>
  isDisk(a) ? isDisk(b) && a.path === b.path : isTable(a) ? isTable(b) && a.tableId === b.tableId : 'sha256' in b && a.sha256 === b.sha256 && a.name === b.name;

/** The Viewer's windows. Each shows its own file. */
export const VIEWERS = ['viewer', 'viewer2', 'viewer3', 'viewer4'] as const satisfies readonly AppId[];
export type ViewerId = (typeof VIEWERS)[number];
export const isViewer = (app: AppId | null): app is ViewerId => app !== null && (VIEWERS as readonly string[]).includes(app);

export interface Opening {
  file: Shown;
  /** What it was opened among, for Next and Previous. Always holds `file`. */
  list: readonly Shown[];
  seq: number;
}
const KEPT = 'os.viewer';
/** What each window showed last, so one that was left open has its file again. */
function read(): Partial<Record<ViewerId, Opening>> {
  try {
    const got = JSON.parse(globalThis.localStorage?.getItem(KEPT) ?? '{}') as Partial<Record<ViewerId, Shown>>;
    return Object.fromEntries(VIEWERS.flatMap((v) => (got[v] && typeof got[v]?.name === 'string' ? [[v, { file: got[v]!, list: [got[v]!], seq: 0 }]] : [])));
  } catch {
    return {};
  }
}
let shown = read();
for (const v of VIEWERS) if (shown[v]) nameWindow(v, shown[v].file.name);
/** Open windows, the one last in front at the end. */
let up: ViewerId[] = [];
const subs = new Set<() => void>();
const tellAll = (): void => subs.forEach((f) => f());

export function showIn(win: ViewerId, file: Shown, list?: readonly Shown[]): void {
  shown = { ...shown, [win]: { file, list: list ?? shown[win]?.list ?? [file], seq: (shown[win]?.seq ?? 0) + 1 } };
  try {
    globalThis.localStorage?.setItem(KEPT, JSON.stringify(Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, v.file]))));
  } catch {
    // Kept for this visit.
  }
  nameWindow(win, file.name);
  tellAll();
}

/** A program was asked for: nothing starts until the person says so (os/files/Program.tsx). */
let asks: ((file: DiskFile) => void) | null = null;
export const onProgram = (f: ((file: DiskFile) => void) | null): void => void (asks = f);

export function openFile(what: Openable, o: { list?: readonly Openable[]; newWindow?: boolean } = {}): void {
  if (typeof what === 'object' && 'kind' in what && what.kind === 'folder' && 'path' in what) return filesAt.folder(what.path);
  const file = shownOf(what);
  if (isDisk(file) && kindOfFile(file.name) === 'program') return asks?.(file);
  const all = (o.list ?? []).filter((x) => !(typeof x === 'object' && 'kind' in x && x.kind === 'folder')).map(shownOf).filter((x) => isTable(x) || kindOfFile(x.name) !== 'program');
  const win = (o.newWindow ? VIEWERS.find((v) => !up.includes(v)) : up.at(-1)) ?? (o.newWindow ? VIEWERS.at(-1)! : 'viewer');
  showIn(win, file, all.some((x) => sameFile(x, file)) ? all : [file]);
  goApp(win);
}

const hear = (f: () => void): (() => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
/** What one Viewer window shows. */
export const useShown = (win: ViewerId): Opening | null => useSyncExternalStore(hear, () => shown[win] ?? null, () => shown[win] ?? null);
/** Reads again when any Viewer shows another file: its name is the window's (apps.ts `nameWindow`). */
export const useWindowNames = (): void => void useSyncExternalStore(hear, () => shown, () => shown);
/** A Viewer window came up, came forward, or went away. */
export function viewerIs(win: ViewerId, state: 'front' | 'open' | 'shut'): void {
  const rest = up.filter((v) => v !== win);
  up = state === 'shut' ? rest : state === 'front' ? [...rest, win] : up.includes(win) ? up : [win, ...up];
}
export const viewersOpen = (): number => up.length;
