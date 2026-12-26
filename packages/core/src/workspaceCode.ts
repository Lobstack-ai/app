/**
 * Lobstack Code's own reading and writing (server/src/codeService.ts). Owner
 * only: it changes files in the person's project folders and runs git there.
 */

/** A project, or an agent's own working copy of it from one conversation. */
export interface CodePlace {
  repoId: string;
  threadId?: string;
}

export interface CodeRoot {
  /** The folder on this computer. */
  root: string;
  sep: string;
  name: string;
  /** Lobstack's own copy of a repository, not a folder of the person's. */
  copy: boolean;
  /** An agent's working copy: its branch stays as it is. */
  agent: boolean;
}

export interface CodeEntry {
  name: string;
  /** From the project folder, with `/` between. */
  path: string;
  kind: 'folder' | 'file';
  /** Git leaves it out (.gitignore). */
  ignored: boolean;
}

export interface CodeText {
  path: string;
  /** Null when it can't be edited as text; `why` says so. */
  text: string | null;
  why: 'binary' | 'big' | 'encoding' | null;
  size: number;
  /** What was read. Handed back with a save, so a file somebody else changed is never written over. */
  hash: string;
  bom: boolean;
}

export interface CodeStamp {
  path: string;
  hash: string;
}

export type CodeSaved = { ok: true; hash: string } | { ok: false; why: 'changed' | 'gone' | 'there' };

export interface CodeQuery {
  text: string;
  regex?: boolean;
  matchCase?: boolean;
  word?: boolean;
  /** Only files whose path has this in it, or ends in it: `src/`, `.ts`. */
  within?: string;
}
export interface CodeHit {
  path: string;
  /** From 1. */
  line: number;
  /** From 0, in the line as shown. */
  at: number;
  length: number;
  text: string;
}
export interface CodeFound {
  hits: CodeHit[];
  files: number;
  truncated: boolean;
}

export type CodeMark = 'M' | 'A' | 'D' | 'R' | 'U' | '!';
export interface CodeChanged {
  path: string;
  /** Before it was renamed. */
  from: string | null;
  /** In the next commit. */
  staged: CodeMark | null;
  /** On disk and not in the next commit. `U` is new to git, `!` still has to be settled after a merge. */
  unstaged: CodeMark | null;
}
export interface CodeStatus {
  /** Null when the folder isn't on a branch. */
  branch: string | null;
  head: string | null;
  upstream: string | null;
  /** Commits here that the remote doesn't have, and the other way, as of the last check. */
  ahead: number;
  behind: number;
  /** Where Push sends it: "GitHub", "gitlab.com", or the folder it is in. Null with no remote. */
  remote: string | null;
  remotePath: string | null;
  merging: boolean;
  files: CodeChanged[];
  truncated: boolean;
  /** When this computer last asked the remote. */
  checkedAt: string | null;
}
export interface CodeBranch {
  name: string;
  current: boolean;
  /** Only on the remote so far. */
  remote: boolean;
  /** An agent's, from a conversation. */
  threadId: string | null;
  date: string;
  subject: string;
}
export interface CodeCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
  /** Not on the remote yet. */
  local: boolean;
  files: string[];
}
/** What a pull did. A clash changed nothing: it says which files, and waits to be told how. */
export type CodePulled = { did: 'nothing' } | { did: 'pulled'; commits: number } | { did: 'clash'; files: string[]; from: string } | { did: 'settle'; files: string[] };
