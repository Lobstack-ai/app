import { nameOf } from './os/files/look.js';

/**
 * Dragging a file or a folder of this computer from one window to another.
 * Whoever takes one asks `dragged(e)`; files from another program come in as
 * the browser's own `files`.
 */
const KIND = 'application/x-lobstack-file';
export interface Dragged {
  path: string;
  name: string;
  kind: 'file' | 'folder';
}
/** What is being dragged now. The browser says what it is only when it is let go. */
let now: Dragged | null = null;
export const dragNow = (): Dragged | null => now;

export function startDrag(e: React.DragEvent, it: Omit<Dragged, 'name'> & { name?: string }, picture?: HTMLElement | null): void {
  now = { ...it, name: it.name ?? nameOf(it.path) };
  e.dataTransfer.effectAllowed = 'copyMove';
  e.dataTransfer.setData(KIND, JSON.stringify(now));
  e.dataTransfer.setData('text/plain', now.name);
  if (picture) e.dataTransfer.setDragImage(picture, 16, 18);
}
export const endDrag = (): void => void (now = null);
export const holdsDrag = (e: React.DragEvent | DragEvent): boolean => e.dataTransfer?.types.includes(KIND) ?? false;
export const holdsFiles = (e: React.DragEvent | DragEvent): boolean => (e.dataTransfer?.types.includes('Files') ?? false) && !holdsDrag(e);
export function dragged(e: React.DragEvent | DragEvent): Dragged | null {
  try {
    const d = JSON.parse(e.dataTransfer?.getData(KIND) ?? '') as Dragged;
    return typeof d.path === 'string' ? d : null;
  } catch {
    return now;
  }
}
