/** The person's own files, for the Files app. Owner only: see server/src/rpcFiles.ts. */

export interface FilePlace {
  id: 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures' | 'computer';
  name: string;
  path: string;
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
