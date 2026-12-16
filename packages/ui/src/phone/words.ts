/**
 * What the phone screens say about an approval, a device or a run, worked out
 * in one place so every screen says it the same way and a test can hold it.
 *
 * Everything here reads data the app already has (an `Approval`, a
 * `DeviceView`, a run); nothing is made up for the phone. A payment's amount,
 * payee and card come out of the card's own detail text (core
 * `parseCheckoutDetail`), the same text the desktop card shows.
 */
import { limitUsd, parseCheckoutDetail, type Approval, type DeviceView } from '@harness/core';
import { formatClock, formatRelative } from '../lib/format.js';
import { splitToolId } from '../lib/toolNames.js';

export function isPayment(a: Pick<Approval, 'kind'>): boolean {
  return a.kind === 'payment';
}

export interface PaymentFacts {
  /** What the agent says it is paying: "$48.00". */
  amount: string;
  /** Who is paid, as the browser read it from the page. */
  to: string;
  /** "Stripe Checkout" when the page belongs to a platform many sellers use. */
  platform: string | null;
  /** "Visa ending 4242". */
  method: string;
  /** The total the page shows, when it differs from what the agent said. */
  pageDiffers: string | null;
}

/** The facts of a payment, or null when the card's detail is not a checkout. */
export function paymentFacts(a: Pick<Approval, 'kind' | 'detail'>): PaymentFacts | null {
  if (!isPayment(a)) return null;
  const d = parseCheckoutDetail(a.detail);
  if (!d) return null;
  return {
    amount: d.statedAmount,
    to: d.merchant,
    platform: d.platform,
    method: d.method,
    pageDiffers: d.pageAmount && d.pageAmount !== d.statedAmount ? d.pageAmount : null,
  };
}

/** "wants to pay $48.00", "wants to change files": the half-sentence after the agent's name. */
export function asksTo(a: Pick<Approval, 'kind' | 'target' | 'detail'>): string {
  switch (a.kind) {
    case 'payment': {
      const money = paymentFacts(a);
      return money ? `wants to pay ${money.amount}` : 'wants to make a payment';
    }
    case 'write':
      return 'wants to change files';
    case 'read':
    case 'files':
      return 'wants to read files';
    case 'shell':
      return 'wants to run a command';
    case 'url':
      return 'wants to open a web page';
    case 'login':
      return 'wants to sign in to a site';
    case 'setup':
      return 'wants to connect something';
    case 'trigger':
      return 'wants to set up an event';
    case 'memory':
      return 'wants to remember something';
    case 'computer':
      return 'wants to use your computer';
    case 'artifact':
      return 'wants to post a file';
    case 'mcp': {
      const server = splitToolId(a.target)?.server;
      return server ? `wants to use ${titleCase(server)}` : 'wants to use a connected app';
    }
    default:
      return 'is asking';
  }
}

/** One word for the list row: what kind of thing it is. */
export function kindWord(a: Pick<Approval, 'kind'>): string {
  switch (a.kind) {
    case 'payment':
      return 'money';
    case 'write':
      return 'files';
    case 'shell':
      return 'command';
    case 'login':
      return 'sign-in';
    case 'setup':
      return 'setup';
    default:
      return 'tool';
  }
}

/** Services whose own spelling is not title case. */
const SPELLED: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', hubspot: 'HubSpot', linkedin: 'LinkedIn', youtube: 'YouTube' };

function titleCase(s: string): string {
  const known = SPELLED[s.toLowerCase()];
  if (known) return known;
  return s
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** The list order: payments first (they always ask), then the newest. */
export function waitingOrder(list: readonly Approval[]): Approval[] {
  return [...list].sort((a, b) => {
    const money = Number(isPayment(b)) - Number(isPayment(a));
    return money !== 0 ? money : Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

/** "Turned down", never "Denied" (the updated phone design, 2026-12-15), as the receipts say it. */
export type Outcome = 'Approved' | 'Turned down' | 'Expired' | 'Waiting';

export function outcome(a: Pick<Approval, 'state'>): Outcome {
  switch (a.state) {
    case 'granted':
      return 'Approved';
    case 'denied':
      return 'Turned down';
    case 'expired':
      return 'Expired';
    default:
      return 'Waiting';
  }
}

/** "Approved on this phone · 9:41", "Approved by a rule · 9:12". */
export function decidedLine(a: Pick<Approval, 'state' | 'decidedBy' | 'decidedVia' | 'decidedAt'>): string {
  const word = outcome(a);
  const where =
    a.state === 'expired'
      ? 'nobody answered'
      : a.decidedBy === 'policy'
        ? 'by a rule'
        : a.decidedVia === 'phone'
          ? 'on this phone'
          : a.decidedVia === 'telegram'
            ? 'in Telegram'
            : 'on your computer';
  return `${word} ${where} · ${formatClock(a.decidedAt)}`;
}

/** True when it was decided within the last day. */
export function decidedToday(a: Pick<Approval, 'decidedAt'>, now = Date.now()): boolean {
  if (!a.decidedAt) return false;
  return now - Date.parse(a.decidedAt) < 24 * 3600_000;
}

/** A device online in the last few minutes counts as online. */
export const ONLINE_MS = 5 * 60_000;

export function isOnline(d: Pick<DeviceView, 'lastSeenAt'>, now = Date.now()): boolean {
  return d.lastSeenAt !== null && now - Date.parse(d.lastSeenAt) < ONLINE_MS;
}

const PLATFORM: Record<DeviceView['platform'], string> = {
  macos: 'Mac',
  windows: 'Windows PC',
  linux: 'Linux computer',
  ios: 'iPhone',
  android: 'Android phone',
  web: 'browser',
  cloud: 'cloud',
};

/** "Mac", "Windows PC": the kind of computer, for "Synced · Mac online". */
export function platformWord(p: DeviceView['platform']): string {
  return PLATFORM[p];
}

/**
 * The status line at the top of Home: "Synced · Mac online" when a computer
 * that runs agents is up, "Synced · computer offline" when none is, and
 * "Offline" when the phone itself cannot reach anything.
 */
export function syncLine(connected: boolean, devices: readonly DeviceView[], now = Date.now()): { text: string; on: boolean } {
  if (!connected) return { text: 'Offline · showing what was synced', on: false };
  const computer = devices.find((d) => d.kind === 'desktop' && isOnline(d, now));
  if (computer) return { text: `Synced · ${platformWord(computer.platform)} online`, on: true };
  return { text: 'Synced · computer offline', on: false };
}

/** Under a device's name: what it is doing for you, or when it was last seen. */
export function deviceLine(d: DeviceView, now = Date.now()): string {
  if (d.current) return d.kind === 'phone' ? 'This phone · approves with Face ID' : 'This device';
  if (d.kind === 'desktop') return isOnline(d, now) ? 'Online · runs your agents' : `Last seen ${formatRelative(d.lastSeenAt, now)}`;
  return isOnline(d, now) ? 'Online' : `Last seen ${formatRelative(d.lastSeenAt, now)}`;
}

/** "1 min ago" without the "ago" for a row that already says when. */
export function shortAgo(iso: string, now = Date.now()): string {
  return formatRelative(iso, now).replace(/ ago$/, '');
}

/**
 * A request as the question the card asks (the conversation design,
 * 2026-12-15): "Post “Monthly budget” to the Finance team?". The intention
 * is the agent's own words for what it wants to do; the phone only adds the
 * question mark.
 */
export function askQuestion(a: Pick<Approval, 'intention'>): string {
  const what = a.intention.trim().replace(/[.?!。]+$/, '');
  return what ? `${what}?` : 'Go ahead?';
}

/** Tools that post where a whole team reads it. */
const POSTS_TO_TEAM = /(?:^|[/_.-])(?:post_to_channel|post_message|send_to_channel|channel_post)$/;

/**
 * The one line under the question, only when it is true of every request of
 * that kind: a post to a team is seen by everyone on it. Null otherwise --
 * nothing is guessed about what an approval will do.
 */
export function askConsequence(a: Pick<Approval, 'target'>): string | null {
  return POSTS_TO_TEAM.test(a.target) ? 'Everyone on the team will see it.' : null;
}

/**
 * A payment's place in its agent's month, for the card on Home: "$461 of
 * Ledger’s $1,000 this month" -- where the month will be if you say yes, the
 * same sum as the Approval screen's limit bar (core spendLimit.ts). Null when
 * the agent has no limit.
 */
export function limitWords(botName: string, budgetUsd: number, monthUsd: number, amountUsd: number): string | null {
  if (!(budgetUsd > 0) || !(amountUsd >= 0)) return null;
  return `${limitUsd(Math.max(0, monthUsd) + amountUsd)} of ${botName}’s ${limitUsd(budgetUsd)} this month`;
}
