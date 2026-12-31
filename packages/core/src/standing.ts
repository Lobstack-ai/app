import type { HardAsk } from './hardAsks.js';
import type { Id } from './domain.js';

/*
 * Settings › Permissions › "Without asking" (approved design, 2026-12-15).
 *
 * Every standing yes a person gave an agent, in one list across agents, each
 * with its own "Ask again". There are three, and only three, kinds of yes the
 * daemon keeps past the conversation it was given in:
 *
 *   folder  "Approve and remember" on a card to read a file: the folder,
 *           for that agent (store folder_grant, core localFiles.ts).
 *   login   "Approve and remember" on a sign-in card: that saved login, for
 *           that agent (server logins.ts).
 *   earned  an offer to stop asking for one exact call, kept by the person
 *           after enough clean yeses (core autonomy.ts, store autonomy_grant).
 *
 * "For the rest of this conversation" is not here: it is gone when the
 * conversation ends, and is never read back from storage (core prompt.ts
 * `ruleFor`). Allow rules are not here either: a person writes those in the
 * agent's Approvals, where they are listed and changed.
 */

export type StandingGrantKind = 'folder' | 'login' | 'earned';

export interface StandingGrant {
  /** `folder:<grant id>`, `login:<login id>:<agent id>` or `earned:<grant id>`. */
  id: string;
  kind: StandingGrantKind;
  botId: Id;
  /**
   * What it is about, as stored: the folder's path, `site · user name` for a
   * login, the earned permission's own label. The window says it in words.
   */
  subject: string;
  /** When the person said yes. Null for a yes kept before this was recorded. */
  since: string | null;
  /** How many times it let something go ahead without asking. Null when not counted yet. */
  uses: number | null;
  /**
   * What it covers that asks anyway (hardAsks.ts): an earned permission or a
   * remembered yes kept from before 2026-12-15 for a delete, a send or
   * something that can't be undone. It stays, and no longer skips the ask.
   */
  stillAsks?: HardAsk | null;
}

/** The parts of a standing grant's id. Null for anything else. */
export function parseStandingId(
  id: string,
): { kind: 'folder'; grantId: string } | { kind: 'earned'; grantId: string } | { kind: 'login'; loginId: string; botId: string } | null {
  const folder = /^folder:([A-Za-z0-9_-]{1,80})$/.exec(id);
  if (folder) return { kind: 'folder' as const, grantId: folder[1]! };
  const earned = /^earned:([A-Za-z0-9_-]{1,80})$/.exec(id);
  if (earned) return { kind: 'earned' as const, grantId: earned[1]! };
  const login = /^login:([A-Za-z0-9_-]{1,80}):([A-Za-z0-9_-]{1,80})$/.exec(id);
  if (login) return { kind: 'login', loginId: login[1]!, botId: login[2]! };
  return null;
}

export const standingId = {
  folder: (grantId: string): string => `folder:${grantId}`,
  earned: (grantId: string): string => `earned:${grantId}`,
  login: (loginId: string, botId: string): string => `login:${loginId}:${botId}`,
};

/** How long "Undo" on "Ask again" can put a yes back (the toast's life, and a little more). */
export const ASK_AGAIN_UNDO_MS = 30_000;

/**
 * "Always asks, whatever you allow": the box under the list.
 *
 * Written from the approval gate, not from what would be nice to say. Each
 * line is a kind of call that never goes ahead without a person saying yes --
 * not on "Never ask", not by an Allow rule, not by "Approve and remember",
 * not by an earned permission, not by a folder or login grant.
 * `standing.test.ts` holds each line to that against `applyApprovalPolicy`
 * and `checkoutPolicy`, so the box cannot promise more than the code does.
 * Deleting, sending as the person and anything that can't be undone are the
 * gate's last word since 2026-12-15 (hardAsks.ts).
 *
 * Deliberately NOT here: a payment from an agent's own wallet (its spending
 * rules can let a small one through).
 */
export const ALWAYS_ASKS: readonly string[] = [
  'Paying with a saved card or bank account',
  'changes in apps that move money, like Stripe or your bank',
  'deleting anything',
  'sending email or messages as you',
  'giving other people access',
  'anything that can’t be undone',
  'posting in public',
  'setting up or changing automations',
  'changing how tables, routines or skills are set up',
  'writing to your own memory',
];

/** The box's one line: the list above, joined the way the design shows it. */
export const ALWAYS_ASKS_LINE = ALWAYS_ASKS.join(' · ');
