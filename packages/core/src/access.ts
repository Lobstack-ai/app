/**
 * People on a shared server, and the one rule about who may say yes.
 *
 * A daemon started with `--host` can be used by more than one person. Each of
 * them connects with their own token (`lobstack-server token add maaz`), and
 * the daemon's own token -- `HARNESS_TOKEN` or the `token` file -- is the
 * owner's, who is an admin.
 *
 * THE RULE (Brandon, 2026-09-29): on a shared server only the person who
 * started a run can approve what it asks for. Anyone else, an admin included,
 * can deny it or stop the run, but not approve it. "Approve" is consent to
 * something being done on somebody's behalf, and nobody can give that for
 * somebody else.
 *
 * It lives here, in core, so the daemon (which enforces it) and the window
 * (which greys the button out and says why) read the same function and cannot
 * disagree about who may press Approve.
 */

export type PersonRole = 'admin' | 'member';

/** Who is on the other end of one connection. */
export interface Caller {
  name: string;
  role: PersonRole;
  /**
   * `owner` is the daemon's own token -- the one a single-user install has and
   * the one every connection used before people existed. `person` is a token
   * made with `token add`.
   */
  kind: 'owner' | 'person';
}

/** A person with access, as the list shows them. Never carries the token. */
export interface PersonView {
  name: string;
  role: PersonRole;
  createdAt: string;
  /** The last time this token opened a connection. Null until it has. */
  lastUsedAt: string | null;
}

/**
 * What a window knows about who it is, on this daemon.
 *
 * `shared` is true once the server has at least one person token. Until then
 * nothing about attribution is shown, so a single-user install looks exactly
 * as it did before people existed.
 */
export interface AccessView {
  you: { name: string; role: PersonRole };
  shared: boolean;
}

/** Names are compared the way a person reads them: "Maaz" and "maaz" are one. */
export function samePerson(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Why `by` may not approve a card from a run `startedBy` started, or null when
 * they may.
 *
 * Only approving is ever refused. Denying and stopping are open to everyone
 * with access, because the safe answer should never be the hard one to give.
 *
 * A run with nobody recorded as starting it -- one from before this existed,
 * or one a webhook started -- can be approved by an admin and by nobody else:
 * there is no starter to defer to, and the owner of the server is the person
 * answerable for it.
 */
export function approveRefusal(
  startedBy: string | null | undefined,
  by: Pick<Caller, 'name' | 'role'>,
): string | null {
  if (startedBy) {
    if (samePerson(startedBy, by.name)) return null;
    return `Only ${startedBy} can approve this. You can deny it or stop the run.`;
  }
  if (by.role === 'admin') return null;
  return 'Nobody is recorded as starting this run, so only an admin can approve it. You can deny it or stop the run.';
}

/** 1–32 characters: letters, digits, spaces, dots, dashes and underscores. */
export const PERSON_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,31}$/u;

/** Why a name cannot be used for a person, or null when it can. */
export function personNameProblem(raw: string): string | null {
  const name = raw.trim();
  if (!name) return 'Give the person a name.';
  if (name.length > 32) return 'Keep the name to 32 characters or fewer.';
  if (!PERSON_NAME_PATTERN.test(name)) {
    return 'Use letters, numbers, spaces, dots, dashes or underscores, starting with a letter or number.';
  }
  return null;
}
