/**
 * Files anywhere on the person's computer, read by an agent with the person's
 * yes (server/src/localFiles.ts). The pieces both halves need, with no file
 * system: the target an approval is keyed on, the folder a standing yes
 * covers, and the words a card and a step use.
 *
 * Brandon, 2026-11-01: "Also can read files from repos, desktop files, and
 * folders etc with approval." Inside a folder or repository already attached
 * to the agent it reads as before, without asking; anywhere else the card
 * asks, and "Allow this folder for <agent>" is kept (Settings › Permissions
 * takes it back). Credential stores and the app's own data are never read,
 * whatever was allowed; a `.env` file asks every time and comes back with its
 * values hidden.
 */

/** "Allow this folder for <agent>", kept (store folder_grant). */
export interface FolderGrant {
  id: string;
  botId: string;
  /** The folder, symlinks resolved. */
  path: string;
  createdAt: string;
  /** Reads that went ahead because of it (migration 62). */
  uses?: number;
  /** What it allows. Absent is `read`. */
  level?: FileLevel;
}

/**
 * What an agent may do with a file or a folder without asking (Files, "Agents
 * who can see it"). `none` is only kept under a wider yes: a file in a folder
 * the agent may read, which it still asks about.
 */
export type FileLevel = 'none' | 'read' | 'save';

/**
 * What the nearest yes or no says about a path: its own, or the closest
 * folder's over it. The service decides by this, and the screen shows it.
 */
export function accessAt(grants: readonly FolderGrant[], path: string): { level: FileLevel; from: FolderGrant | null } {
  let from: FolderGrant | null = null;
  for (const g of grants) if (isInsideFolder(path, g.path) && (!from || segments(g.path).length > segments(from.path).length)) from = g;
  return { level: from ? (from.level ?? 'read') : 'none', from };
}

/** `save`: writing a file at that path (save_local_file). */
export type LocalFileTargetKind = 'file' | 'folder' | 'save';

/**
 * What an approval for a local read is keyed on: `file:<absolute path>` or
 * `folder:<absolute path>`, the path with every symlink already resolved.
 */
export function localFileTarget(kind: LocalFileTargetKind, path: string): string {
  return `${kind}:${path}`;
}

export function parseLocalFileTarget(target: string): { kind: LocalFileTargetKind; path: string } | null {
  const m = /^(file|folder|save):(.+)$/s.exec(target);
  return m ? { kind: m[1] as LocalFileTargetKind, path: m[2]! } : null;
}

const segments = (path: string): string[] => path.split(/[\\/]+/).filter(Boolean);
const sepOf = (path: string): string => (/^[A-Za-z]:\\|\\\\/.test(path) || (path.includes('\\') && !path.includes('/')) ? '\\' : '/');

/** The last part of a path: the file's or folder's own name. */
export function baseName(path: string): string {
  return segments(path).at(-1) ?? path;
}

/** The folder a path is in. */
export function parentFolder(path: string): string {
  const sep = sepOf(path);
  const trimmed = path.replace(/[\\/]+$/, '');
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (at <= 0) return at === 0 ? sep : trimmed;
  const parent = trimmed.slice(0, at);
  // `C:` alone is the drive, not the folder on it.
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

/**
 * The one file "Always, for this file" on a save card covers: that file, by
 * name, and nothing beside it. A program or a settings file never.
 */
export function fileToAllow(target: string): string | null {
  const t = parseLocalFileTarget(target);
  return t?.kind === 'save' && !isEnvFileName(baseName(t.path)) ? t.path : null;
}

/**
 * The folder "Allow this folder for <agent>" covers: a file's own folder, or
 * the folder that was looked in. Null for a `.env` file, which asks every time,
 * and for a save: that is one file at a time (`fileToAllow`), or a whole folder
 * in Files, where what it covers is on the screen.
 */
export function folderToAllow(target: string): string | null {
  const t = parseLocalFileTarget(target);
  if (!t || t.kind === 'save') return null;
  if (t.kind === 'file' && isEnvFileName(baseName(t.path))) return null;
  return t.kind === 'file' ? parentFolder(t.path) : t.path;
}

/** `.env`, `.env.local`, `production.env`: settings files that usually hold keys. */
export function isEnvFileName(name: string): boolean {
  const n = name.toLowerCase();
  return n === '.env' || n.startsWith('.env.') || n.endsWith('.env');
}

/**
 * True when `path` is `root` or inside it. By whole path parts and without
 * case, so `/Users/me/Docs` is not inside `/Users/me/Doc` and a Mac's or
 * Windows' case-blind disk cannot be used to step around a check.
 */
export function isInsideFolder(path: string, root: string): boolean {
  const p = segments(path.toLowerCase());
  const r = segments(root.toLowerCase());
  return r.length <= p.length && r.every((s, i) => s === p[i]);
}

/** The folders under the home folder people call by name. */
export const NAMED_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies'] as const;

/**
 * Where a path is, in the words a person uses: `{ place: 'Documents', rel:
 * 'Documents/Q3 plan.docx' }`. Under the home folder it is said from there
 * (OneDrive's Desktop and Documents too); anywhere else, the full path.
 */
export function placeOf(path: string, home: string): { place: string; rel: string } {
  if (!isInsideFolder(path, home)) return { place: parentFolder(path), rel: path };
  let rest = segments(path).slice(segments(home).length);
  if (rest[0]?.toLowerCase() === 'onedrive' && rest.length > 1) rest = rest.slice(1);
  if (rest.length === 0) return { place: 'your home folder', rel: '~' };
  const named = NAMED_FOLDERS.find((n) => n.toLowerCase() === rest[0]!.toLowerCase());
  return { place: named ?? (rest.length > 1 ? rest[0]! : 'your home folder'), rel: rest.join('/') };
}

/** "Read “Q3 plan.docx” from Documents": what a step says it did. */
export function localReadLabel(name: string, place: string | null | undefined): string {
  const n = name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name;
  return place ? `Read “${n}” from ${place}` : `Read “${n}”`;
}
