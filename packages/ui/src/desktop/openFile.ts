import { useSyncExternalStore } from 'react';
import type { Artifact, Attachment, FileEntry } from '@harness/core';
import type { ViewerTarget } from '../components/ArtifactViewer.js';
import { filesAt } from './filesAt.js';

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

export interface Opening {
  file: Shown;
  /** What it was opened among, for Next and Previous. Always holds `file`. */
  list: readonly Shown[];
  newWindow: boolean;
  seq: number;
}
let last: Opening | null = null;
const subs = new Set<() => void>();

export function openFile(what: Openable, o: { list?: readonly Openable[]; newWindow?: boolean } = {}): void {
  if (typeof what === 'object' && 'kind' in what && what.kind === 'folder' && 'path' in what) return filesAt.folder(what.path);
  const file = shownOf(what);
  const all = (o.list ?? []).filter((x) => !(typeof x === 'object' && 'kind' in x && x.kind === 'folder')).map(shownOf);
  last = { file, list: all.some((x) => sameFile(x, file)) ? all : [file], newWindow: o.newWindow === true, seq: (last?.seq ?? 0) + 1 };
  subs.forEach((f) => f());
}

/** The last file asked for. Desktop gives it to a Viewer window. */
export const useOpening = (): Opening | null =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => last,
    () => last,
  );
