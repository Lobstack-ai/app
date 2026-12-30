import { isInsideFolder, isProgram, type FileEntry } from '@harness/core';
import { extensionOf, resolveFormat, type PreviewKind } from '../../../lib/preview/formats.js';
import type { Glyph } from '../../glyphs.js';

/** How a file is shown: the design's own kinds (its `vkind`), from the app's one table of formats. */
export type Kind = 'img' | 'video' | 'audio' | 'pdf' | 'sheet' | 'deck' | 'json' | 'code' | 'md' | 'txt' | 'doc' | 'page' | 'book' | 'cal' | 'mail' | 'zip' | 'program' | 'odd';

const FROM: Record<PreviewKind, Kind> = {
  image: 'img', svg: 'img', video: 'video', audio: 'audio', pdf: 'pdf', xlsx: 'sheet', csv: 'sheet', pptx: 'deck', json: 'json', code: 'code', mermaid: 'code',
  markdown: 'md', text: 'txt', docx: 'doc', html: 'page', notebook: 'book', ics: 'cal', zip: 'zip',
};
/** Programs people double click. Scripts are text, and open as text. */
const STARTS = /\.(exe|msi|bat|cmd|com|scr|lnk|appimage|dmg|pkg|deb|rpm|app)$/i;

export function kindOfFile(name: string, mediaType = ''): Kind {
  if (STARTS.test(name) && isProgram(name)) return 'program';
  if (/\.eml$/i.test(name)) return 'mail';
  const k = resolveFormat(mediaType, name)?.kind;
  return k ? FROM[k] : 'odd';
}

/** A shortcut goes by the name of what it opens, as it does on the computer's own desktop. */
const SHORTCUT = /\.(lnk|url|desktop|webloc)$/i;
export const shortcutOf = (name: string): { name: string; end: string } | null => {
  const end = SHORTCUT.exec(name)?.[0];
  return end && end.length < name.length ? { name: name.slice(0, -end.length), end } : null;
};
/** The shortcut the installer makes. Inside LobstackOS it opens where you already are. */
export const opensLobstack = (name: string): boolean => /^lobstack$/i.test(shortcutOf(name)?.name ?? '');

/** Which of the design's apps a file opens in: the line under its name. */
export const APP_OF: Record<Kind, string> = {
  img: 'Photos', video: 'Media Player', audio: 'Media Player', pdf: 'PDF Viewer', sheet: 'Sheets', deck: 'Slides', json: 'Lobstack Code', code: 'Lobstack Code', md: 'Notes', txt: 'Notes',
  doc: 'Documents', page: 'Web Page', book: 'Notebook', cal: 'Calendar File', mail: 'Mail', zip: 'Archive', program: 'Program', odd: 'Viewer',
};
export const ICON_OF: Record<Kind, Glyph> = {
  img: 'image', video: 'film', audio: 'music', pdf: 'doc', sheet: 'table', deck: 'doc', json: 'code', code: 'code', md: 'doc', txt: 'doc', doc: 'doc', page: 'globe', book: 'doc', cal: 'clock', mail: 'mail', zip: 'zip', program: 'apps', odd: 'doc',
};
/** Files writes a list with fewer pictures than the Viewer does: a picture, a film, or a page. */
export const listIcon = (kind: Kind): Glyph => (kind === 'img' ? 'image' : kind === 'video' ? 'film' : 'doc');

/** "XLSX", "Picture": what it is, beside its size. */
export function typeWord(name: string): string {
  const k = kindOfFile(name);
  if (k === 'img') return 'Picture';
  if (k === 'video') return 'Video';
  return extensionOf(name).toUpperCase().slice(0, 8) || 'File';
}

export function sizeWord(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '';
  if (bytes >= 1e12) return `${+(bytes / 1e12).toFixed(1)} TB`;
  if (bytes >= 1e9) return `${bytes >= 1e11 ? Math.round(bytes / 1e9) : +(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${+(bytes / 1e6).toFixed(1)} MB`;
  return `${bytes === 0 ? 0 : Math.max(1, Math.round(bytes / 1e3))} KB`;
}
export const itemsWord = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'item' : 'items'}`;

/** "8:31 AM" today, "Yesterday", "Monday" this week, "Nov 20" this year, "Nov 20, 2025" before that. */
export function whenChanged(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  if (ago === 0) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (ago === 1) return 'Yesterday';
  if (ago > 1 && ago < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export type Sort = 'name' | 'date' | 'size';
/** Folders first, always; then by what was asked for. */
export function sorted(entries: readonly FileEntry[], by: Sort): FileEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (by === 'date' && a.kind === 'file') return (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '');
    if (by === 'size') return (b.size ?? -1) - (a.size ?? -1);
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
}

export const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
export const folderOf = (path: string): string => {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const up = path.slice(0, at);
  return /^[A-Za-z]:$/.test(up) ? `${up}\\` : up || '/';
};
export const inside = isInsideFolder;

/** `~/Documents/Finance`: a path the way the person says it, when it is in their home. */
export function tilde(path: string, home: string | null): string {
  if (!home || !inside(path, home)) return path;
  const rest = path.slice(home.length);
  return rest ? `~${rest.startsWith('/') || rest.startsWith('\\') ? '' : '/'}${rest.replace(/\\/g, '/')}` : '~';
}
/** What was typed, as a whole path. `~` is home; the slashes can go either way on Windows. */
export function typed(value: string, home: string | null): string {
  let v = value.trim();
  if (home && (v === '~' || /^~[\\/]/.test(v))) v = home + v.slice(1);
  if (/^[A-Za-z]:/.test(v)) v = v.replace(/\//g, '\\');
  const cut = v.replace(/[\\/]+$/, '');
  return /^[A-Za-z]:$/.test(cut) ? `${cut}\\` : cut || '/';
}
