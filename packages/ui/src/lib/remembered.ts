import { fileToAllow, folderToAllow, type Approval } from '@harness/core';

/**
 * A remembered choice, said on the card that made it (UX 20).
 *
 * "Allow this folder for Ledger" and "Always for this agent" keep a standing
 * yes after the card is gone, and a person should see what was kept, where,
 * and how to take it back without hunting through Settings. The card says it
 * in one line -- "Saved: Ledger can read Desktop/Q3 for you" -- with Undo,
 * which removes the grant exactly as Settings does, and a link to where it is
 * kept. "Allow in this conversation" keeps nothing past the conversation, so
 * it says that and has nothing to undo.
 */

export type SavedKind = 'folder' | 'login' | 'conversation';

export interface SavedRule {
  kind: SavedKind;
  /** The line on the card. */
  text: string;
  /** Where Settings keeps it, for the link; null when nothing is kept. */
  where: 'permissions' | 'vault' | null;
  /** For a folder: the folder, as the grant has it. */
  folder?: string;
}

/**
 * A folder as a person reads it: the home folder left off, forward slashes.
 * `/Users/ana/Desktop/Q3` -> `Desktop/Q3`; `C:\Users\ana\Desktop` -> `Desktop`.
 */
export function readableFolder(path: string): string {
  const p = path.replace(/\\/g, '/');
  const home = /^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+(?:\/(.*))?$/i.exec(p);
  if (home) return home[1] ? home[1].replace(/\/+$/, '') : 'your home folder';
  return p;
}

/** What a granted, remembered card kept. Null for anything else. */
export function savedRule(approval: Pick<Approval, 'kind' | 'target' | 'state' | 'rememberRule'>, botName: string): SavedRule | null {
  if (approval.state !== 'granted' || !approval.rememberRule) return null;
  if (approval.kind === 'files') {
    const file = fileToAllow(approval.target);
    if (file) return { kind: 'folder', text: `Saved: ${botName} can save ${readableFolder(file)} for you`, where: 'permissions', folder: file };
    const folder = folderToAllow(approval.target);
    if (!folder) return null;
    return { kind: 'folder', text: `Saved: ${botName} can read ${readableFolder(folder)} for you`, where: 'permissions', folder };
  }
  if (approval.kind === 'login') {
    return { kind: 'login', text: `Saved: ${botName} signs in with this login without asking`, where: 'vault' };
  }
  return { kind: 'conversation', text: `Saved for this conversation: ${botName} can do this again without asking`, where: null };
}

/** The login a sign-in card is about: its target is `login:<id>`. */
export function loginIdOf(target: string): string | null {
  return target.startsWith('login:') ? target.slice('login:'.length) || null : null;
}

/**
 * Which cards stay in the Approvals inbox once they leave the waiting list,
 * instead of folding away: one that ran out of time (it says Expired), and one
 * answered with a remembered yes (it says what was saved, with Undo).
 */
export function staysOnCard(approval: Pick<Approval, 'state' | 'rememberRule' | 'kind' | 'target'>): boolean {
  return approval.state === 'expired' || savedRule(approval, '') !== null;
}

/**
 * The cards that just left the waiting list, sorted: those that fold away
 * (drawn as they were, still waiting, while they fold) and those that stay as
 * their resolved line (`staysOnCard`). `resolved` is the newest known copy.
 */
export function sortLeft(
  left: readonly Approval[],
  resolved: (id: string) => Approval | undefined,
): { fold: Approval[]; stay: Approval[] } {
  const fold: Approval[] = [];
  const stay: Approval[] = [];
  for (const a of left) {
    const now = resolved(a.id);
    if (now && staysOnCard(now)) stay.push(now);
    else fold.push({ ...a, state: 'pending' });
  }
  return { fold, stay };
}
