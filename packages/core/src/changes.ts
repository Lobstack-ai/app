import type { Id, RepoKind } from './domain.js';

/*
 * What a coding bot changed in a conversation.
 *
 * Every thread that runs in a repository works on its own branch,
 * `lob/<threadId>`, in its own worktree. This is that branch read back: the
 * files it touched, the commits on it, whether it has been pushed, and the
 * diff -- so a person can see the work without a terminal and turn it into
 * a pull request with one button.
 */

export type ChangedFileStatus = 'added' | 'modified' | 'deleted';

export interface ChangedFile {
  path: string;
  status: ChangedFileStatus;
  /** Null for a binary file, where lines mean nothing. */
  additions: number | null;
  deletions: number | null;
}

export interface BranchCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

/** Where the branch would go, and whether a pull request can be opened there. */
export interface RemoteInfo {
  host: 'github' | 'gitlab' | 'other';
  /** `owner/name` for GitHub and GitLab. */
  slug: string | null;
  /** The repository's web page, when it has one. */
  webUrl: string | null;
}

export interface ThreadChanges {
  repoId: Id;
  repoName: string;
  kind: RepoKind;
  branch: string;
  /** What the branch is compared with: `origin/main` for a clone, `main` for a folder. */
  base: string;
  /** The branch the pull request targets. */
  baseBranch: string;
  files: ChangedFile[];
  additions: number;
  deletions: number;
  commits: BranchCommit[];
  /** Edits not yet committed. Commit them before pushing. */
  uncommitted: boolean;
  /**
   * `none`: never pushed. `current`: the remote branch is this commit.
   * `stale`: pushed before, with commits since.
   */
  pushed: 'none' | 'current' | 'stale';
  /** Null when there is nowhere to push (a folder with no `origin`). */
  remote: RemoteInfo | null;
  diff: string;
  /** The diff was cut at the size cap; the file list is still complete. */
  truncated: boolean;
}

/** What `repo.merge` did: the thread's branch, merged into the person's own folder. */
export interface MergeResult {
  /** The branch the folder had checked out, which now has the work. */
  into: string;
  /** The folder the files are now in. */
  folder: string;
  /** False when the folder had moved on and a merge commit joined the two. */
  fastForward: boolean;
  /** How many files the merge brought in. */
  files: number;
  /** The branch read back afterwards; usually nothing left to show. */
  changes: ThreadChanges | null;
}

export interface PullRequestResult {
  url: string;
  number: number | null;
  /** False when a pull request for this branch already existed and is returned instead. */
  created: boolean;
  /**
   * True when no pull request could be opened from here -- no token, or a host
   * that is not GitHub -- and `url` is the page where a person opens one.
   */
  manual: boolean;
}

/** `https://github.com/o/r(.git)`, `git@github.com:o/r.git`, `ssh://git@gitlab.com/o/r` → where it lives. */
export function parseRemote(url: string): RemoteInfo {
  const trimmed = url.trim();
  let host = '';
  let path = '';
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(trimmed);
  if (scp) {
    host = scp[1]!;
    path = scp[2]!;
  } else {
    try {
      const u = new URL(trimmed);
      if (u.protocol === 'file:') return { host: 'other', slug: null, webUrl: null };
      host = u.hostname;
      path = u.pathname;
    } catch {
      return { host: 'other', slug: null, webUrl: null };
    }
  }
  const slug = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const kind = /(^|\.)github\.com$/i.test(host) ? 'github' : /(^|\.)gitlab\.com$/i.test(host) ? 'gitlab' : 'other';
  const parts = slug.split('/').filter(Boolean);
  const good = kind === 'github' ? parts.length === 2 : parts.length >= 2;
  if (kind === 'other' || !good) {
    return { host: 'other', slug: null, webUrl: host && slug ? `https://${host}/${slug}` : null };
  }
  return { host: kind, slug: parts.join('/'), webUrl: `https://${host.toLowerCase()}/${parts.join('/')}` };
}

/** Where a person opens a pull (or merge) request by hand, for when we cannot. */
export function compareUrl(remote: RemoteInfo, baseBranch: string, branch: string): string | null {
  if (!remote.webUrl) return null;
  if (remote.host === 'github') {
    return `${remote.webUrl}/compare/${encodeURIComponent(baseBranch)}...${encodeURIComponent(branch)}?expand=1`;
  }
  if (remote.host === 'gitlab') {
    const q = new URLSearchParams({
      'merge_request[source_branch]': branch,
      'merge_request[target_branch]': baseBranch,
    });
    return `${remote.webUrl}/-/merge_requests/new?${q.toString()}`;
  }
  return remote.webUrl;
}

/*
 * READING A REPOSITORY: the canvas's Code tab.
 *
 * Read-only, all of it. A person looks at a branch, a scaffold a bot made, or
 * one file, without a terminal; nothing here writes. The thread's own branch
 * is read from its worktree ON DISK, so a file the bot wrote a second ago and
 * never added shows up; any other branch is read from git's object store.
 */

/** One branch of a repository, as the Code tab's picker lists it. */
export interface RepoBranch {
  /** As git names it: `main`, `lob/th_1`, or `origin/main` for a clone's remote branch. */
  name: string;
  /** The thread branch a conversation works on (`lob/<thread>`). */
  thread: boolean;
  /** A clone's branch on its remote, `origin/…`. */
  remote: boolean;
  sha: string;
  /** The last commit's date, ISO. */
  date: string;
  subject: string;
}

export interface RepoBranches {
  repoId: Id;
  repoName: string;
  kind: RepoKind;
  /** What the repository's work is cut from: `main` for a folder, `origin/main` for a clone. */
  defaultRef: string;
  defaultBranch: string;
  /** The branch checked out in the person's folder (or the app's clone); null when detached. */
  checkedOut: string | null;
  /** `lob/<thread>` when the thread asked about has a working copy here, else null. */
  threadBranch: string | null;
  branches: RepoBranch[];
}

/** A changed path, marked the way the Changes panel marks it. */
export interface CodeChange {
  path: string;
  status: ChangedFileStatus;
}

export interface RepoTree {
  /** What was listed: the thread branch (`lob/…`, read from disk) or a ref. */
  ref: string;
  /** True when this is the thread's working copy, uncommitted files included. */
  working: boolean;
  /** Every file, `/`-separated and sorted. Deleted files are not here; they are in `changed`. */
  files: string[];
  /** What differs from the default branch on this ref. Empty on the default branch itself. */
  changed: CodeChange[];
  /** More files than the cap; `files` is the first of them. */
  truncated: boolean;
}

export interface RepoFile {
  path: string;
  ref: string;
  /** Bytes on disk or in the blob. */
  size: number;
  /** Null when binary, too large, or deleted. */
  text: string | null;
  binary: boolean;
  /** Past `CODE_FILE_CAP`: the size is known, the content was not read. */
  tooLarge: boolean;
  /** Deleted on this branch: it exists only in `diff`. */
  deleted: boolean;
  /** How it differs from the default branch, or null when it does not. */
  status: ChangedFileStatus | null;
  /** The unified diff against the default branch, when it differs and is text. */
  diff: string | null;
}

export interface GrepHit {
  path: string;
  line: number;
  text: string;
}

export interface RepoGrep {
  query: string;
  ref: string;
  hits: GrepHit[];
  /** More hits than the cap. */
  truncated: boolean;
}

/** What one file may be before the Code tab declines to show it. */
export const CODE_FILE_CAP = 512 * 1024;
