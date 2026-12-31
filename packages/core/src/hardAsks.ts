import { actionClass } from './autonomy.js';
import { irreversibleFor } from './irreversible.js';
import type { PermissionAsk } from './runtime.js';
import type { ApprovalKind } from './domain.js';

/*
 * THREE THINGS THAT ALWAYS ASK (Brandon, 2026-12-15).
 *
 * Deleting anything, sending email or messages as the person, and anything
 * that can't be undone ask a person every time, and no setting turns that
 * off: not "Never ask", not an Allow rule, not "Approve and remember", not an
 * earned permission, not a folder or login grant. With nobody watching the
 * card waits in Approvals for a person, as a tainted send does (taint.ts).
 *
 * One function, read by the approval policy every runtime goes through
 * (core prompt.ts `applyApprovalPolicy`, called by the orchestrator's gate
 * for Lobstack's own runs, Copilot, Hermes and every outside agent over
 * ACP), so no runtime can be the exception.
 *
 *   delete        actionClass `delete`: a connector tool that deletes,
 *                 removes, archives or revokes; an ACP file delete
 *                 (`delete: true`); a shell `rm`, `del`, `rmdir`, `git rm`,
 *                 `DROP TABLE`, `DELETE FROM` (autonomy.ts `DELETE_SHELL`).
 *   send          actionClass `message_send`: send, post, reply, forward,
 *                 email, DM, chat, comment, invite.
 *   share         a connector tool that lets somebody else in: Drive's
 *                 `share_file`, Read AI's `share_meeting_report`, a new
 *                 permission or collaborator on something of the person's.
 *   irreversible  what the card calls "This can't be undone"
 *                 (irreversible.ts): the tool's own mark first, then a
 *                 publishing connector, then a name that says final.
 *
 * A read never counts, and a payment has its own gate (orchestrator
 * `basePolicyFor`) that this does not replace.
 */
export type HardAsk = 'delete' | 'send' | 'share' | 'irreversible';

export const HARD_ASK_WORDS: Record<HardAsk, string> = {
  delete: 'deleting anything',
  send: 'sending email or messages as you',
  share: 'giving other people access',
  irreversible: 'anything that can’t be undone',
};

/** The app's own servers: Lobstack's tools, on this computer and on the Gateway. */
const IN_APP_SERVERS: ReadonlySet<string> = new Set(['harness', 'local', 'lobstack']);
/**
 * Posting a document, a file or a message into one of the person's own
 * Lobstack conversations (server outputTools.ts, channelTools.ts): the agent
 * speaking in the app, not the person speaking to anyone outside it.
 */
const IN_APP_POST = /^post_(to_channel|document|file|design|slides|spreadsheet|diagram|app)$/;

/** A tool that lets somebody else in. `shared_drives` and `screen_share` are not that. */
const SHARES = /^(?!.*screen[_-]?share).*((^|[_-])share([_-]|$)|shared?[_-]link)|(add|create|grant|update|set)[_-](\w+[_-])?(permission|collaborator|access)s?$/i;

/** A stored value read back as one of the three, or null (an older row, or anything else). */
export function asHardAsk(v: unknown): HardAsk | null {
  return v === 'delete' || v === 'send' || v === 'share' || v === 'irreversible' ? v : null;
}

/** The line on a card that asks because of this rule: "Always asks: sending email or messages as you". */
export function hardAskLine(h: HardAsk): string {
  return `Always asks: ${HARD_ASK_WORDS[h]}`;
}

export function hardAskOf(
  ask: Pick<PermissionAsk, 'kind' | 'server' | 'target' | 'readOnly' | 'irreversible' | 'args'>,
  facts: { publishes?: boolean } = {},
): HardAsk | null {
  if (ask.readOnly || ask.kind === 'payment') return null;
  const cls = actionClass({ kind: ask.kind, server: ask.server, target: ask.target, args: ask.args, money: false });
  if (cls === 'delete') return 'delete';
  const tool = ask.target.split(/[./]/).pop() ?? ask.target;
  const inApp = IN_APP_SERVERS.has(ask.server ?? '') && IN_APP_POST.test(tool);
  if (cls === 'message_send' && !inApp) return 'send';
  if (ask.kind === 'mcp' && !IN_APP_SERVERS.has(ask.server ?? '') && SHARES.test(tool)) return 'share';
  if (!inApp && irreversibleFor({ kind: ask.kind, target: ask.target, readOnly: ask.readOnly, irreversible: ask.irreversible, publishes: facts.publishes === true })) {
    return 'irreversible';
  }
  return null;
}

/**
 * The same, for a stored shape key `kind:server:target[#fingerprint]` (an
 * earned permission's, core autonomy.ts): what it covers that asks anyway.
 */
export function hardAskOfShapeKey(shapeKey: string): HardAsk | null {
  const head = shapeKey.split('#')[0] ?? '';
  const m = /^([^:]+):([^:]*):(.*)$/.exec(head);
  if (!m) return null;
  return hardAskOf({ kind: m[1] as ApprovalKind, server: m[2] === 'builtin' ? null : m[2]!, target: m[3]!, readOnly: false, args: null });
}
