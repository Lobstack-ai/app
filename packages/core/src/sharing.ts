/**
 * Shared workspaces: what the window and the daemon say to each other about
 * them, and the one piece of pure logic the sync engine needs besides the
 * guard in `packs.ts`.
 *
 * The wire contract with lobstack.ai is docs/specs/shared-sync-protocol.md.
 * The engine is `server/src/sync/`. What never leaves this computer is the same
 * as for a bots file: credentials, conversations, a bot's notes, repositories.
 */

import type { PackItem, PackItemKind, PackSuggestion } from './packs.js';

/** A person's role in the team a workspace is shared with (`org_role` on lobstack.ai). */
export type SharedRole = 'owner' | 'admin' | 'member' | 'viewer';

export const canEditShared = (role: SharedRole): boolean => role !== 'viewer';
export const isSharedAdmin = (role: SharedRole): boolean => role === 'owner' || role === 'admin';

/** An item as the site sends it: a `PackItem` with the site's attribution. */
export type SharedWireItem = PackItem & { deleted: boolean };

export interface SharedTeam {
  id: string;
  name: string;
  slug: string;
  role: SharedRole;
  /** Owners and admins can share with a team. */
  canShare: boolean;
}

/** A shared workspace this person could add: "Shared with you: Lobstack Eng [Add]". */
export interface SharedAvailable {
  id: string;
  name: string;
  team: { id: string; name: string; slug: string };
  role: SharedRole;
  createdBy: string;
  items: number;
}

/** Two people changed the same item. "Maaz changed Coder 5 minutes ago: keep theirs, keep mine, keep both". */
export interface SharedConflict {
  itemId: string;
  kind: PackItemKind;
  name: string;
  /** The site's sentence. */
  message: string;
  /** Who made the version that won, and when. */
  editedBy: string | null;
  editedAt: string;
  /** Their version was a delete. */
  deleted: boolean;
  /** Keep both makes a copy; a knowledge page or a custom connector cannot have two. */
  canKeepBoth: boolean;
}

/** "Shared · edited by Maaz 2 h ago · History", for one local row. */
export interface SharedItemInfo {
  itemId: string;
  kind: PackItemKind;
  version: number;
  editedBy: string | null;
  editedAt: string;
  /** Changed here and not yet sent (offline, or waiting on a conflict). */
  waiting: boolean;
}

export interface SharedVersion {
  version: number;
  deleted: boolean;
  editedBy: string | null;
  editedAt: string;
  /** The bot's or skill's name at that version. */
  name: string;
}

export interface SharedMember {
  name: string;
  email: string | null;
  role: SharedRole;
  you: boolean;
}

export interface SharedMembers {
  team: { id: string; name: string; slug: string } | null;
  role: SharedRole;
  canInvite: boolean;
  members: SharedMember[];
  invites: Array<{ email: string; role: string; expiresAt: string }>;
}

/** Everything the window shows about sharing, for the workspace on screen. */
export interface SharingView {
  /** Sign in with Lobstack is done on this computer. Sharing needs it. */
  signedIn: boolean;
  /** Null when this workspace is not shared. */
  shared: {
    id: string;
    name: string;
    team: { id: string; name: string; slug: string };
    role: SharedRole;
    lastSyncAt: string | null;
    syncing: boolean;
    /** One plain sentence when something is wrong: offline, signed out, not switched on. */
    problem: string | null;
    /** Changes made here that have not reached lobstack.ai yet. */
    waiting: number;
  } | null;
  suggestions: PackSuggestion[];
  conflicts: SharedConflict[];
  /** Keyed `${kind}:${localId}`: a bot, skill, routine, trigger or connector here. */
  items: Record<string, SharedItemInfo>;
  /** Readiness: "3 bots need GitHub: connect yours". */
  needs: string[];
}

export const EMPTY_SHARING: SharingView = {
  signedIn: false,
  shared: null,
  suggestions: [],
  conflicts: [],
  items: {},
  needs: [],
};

/* ------------------------------------------------------------------ */
/* What a push sends                                                   */
/* ------------------------------------------------------------------ */

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** Bot lists whose entries can mean nothing on this computer (a connector nobody here has). */
const BOT_LISTS = ['connectorKinds', 'customConnectors', 'skillSlugs'] as const;

/**
 * What to send when someone here saved an item: the shared version, with the
 * fields THIS person changed laid over it.
 *
 *   server  the item as lobstack.ai last had it
 *   base    this computer's copy right after it last synced
 *   mine    this computer's copy now
 *
 * A three-way merge by field, and the reason it is one rather than "send mine":
 * this computer's copy is not the shared one. A routine arrives switched off
 * here and is on for the teammate who made it; a bot here asks before it
 * changes anything because the teammate's Never ask arrived as a suggestion; a
 * bot here has no Linear because nobody here connected it. Sending "mine"
 * whole would switch the teammate's routine off, tighten their bot, and take
 * Linear away from everyone -- none of which the person here did. So a field
 * travels only when it changed here since the last sync.
 *
 * For a bot's connector kinds, custom connectors and skills, an entry the
 * shared version has and this computer never had is kept even when the list
 * changed here: it was never on this computer to be removed.
 */
export function mergeForPush(
  kind: PackItemKind,
  server: Record<string, unknown>,
  base: Record<string, unknown>,
  mine: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...server };
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (same(base[key], mine[key])) continue;
    if (mine[key] === undefined) delete out[key];
    else out[key] = mine[key];
  }
  if (kind === 'bot') {
    for (const key of BOT_LISTS) {
      const s = Array.isArray(server[key]) ? (server[key] as string[]) : [];
      const b = Array.isArray(base[key]) ? (base[key] as string[]) : [];
      const m = Array.isArray(out[key]) ? (out[key] as string[]) : [];
      const neverHere = s.filter((x) => !b.includes(x) && !m.includes(x));
      if (neverHere.length > 0) out[key] = [...m, ...neverHere];
    }
  }
  return out;
}

/** Whether two items' data say the same thing, ignoring key order and absent fields. */
export function sameSharedData(a: unknown, b: unknown): boolean {
  return same(a, b);
}
