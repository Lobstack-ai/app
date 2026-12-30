/**
 * An edit a coding agent makes in its own copy of a project, asked for in
 * Lobstack Code (codeAgent.ts).
 *
 * It isn't asked about twice. Nothing in that copy reaches the person's
 * project until they say yes to the file, before and after shown, so a card
 * for each edit on the way there asked the same thing several times over and
 * left the agent waiting after every line (Brandon, 2026-12-28).
 *
 * Only that. A command, a delete, a file anywhere else, a call whose file
 * can't be told from its words, an agent set to ask every time and a rule of
 * the person's that says "ask" are asked about as they always were.
 */

import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import type { PermissionAsk } from '@harness/core';

export function inOwnCopy(root: string, ask: Pick<PermissionAsk, 'kind' | 'server' | 'target' | 'irreversible' | 'origin'>): boolean {
  // Lobstack's own file tools have no server. A coding agent's own edits name the agent there.
  if (ask.kind !== 'write' || (ask.server !== null && ask.origin !== 'outside_agent') || ask.irreversible === true) return false;
  const { target } = ask;
  // Several files in one ask are named in a row: one of them could be somewhere else.
  if (!target || /[\n\0]|, /.test(target)) return false;
  const at = resolve(root, target);
  // A bare word that is no file here is a tool's name, not a place.
  if (!/[./\\]/.test(target) && !existsSync(at)) return false;
  let near = at;
  while (!existsSync(near) && dirname(near) !== near) near = dirname(near);
  let to: string;
  try {
    to = relative(realpathSync.native(root), resolve(realpathSync.native(near), relative(near, at)));
  } catch {
    return false;
  }
  return to !== '' && !isAbsolute(to) && !/^\.\.(?:[\\/]|$)/.test(to) && !/(?:^|[\\/])\.git(?:[\\/]|$)/i.test(to);
}
