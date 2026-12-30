/**
 * Saved logins: a website user name and password the person keeps in the
 * app's vault, which their agents' browsers can sign in with, and which the
 * agents themselves never see.
 *
 * The rules this shape is built round (server/src/logins.ts has the rest):
 *
 *   - No type here carries a password. The password goes from the secure form
 *     straight to the daemon (`login.submit`, `login.save`) and into the
 *     encrypted vault; the one method that hands it back is `login.reveal`,
 *     for the person's own Settings, and its answer is never broadcast.
 *   - An agent knows a login by its id, site and user name, and nothing else.
 *   - A login is typed only into a page on its own site (browser loginSite.ts).
 *   - The first use by each agent asks the person; "Always for this agent" is
 *     kept per agent and login. A run with nobody watching may use a login
 *     only if the person marked it "Allow in scheduled runs".
 */

import type { Id } from './domain.js';

export interface SavedLogin {
  id: Id;
  /** The site as a person reads it: `trader.example.com`, or `http://127.0.0.1:4321`. */
  site: string;
  /** The site's subdomains too (browser loginSite.ts `siteMatchesPage`). */
  includeSubdomains: boolean;
  username: string;
  /** May an agent sign in with it in a run nobody is watching (a routine, a trigger)? Off unless the person turns it on. */
  allowUnattended: boolean;
  /** Agents the person said "Always for this agent" to. */
  agents: Id[];
  /** Agents may not log in here at all, or ask to. */
  never?: boolean;
  createdAt: string;
  updatedAt: string;
  /** The last time an agent signed in with it. Null until one has. */
  lastUsedAt: string | null;
}

/** What `login.save` takes. No `password` on an edit means "keep the one saved". */
export interface LoginInput {
  id?: Id;
  site: string;
  username: string;
  password?: string;
  includeSubdomains?: boolean;
  allowUnattended?: boolean;
  never?: boolean;
  /** On an edit: the agents to keep. Can only remove; an agent is added by approving a sign-in. */
  agents?: Id[];
}

/** An agent asking the person to save a login, in a secure form in the conversation. */
export interface LoginRequest {
  id: Id;
  botId: Id;
  runId: Id;
  threadId: Id;
  /** The site the agent asked for, as the form shows it first. The person may change it. */
  site: string;
  /** One sentence from the agent: why it needs to sign in. */
  reason: string;
  at: string;
  expiresAt: string;
}

/** How a request ended. `saved` carries the login, never its password. */
export type LoginRequestOutcome =
  | { outcome: 'saved'; login: Pick<SavedLogin, 'id' | 'site' | 'username'> }
  | { outcome: 'skipped' | 'logged_in' | 'expired' | 'cancelled' };

/** The shortest password the vault keeps. Shorter would be masked out of every word a tool says. */
export const MIN_LOGIN_PASSWORD = 4;
export const MAX_LOGIN_PASSWORD = 1024;
export const MAX_LOGIN_USERNAME = 320;

/** The sentence Settings shows above the list. One place, so the copy and the tests agree. */
export const LOGINS_PROMISE =
  'Your agents never see a saved password. They can sign in with it on that site only, and ask you first.';
