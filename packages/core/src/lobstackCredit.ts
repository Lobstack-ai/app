/**
 * What a signed-in Lobstack account has left to spend, and what the app says
 * when it has nothing left (0.11.9).
 *
 * THE MODEL, SINCE 2026-10-08
 *
 * The Gateway charges the provider's price plus 5%. A paid plan includes a
 * month of model usage counted at PROVIDER prices (Developer $10, Agency $30,
 * Scale $100); past that, calls are paid from credit, bought by top-up, which
 * does not expire. Free has a weekly credit instead and cannot top up.
 *
 * So there are two balances and they are never added into one figure: "$10.50
 * left" would mix a monthly allowance at provider prices with credit at ledger
 * prices, and be neither. The app prints them as two lines.
 *
 * WHERE THE NUMBERS COME FROM
 *
 * The daemon reads them with the account's Gateway key from `/api/v1/usage`,
 * whose `credit` block is the same read the Gateway's wall makes. The app has
 * no lobstack.ai session -- the Console's `/api/user/allowance` wants one -- so
 * the key is the only credential it can present. Every field here is optional
 * on the wire: an older Gateway that sends only the Free weekly credit gives a
 * balance with `included` and `creditUsd` null, and those lines are simply not
 * shown. Null is "we were not told", never zero.
 */

/** Where the person tops up: the Console's Billing tab, with the amounts already open. */
export const LOBSTACK_TOP_UP_URL = 'https://www.lobstack.ai/dashboard/settings?tab=billing&topup=open';

export interface LobstackBalance {
  /** The Free plan's credit for this week. Null on a paid plan, or when not sent. */
  weekly: { amountUsd: number; remainingUsd: number; resetsAt: string | null } | null;
  /** A paid plan's included usage this month, at provider prices. Null on Free, or when not sent. */
  included: { usd: number; usedUsd: number; resetsAt: string | null } | null;
  /** Credit bought by top-up and not yet spent. It does not expire. Null when not sent. */
  creditUsd: number | null;
  /** The plan can top up. False when the Gateway did not say. */
  topUps: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/**
 * The `credit` block of a `/api/v1/usage` answer, read defensively.
 *
 *   credit.weekly    { amount_usd, remaining_usd, resets_at }        (Free)
 *   credit.included  { provider_usd, used_provider_usd, resets_at }  (paid)
 *   credit.purchased { remaining_usd }                               (paid)
 *   credit.top_ups   boolean
 *
 * Null when there is no block at all (a plan with no dollar meter, or a read
 * that failed on the Gateway's side).
 */
export function parseUsageCredit(body: unknown): LobstackBalance | null {
  const credit = obj(obj(body)?.['credit']);
  if (!credit) return null;

  const w = obj(credit['weekly']);
  const wAmount = num(w?.['amount_usd']);
  const wLeft = num(w?.['remaining_usd']);
  const weekly =
    w && wAmount !== null && wLeft !== null
      ? { amountUsd: wAmount, remainingUsd: wLeft, resetsAt: str(w['resets_at']) }
      : null;

  const inc = obj(credit['included']);
  const incUsd = num(inc?.['provider_usd']);
  const incUsed = num(inc?.['used_provider_usd']);
  const included =
    inc && incUsd !== null && incUsd > 0 && incUsed !== null
      ? { usd: incUsd, usedUsd: incUsed, resetsAt: str(inc['resets_at']) }
      : null;

  const creditUsd = num(obj(credit['purchased'])?.['remaining_usd']);

  return { weekly, included, creditUsd, topUps: credit['top_ups'] === true };
}

/* ------------------------------------------------------------------ */
/* Out of money                                                        */
/* ------------------------------------------------------------------ */

/**
 * The words a run fails with when the account has nothing left to spend. The
 * UI finds them in a run's error to put a Top up button beside it, so they are
 * one constant, written once and read once.
 */
export const OUT_OF_CREDIT = 'This month’s included usage and your Lobstack credit are used up.';

/** "Nov 1", in UTC: the Gateway's month starts at 00:00 UTC, and local time would print the day before in the Americas. */
export function resetDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * The whole sentence. `resetsAt` comes from the refusal's
 * `x-lobstack-quota-resets` header; without it the date is left out rather
 * than guessed.
 */
export function outOfCreditMessage(resetsAt: string | null): string {
  const day = resetDay(resetsAt);
  return (
    `${OUT_OF_CREDIT}${day ? ` Included usage resets ${day}.` : ''}` +
    ' Top up on lobstack.ai to keep going now. Calls on your own provider keys keep working.'
  );
}

/** A run's error is the out-of-credit one. */
export function isOutOfCredit(error: string | null | undefined): boolean {
  return typeof error === 'string' && error.includes(OUT_OF_CREDIT);
}

/**
 * Whether a Gateway refusal is "this account is out of money", from what the
 * response carries -- not from its prose, which the Gateway is free to reword.
 *
 *   402                                 a refusal to spend
 *   no `error_code`                     a client budget or a key's cap has one
 *                                       (CLIENT_BUDGET_EXHAUSTED and the like),
 *                                       and topping up does not lift those
 *   x-lobstack-quota-meter: spend       the dollar meter, not a request count
 *   no weekly-credit header             Free cannot top up; its own sentence
 *                                       (back on Monday, or upgrade) is right
 *   meter-state not "unreadable"        that 402 is a fault on the Gateway's
 *                                       side, and money would not fix it
 */
export function isOutOfCreditRefusal(
  status: number,
  headers: { get(name: string): string | null },
  errorCode: string | null | undefined,
): boolean {
  if (status !== 402 || errorCode) return false;
  if (headers.get('x-lobstack-quota-meter') !== 'spend') return false;
  if (headers.get('x-lobstack-quota-meter-state') === 'unreadable') return false;
  if (headers.get('x-lobstack-quota-weekly-credit-usd') !== null) return false;
  return true;
}
