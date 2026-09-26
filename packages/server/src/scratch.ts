import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Id } from '@harness/core';

/*
 * Where a bot with no repository does its work.
 *
 * `workDir` -- `<dataDir>/work` -- was handed to every bot and every thread as
 * `workingDirectory`. As a place to put scratch that was merely untidy. As the
 * root `post_file` reads from it is wrong: bot A could post bot B's working
 * file, and the unattended auto-approve for artifacts is justified by the
 * claim that a bot can only post from its OWN directory.
 *
 * Derived, never stored -- the rule `worktreePath(repoId, threadId)` in git.ts
 * states and this follows. There is no table of scratch directories to drift
 * out of date with the filesystem.
 */

/*
 * Both ids are asserted before being joined to a path.
 *
 * They are generated (`newId` in core/ids.ts), never typed by a person and
 * never chosen by a model, which is the only reason they are allowed near the
 * filesystem at all. This is the assertion that keeps that true if the id
 * format ever changes, rather than a comment claiming it.
 */
const ID = /^[a-z]{2,4}_[0-9a-f]{20}$/;

export function scratchPath(workDir: string, botId: Id, threadId: Id): string {
  if (!ID.test(botId)) throw new Error(`refusing to build a path from bot id ${botId}`);
  if (!ID.test(threadId)) throw new Error(`refusing to build a path from thread id ${threadId}`);
  return join(workDir, botId, threadId);
}

/** The same path, created. Lazily, because most runs never write a file. */
export function ensureScratch(workDir: string, botId: Id, threadId: Id): string {
  const dir = scratchPath(workDir, botId, threadId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
