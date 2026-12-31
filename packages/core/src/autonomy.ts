/**
 * Earned autonomy (bots that learn, step 4): "as they prove themselves, you
 * hand them more".
 *
 * A bot that keeps asking for the same thing, and keeps getting a clean yes,
 * offers to stop asking. A person keeps or rejects the offer like any other
 * improvement. One deny, correction or failure on that thing and it asks
 * again. Some things it can never earn.
 *
 * THE UNIT OF TRUST is the shape "Always allow" already uses: `ruleFor(ask)`
 * -- kind, server, target and, for a connector call, a fingerprint of the
 * exact arguments and the tool's schema. Approving `pnpm test --filter core`
 * is not approving `pnpm test --filter server`, and approving one email is not
 * approving another. There is deliberately no second, looser notion of "the
 * same action".
 *
 * Everything here is pure. The server stores records and grants
 * (server/src/autonomy.ts) and checks grants in the approval gate
 * (`applyApprovalPolicy`, its `earned` option).
 */

import { ruleFor } from './prompt.js';
import { hardAskOf } from './hardAsks.js';
import type { ApprovalKind } from './domain.js';

/* ------------------------------------------------------------------ */
/* Thresholds: every number that decides a proposal, in one place      */
/* ------------------------------------------------------------------ */

export const AUTONOMY = {
  /** Clean yeses in a row before a bot offers to stop asking. */
  cleanInARow: 10,
  /** ...spread over at least this many different days. */
  minDays: 3,
  /** No deny, correction or failure on the shape in this many days. */
  quietDays: 30,
  /** A rejected offer is not made again for this many days. */
  rejectedCooldownDays: 30,
  /** "Keep for 7 days": a trial grant that ends on its own. */
  trialDays: 7,
  /** A message to a recipient needs this many approved sends to them first. */
  newRecipientMinSends: 5,
  /** The approval card shows "8 of 10 toward asking less" from this close. */
  chipFrom: 2,
} as const;

const DAY_MS = 86_400_000;

/* ------------------------------------------------------------------ */
/* The shape of a call                                                  */
/* ------------------------------------------------------------------ */

/** What identifies one kind of call, as an approval row records it. */
export interface CallShape {
  /** `ruleFor(...)`: kind:server:target[#fingerprint]. The unit of trust. */
  key: string;
  kind: ApprovalKind;
  server: string | null;
  target: string;
  /** Present for connector calls on byok and the Gateway: pins the exact arguments and schema. */
  fingerprint: string | null;
  args: unknown;
  /** The connector can move money (catalog `money: true`). */
  money: boolean;
  /** The connector publishes in public (catalog `risk: 'publishes'`). Absent on rows from before 0.11.18. */
  publishes?: boolean;
}

/** The shape of a call, from an approval row's fields. */
export function shapeOf(row: { kind: ApprovalKind; target: string; detailJson: string | null }): CallShape {
  let d: Record<string, unknown> = {};
  try {
    const v = row.detailJson ? (JSON.parse(row.detailJson) as unknown) : null;
    if (v && typeof v === 'object') d = v as Record<string, unknown>;
  } catch {
    /* no detail: a shape with no server or fingerprint */
  }
  const server = typeof d['server'] === 'string' ? d['server'] : null;
  const fingerprint = typeof d['fingerprint'] === 'string' ? d['fingerprint'] : null;
  const key = ruleFor({
    requestId: '',
    kind: row.kind,
    intention: '',
    target: row.target,
    detail: '',
    readOnly: false,
    canRememberForSession: false,
    server,
    args: null,
    ...(fingerprint ? { fingerprint } : {}),
  });
  return { key, kind: row.kind, server, target: row.target, fingerprint, args: d['args'] ?? null, money: d['movesMoney'] === true, publishes: d['publishes'] === true };
}

/* ------------------------------------------------------------------ */
/* Action class                                                         */
/* ------------------------------------------------------------------ */

export type ActionClass =
  | 'shell'
  | 'file_edit'
  | 'connector_write'
  | 'browser_action'
  | 'message_send'
  | 'payment'
  | 'delete'
  | 'settings'
  | 'desktop'
  | 'other';

/** The tool's own name: `gmail.send_message` and `send_message` both read `send_message`. */
const toolName = (s: Pick<CallShape, 'target'>): string => s.target.split(/[./]/).pop() ?? s.target;

const DELETE_SHELL =
  /(^|[\s;&|(])(rm|rmdir|unlink|shred|trash|del|erase|rd)(\s|$)|\bgit\s+(rm|clean|branch\s+(-d|-D|--delete)|push\b[^\n]*(--delete|\s:\S))|\b(drop|truncate)\s+(table|database|schema)\b|\bdelete\s+from\b/i;
const DELETE_TOOL = /(delete|remove|destroy|drop|purge|trash|erase|archive|revoke|unsubscribe|wipe)/i;
const SEND_TOOL = /(send|post|reply|forward|message|email|mail|dm|chat|tweet|publish|comment|invite|notify)/i;
const SETTINGS_TOOL =
  /(setting|config|permission|allow_?list|whitelist|api_?key|token|credential|secret|connector|policy|webhook|oauth|role|share|access|password)/i;

/**
 * What a call does, from its kind, tool and arguments, in one place. Ordered
 * from the most to the least dangerous reading, so a call that is both
 * ("delete_message") is read as the worse one.
 */
export function actionClass(s: Pick<CallShape, 'kind' | 'server' | 'target' | 'args' | 'money'>): ActionClass {
  if (s.kind === 'payment' || s.money) return 'payment';
  if (s.kind === 'computer') return 'desktop';
  if (s.kind === 'setup' || s.kind === 'trigger' || s.kind === 'memory') return 'settings';
  const name = toolName(s);
  if (s.kind === 'shell') return DELETE_SHELL.test(s.target) ? 'delete' : 'shell';
  if (s.kind === 'write') {
    const a = (s.args && typeof s.args === 'object' ? s.args : {}) as Record<string, unknown>;
    return a['command'] === 'delete' || a['delete'] === true ? 'delete' : 'file_edit';
  }
  if (s.kind === 'mcp' || s.kind === 'custom_tool' || s.kind === 'other') {
    if (DELETE_TOOL.test(name)) return 'delete';
    if (SETTINGS_TOOL.test(name)) return 'settings';
    if (s.server === 'browser') return 'browser_action';
    if (SEND_TOOL.test(name)) return 'message_send';
    return s.kind === 'mcp' ? 'connector_write' : 'other';
  }
  return 'other';
}

/* ------------------------------------------------------------------ */
/* Never earnable                                                       */
/* ------------------------------------------------------------------ */

export interface NeverEarnable {
  id: string;
  /** Said to a person when it comes up. */
  why: string;
  applies: (s: CallShape, cls: ActionClass) => boolean;
}

/** A push to the default branch, a force push, or a push that does not say where. */
export function isRiskyPush(command: string): boolean {
  const m = /\bgit\s+push\b(.*)$/i.exec(command);
  if (!m) return false;
  const rest = m[1] ?? '';
  if (/(^|\s)(-f|--force|--force-with-lease|--mirror|--all|--delete|-d)(\s|=|$)/.test(rest)) return true;
  const words = rest.split(/\s+/).filter((w) => w && !w.startsWith('-'));
  // `git push`, `git push origin`: whatever the upstream is, possibly the default branch.
  if (words.length < 2) return true;
  return words.slice(1).some((ref) => {
    if (ref.startsWith('+')) return true;
    const dest = (ref.includes(':') ? ref.split(':').pop() : ref) ?? '';
    return /^(refs\/heads\/)?(main|master|trunk|HEAD)$/i.test(dest) || dest === '';
  });
}

/**
 * Things no track record can earn. Hard-coded, one test each, not a setting.
 * Checked when an offer would be made AND every time a grant is used, so a
 * grant made before a rule was added stops working the moment it is.
 */
export const NEVER_EARNABLE: readonly NeverEarnable[] = [
  { id: 'payments', why: 'anything that moves money', applies: (_s, c) => c === 'payment' },
  { id: 'publishing', why: 'publishing in public', applies: (s) => s.publishes === true },
  { id: 'deletes', why: 'deleting anything', applies: (_s, c) => c === 'delete' },
  /* Brandon, 2026-12-15: sending as the person and anything that can't be undone always ask (hardAsks.ts). */
  { id: 'sends', why: 'sending email or messages as you', applies: (s) => hardAskOf({ ...s, readOnly: false }) === 'send' },
  { id: 'shares', why: 'giving other people access', applies: (s) => hardAskOf({ ...s, readOnly: false }) === 'share' },
  { id: 'irreversible', why: 'anything that can’t be undone', applies: (s) => hardAskOf({ ...s, readOnly: false }, { publishes: s.publishes === true }) === 'irreversible' },
  { id: 'settings', why: 'changing settings, permissions, keys or connectors', applies: (_s, c) => c === 'settings' },
  { id: 'desktop', why: 'controlling your computer', applies: (_s, c) => c === 'desktop' },
  /* "Always for this agent" on the approval card is the one standing yes for a saved login (logins.ts). */
  { id: 'logins', why: 'signing in with a saved login', applies: (s) => s.kind === 'login' },
  /* "Allow this folder for this agent" on the card is the one standing yes for files on the computer (localFiles.ts). */
  { id: 'local-files', why: 'reading files outside its folders', applies: (s) => s.kind === 'files' },
  {
    id: 'risky-push',
    why: 'pushing to the default branch, or force pushing',
    applies: (s) => s.kind === 'shell' && isRiskyPush(s.target),
  },
  {
    // An outside agent's own call that it did not classify (runtime acp.ts):
    // nothing about it says what it does, so no track record can stand for it.
    id: 'outside-agent-unclassified',
    why: 'an outside agent’s action it did not say the kind of',
    applies: (s) => s.kind === 'other' && typeof s.server === 'string' && s.server.startsWith('acp:'),
  },
  {
    // A file with another name elsewhere (a hard link; runtime acp.ts
    // `hasOtherNames`): a change by this name changes it there too, so what
    // one such write did says nothing about the next.
    id: 'hard-linked-file',
    why: 'changing a file that also has another name elsewhere',
    applies: (s) => s.kind === 'write' && Boolean(s.args && typeof s.args === 'object' && (s.args as Record<string, unknown>)['hardLinked'] === true),
  },
  {
    // Without a fingerprint a connector call's shape is only the tool's name
    // (the Copilot engine reports no arguments), so a grant would cover
    // every call to the tool. Only an exact shape can be earned.
    id: 'unpinned-connector',
    why: 'a connector call whose exact details the engine does not report',
    applies: (s) => s.kind === 'mcp' && !s.fingerprint,
  },
];

export interface Earnability {
  ok: boolean;
  /** Which rule said no, for the log and the tests. */
  rule: string | null;
  why: string | null;
}

/**
 * Can this shape ever be done without asking? `approvedSends` is how many
 * times a person approved this exact message call: the fingerprint pins the
 * recipient, so it is the count of approved sends to them.
 */
export function earnable(s: CallShape, approvedSends = 0): Earnability {
  const cls = actionClass(s);
  for (const r of NEVER_EARNABLE) {
    if (r.applies(s, cls)) return { ok: false, rule: r.id, why: r.why };
  }
  if (cls === 'message_send' && approvedSends < AUTONOMY.newRecipientMinSends) {
    return { ok: false, rule: 'new-recipient', why: 'sending to someone you have not approved sends to yet' };
  }
  return { ok: true, rule: null, why: null };
}

/* ------------------------------------------------------------------ */
/* The track record                                                     */
/* ------------------------------------------------------------------ */

/** One decision on a shape, joined with what happened afterwards. */
export interface TrustObservation {
  approvalId: string;
  /** When it was decided (ISO). */
  at: string;
  /** Local day it was decided on (YYYY-MM-DD). */
  day: string;
  state: 'granted' | 'denied';
  /** A person, or an earned permission (`grant`). Policy-decided rows are not observations. */
  by: 'person' | 'grant';
  /**
   * The run was started by outside content (an email, a webhook, another
   * bot), or read a connector, the web or a page before asking. Its yes is
   * not evidence: it neither counts nor breaks a streak.
   */
  tainted: boolean;
  /** A person corrected, edited or sent back the run afterwards. */
  corrected: boolean;
  /** The run failed, or the call did. */
  failed: boolean;
}

export interface TrustRecord {
  approved: number;
  approvedUnedited: number;
  /** Approval cards cannot be edited; always 0, kept so the record reads as the spec does. */
  edited: number;
  denied: number;
  corrected: number;
  failedAfter: number;
  /** Distinct days a person approved it on. */
  days: number;
  /** Clean yeses in a row, most recent first. */
  streak: number;
  /** Distinct days within the streak. */
  streakDays: number;
  /** Approval ids of the streak, newest first: the evidence for an offer. */
  streakIds: string[];
  lastAt: string | null;
  /** The last deny, correction or failure. */
  lastProblemAt: string | null;
}

/** A shape's record, from its observations in any order. */
export function trustRecord(obs: readonly TrustObservation[]): TrustRecord {
  const sorted = [...obs].sort((a, b) => b.at.localeCompare(a.at)); // newest first
  const r: TrustRecord = {
    approved: 0,
    approvedUnedited: 0,
    edited: 0,
    denied: 0,
    corrected: 0,
    failedAfter: 0,
    days: 0,
    streak: 0,
    streakDays: 0,
    streakIds: [],
    lastAt: sorted[0]?.at ?? null,
    lastProblemAt: null,
  };
  const days = new Set<string>();
  const streakDays = new Set<string>();
  let streaking = true;
  for (const o of sorted) {
    const problem = o.state === 'denied' || o.corrected || o.failed;
    if (o.state === 'denied') r.denied++;
    if (o.corrected) r.corrected++;
    if (o.failed && o.state === 'granted') r.failedAfter++;
    if (problem && r.lastProblemAt === null) r.lastProblemAt = o.at;
    if (o.by === 'person' && o.state === 'granted' && !o.tainted) {
      r.approved++;
      if (!o.corrected) r.approvedUnedited++;
      days.add(o.day);
    }
    if (!streaking) continue;
    if (problem) {
      streaking = false;
      continue;
    }
    // A yes that is not evidence (outside content, or an earned permission's
    // own use) neither counts nor breaks the run of clean yeses.
    if (o.by !== 'person' || o.tainted) continue;
    r.streak++;
    r.streakIds.push(o.approvalId);
    streakDays.add(o.day);
  }
  r.days = days.size;
  r.streakDays = streakDays.size;
  return r;
}

/* ------------------------------------------------------------------ */
/* The offer                                                            */
/* ------------------------------------------------------------------ */

export interface ProposeContext {
  shape: CallShape;
  record: TrustRecord;
  /** A live grant, or an offer waiting, for this shape. */
  hasLiveGrant: boolean;
  hasPending: boolean;
  /** When an offer for this shape was last rejected, if ever (epoch ms). */
  lastRejectedAt: number | null;
  now: number;
}

export type ProposeVerdict =
  | { propose: true }
  | { propose: false; reason: 'not_earnable' | 'too_few' | 'too_few_days' | 'recent_problem' | 'already' | 'rejected_recently'; detail?: string };

/** Should the bot offer to stop asking about this shape? Every condition, in order. */
export function proposeAutonomy(c: ProposeContext): ProposeVerdict {
  const e = earnable(c.shape, c.record.approved);
  if (!e.ok) return { propose: false, reason: 'not_earnable', detail: e.rule ?? '' };
  if (c.hasLiveGrant || c.hasPending) return { propose: false, reason: 'already' };
  if (c.lastRejectedAt !== null && c.now - c.lastRejectedAt < AUTONOMY.rejectedCooldownDays * DAY_MS) {
    return { propose: false, reason: 'rejected_recently' };
  }
  if (c.record.lastProblemAt && c.now - Date.parse(c.record.lastProblemAt) < AUTONOMY.quietDays * DAY_MS) {
    return { propose: false, reason: 'recent_problem' };
  }
  if (c.record.streak < AUTONOMY.cleanInARow) return { propose: false, reason: 'too_few' };
  if (c.record.streakDays < AUTONOMY.minDays) return { propose: false, reason: 'too_few_days' };
  return { propose: true };
}

/** "8 of 10 toward asking less", or null when the card should say nothing. */
export function towardAskingLess(s: CallShape, record: Pick<TrustRecord, 'streak' | 'approved'>): { have: number; need: number } | null {
  const need = AUTONOMY.cleanInARow;
  if (!earnable(s, record.approved + 1).ok) return null;
  // The yes about to be given is one more: the card counts it.
  const have = record.streak;
  return have >= need - AUTONOMY.chipFrom && have < need ? { have, need } : null;
}

/* ------------------------------------------------------------------ */
/* Words                                                                */
/* ------------------------------------------------------------------ */

const clip = (s: string, n = 90): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The shape, in plain words: "Run `pnpm test --filter core`". */
export function shapeLabel(s: Pick<CallShape, 'kind' | 'server' | 'target'>, intention?: string): string {
  const name = toolName(s);
  switch (s.kind) {
    case 'shell':
      return `Run \`${clip(s.target)}\``;
    case 'write':
      return `Edit \`${clip(s.target)}\``;
    case 'url':
      return `Open ${clip(s.target)}`;
    case 'mcp':
      if (s.server === 'browser') return intention ? clip(intention) : `Use the browser: ${name}`;
      return intention ? `${clip(intention)} (${s.server ?? 'connector'}, same details)` : `${name} on ${s.server ?? 'a connector'}, with the same details`;
    default:
      return intention ? clip(intention) : clip(s.target);
  }
}

/** "12 clean yeses over 4 days". */
export function cleanYesWords(n: number, days: number): string {
  return `${n} clean ${n === 1 ? 'yes' : 'yeses'} over ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The offer, as the card says it. `label` is `shapeLabel`'s. */
export function autonomyOfferText(bot: string, n: number, label: string): string {
  const what = label.charAt(0).toLowerCase() + label.slice(1);
  return `${bot} has asked ${n} times to ${what}. You said yes every time, with no changes. Let it do this without asking?`;
}

export type RevokeReason = 'denied' | 'corrected' | 'failed' | 'expired' | 'undone' | 'revoked';

/** The one line posted in the thread when a bot goes back to asking. */
export function revokeLine(bot: string, label: string, reason: RevokeReason): string {
  const what = label.charAt(0).toLowerCase() + label.slice(1);
  const because: Record<RevokeReason, string> = {
    denied: 'you said no',
    corrected: 'you corrected it',
    failed: 'it failed',
    expired: 'the trial ended',
    undone: 'you undid it',
    revoked: 'you took it back',
  };
  return `${bot} will ask again before it does this: ${what}, because ${because[reason]}.`;
}

/** A grant that has been earned, as the server stores it. */
export interface AutonomyGrant {
  id: string;
  botId: string;
  /** The shape key (`CallShape.key`). */
  fingerprint: string;
  actionClass: ActionClass;
  label: string;
  /** Shell: only while a person is present. */
  attendedOnly: boolean;
  grantedAt: string;
  grantedBy: string | null;
  expiresAt: string | null;
  improvementId: string | null;
  revokedAt: string | null;
  revokedReason: RevokeReason | null;
  uses: number;
}

export const isLiveGrant = (g: Pick<AutonomyGrant, 'revokedAt' | 'expiresAt'>, now: number): boolean =>
  g.revokedAt === null && (g.expiresAt === null || Date.parse(g.expiresAt) > now);
