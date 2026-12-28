/** The person's own files, for the Files app. Owner only: see server/src/rpcFiles.ts. */

export interface FilePlace {
  id: 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures' | 'music' | 'videos' | 'shared' | 'computer';
  name: string;
  path: string;
}

/** Another drive in this computer, or one plugged into it. */
export interface FileDrive {
  name: string;
  path: string;
  /** Bytes. Null when it doesn't say. */
  free: number | null;
  size: number | null;
}

export interface FileEntry {
  name: string;
  path: string;
  /** A link is what it points at; one that points nowhere is a file with no size. */
  kind: 'folder' | 'file';
  size: number | null;
  modifiedAt: string | null;
  /** A dot name, or one of Windows' own. Shown only when asked for. */
  hidden: boolean;
  /** How many things are in a folder. Null when it can't be looked in. */
  items?: number | null;
  /** There are folders in this folder, so it opens in the side list. */
  holds?: boolean;
  /** The agent whose save is what is in it now. Absent: a person, or another program. */
  byBot?: string;
}

export interface FolderListing {
  path: string;
  /** Null at the top of a drive. */
  parent: string | null;
  /** The path as steps, each one openable. */
  trail: Array<{ name: string; path: string }>;
  entries: FileEntry[];
  /** More than FILES_MAX things: the first ones by name. */
  truncated: boolean;
  /** Part of the computer itself: looked at, never changed from here. */
  locked?: boolean;
}

/** One thing that happened to a file, newest first. The first is the file as it is now. */
export interface FileVersion {
  id: string;
  /** An agent's id. Null: the person, or a program of theirs. */
  botId: string | null;
  what: string;
  /** ISO-8601. */
  at: string;
  /** The file as it was then is kept, and can be put back. */
  kept: boolean;
}

/** An email kept as a file (.eml), read for looking at. Its pictures and links are not fetched. */
export interface FileLetter {
  from: string;
  to: string;
  subject: string;
  /** ISO-8601, or null when it doesn't say. */
  at: string | null;
  text: string;
  files: { name: string; size: number }[];
}

export type FilePreview =
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'image'; mime: string; base64: string }
  | { kind: 'none'; why: string };

/** One thing the search box found on this computer. */
export interface FileHit {
  name: string;
  path: string;
  /** The folder it is in. */
  folder: string;
  kind: 'folder' | 'file';
  size: number | null;
  modifiedAt: string;
  /** Found by what is in it: the line. Null when the name was enough. */
  line: string | null;
}
/** `partial`: there was more to look through than there was time for. */
export interface FilesFound {
  hits: FileHit[];
  partial: boolean;
}

export const FILES_MAX = 2000;
/** One piece of a file as it is read or brought in: a picture in one, a film in many. */
export const FILE_PIECE = 3 * 1024 * 1024;

const last = (name: string): string => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
/** Opening one of these starts it, so it is never opened by a double click alone. */
export const isProgram = (name: string): boolean =>
  ['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'lnk', 'url', 'reg', 'pif', 'cpl', 'msc', 'jar', 'app', 'command', 'pkg', 'dmg', 'deb', 'rpm', 'appimage', 'run', 'desktop', 'sh'].includes(last(name));
