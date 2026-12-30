/**
 * Lobstack's own folder, and its move to the name people know.
 *
 * It was called `agent-harness` until 0.13, and that name showed wherever a
 * path did. The first start after that renames it, all of it or nothing:
 *
 *  - Only a rename, in one step on one disk, so nothing is copied and there is
 *    never half a folder. If it can't be renamed (another program has a file in
 *    it open), the old one is used as it is, and the next start tries again.
 *  - The old name stays behind as a link to the new folder. Paths kept
 *    elsewhere still work: git's record of an agent's working copy, a program
 *    set up to start something in it, an older Lobstack.
 *  - If the link can't be made, the rename is taken back.
 *
 * The desktop app does the same before it starts this (src-tauri/src/data_folder.rs)
 * and says which name it settled on in HARNESS_DATA_DIR_NAME.
 */

import { lstatSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

export const OLD_NAME = 'agent-harness';

/** A folder of its own, not a link to one. */
function real(path: string): boolean {
  try {
    const s = lstatSync(path);
    return s.isDirectory() && !s.isSymbolicLink();
  } catch {
    return false;
  }
}
/** More in it than the logs and the window's place, which are written before anything else is known. */
function used(path: string): boolean {
  try {
    return readdirSync(path).some((f) => f !== 'logs' && f !== 'window.json');
  } catch {
    return false;
  }
}

/** The name in use now, without changing anything. */
export function folderNow(root: string, name: string): string {
  return name !== OLD_NAME && !used(join(root, name)) && real(join(root, OLD_NAME)) ? OLD_NAME : name;
}

export interface Moves {
  rename: (from: string, to: string) => void;
  link: (to: string, at: string) => void;
}
const MOVES: Moves = { rename: renameSync, link: (to, at) => symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir') };

/** Move it if it hasn't been, and say which name to use. Never throws. */
export function settleFolder(root: string, name: string, moves: Moves = MOVES): string {
  if (folderNow(root, name) === name) return name;
  const [from, to] = [join(root, OLD_NAME), join(root, name)];
  try {
    // What an unlucky start left there: logs, and nothing else.
    if (real(to)) rmSync(to, { recursive: true });
    moves.rename(from, to);
  } catch {
    return OLD_NAME;
  }
  try {
    moves.link(to, from);
  } catch {
    try {
      moves.rename(to, from);
      return OLD_NAME;
    } catch {
      /* It is whole, and where it should be. Only the old name is missing. */
    }
  }
  return name;
}
