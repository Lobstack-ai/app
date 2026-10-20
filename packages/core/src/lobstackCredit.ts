/**
 * What a signed-in Lobstack account has left to spend, and what the app says
 * when it has nothing left (0.11.9).
 *
 * THE MODEL, SINCE PRICING V2 (2026-10-13)
 *
 * A paid plan includes a month of model usage at PROVIDER price (Developer
 * $10, Agency $30, Scale $100). Past that, calls are paid from credit, bought
 * by top-up, which does not expire; that usage and that credit are charged at
 * provider price + 15%.
 *
 * Free gets one welcome credit, $5 for 30 days, the first time it signs in
 * from the app, charged at provider price. Free cannot top up. Once that
 * credit is used or expired, the Gateway refuses a Free account's calls with
 * a 402 carrying `error_code: FREE_CREDIT_USED`, and the way on is free: the
 * person's own provider key or GitHub Copilot in the app, which never touch
 * the Gateway, or a plan. (Before v2, Free also had $1 a week. No new weekly
 * credit is given; one granted before the change still shows until it ends.)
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
 * on the wire: a Free account sends only `welcome` (and, until it ends, a
 * weekly credit from before v2), giving a balance with `included` and
 * `creditUsd` null, and those lines are simply not shown. Null is "we were not
 * told", never zero.
 */

/** Where the person tops up: the Console's Billing tab, with the amounts already open. */
export const LOBSTACK_TOP_UP_URL = 'https://www.lobstack.ai/dashboard/settings?tab=billing&topup=open';

/** The plans, for a Free account whose credit is used. */
export const LOBSTACK_PRICING_URL = 'https://www.lobstack.ai/pricing';

/** What the welcome credit is: one grant, on the first sign-in from the app. */
export const WELCOME_CREDIT_USD = 5;

export interface LobstackBalance {
  /**
   * Free's welcome credit, while some of it is left: what remains and when it
   * expires. Null when it is used, expired, never granted, or not sent.
   */
  welcome: { remainingUsd: number; expiresAt: string | null } | null;
  /**
   * A Free weekly credit granted before pricing v2, until it ends. No new one
   * is given; the Gateway sends null. Null on a paid plan, or when not sent.
   */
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
 *   credit.welcome   { remaining_usd, expires_at }                   (Free)
 *   credit.weekly    { amount_usd, remaining_usd, resets_at }        (Free, before v2; now null)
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

  const wel = obj(credit['welcome']);
  const welLeft = num(wel?.['remaining_usd']);
  const welcome = wel && welLeft !== null && welLeft > 0 ? { remainingUsd: welLeft, expiresAt: str(wel['expires_at']) } : null;

  const inc = obj(credit['included']);
  const incUsd = num(inc?.['provider_usd']);
  const incUsed = num(inc?.['used_provider_usd']);
  const included =
    inc && incUsd !== null && incUsd > 0 && incUsed !== null
      ? { usd: incUsd, usedUsd: incUsed, resetsAt: str(inc['resets_at']) }
      : null;

  const creditUsd = num(obj(credit['purchased'])?.['remaining_usd']);

  return { welcome, weekly, included, creditUsd, topUps: credit['top_ups'] === true };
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

/** The Gateway's `error_code` on a Free account's 402 once its credit is used (pricing v2). */
export const FREE_CREDIT_USED_CODE = 'FREE_CREDIT_USED';

/**
 * The words a run fails with when a Free account's credit is used. Like
 * OUT_OF_CREDIT, one constant the UI finds in a run's error -- here to put
 * "Add your own key or Copilot" and "See plans" beside it. Never Top up: Free
 * cannot buy credit.
 */
export const FREE_CREDIT_USED =
  'Your free credit is used. Keep going free with your own provider key or GitHub Copilot, or pick a plan.';

/** `error_code`s on a 402 that mean "this account is out of money". */
export const OUT_OF_CREDIT_CODES: ReadonlySet<string> = new Set(['INSUFFICIENT_ALLOWANCE']);

/** A run's error is the Free-credit-used one. */
export function isFreeCreditUsed(error: string | null | undefined): boolean {
  return typeof error === 'string' && error.includes(FREE_CREDIT_USED);
}

/**
 * Whether a Gateway refusal is "this Free account's credit is used": a 402
 * with `error_code: FREE_CREDIT_USED` in the body. The code, not the prose,
 * which the Gateway is free to reword.
 */
export function isFreeCreditUsedRefusal(status: number, errorCode: string | null | undefined): boolean {
  return status === 402 && errorCode === FREE_CREDIT_USED_CODE;
}

/**
 * Whether a Gateway refusal is "this account is out of money", from what the
 * response carries -- not from its prose, which the Gateway is free to reword.
 *
 *   402                                 a refusal to spend
 *   no `error_code`                     a client budget or a key's cap has one
 *                                       (CLIENT_BUDGET_EXHAUSTED and the like),
 *                                       and topping up does not lift those; so
 *                                       does Free's FREE_CREDIT_USED (above)
 *   x-lobstack-quota-meter: spend       the dollar meter, not a request count
 *   no weekly-credit header             a Gateway from before pricing v2 sends
 *                                       it on Free, which cannot top up; v2
 *                                       sends FREE_CREDIT_USED instead
 *   meter-state not "unreadable"        that 402 is a fault on the Gateway's
 *                                       side, and money would not fix it
 */
export function isOutOfCreditRefusal(
  status: number,
  headers: { get(name: string): string | null },
  errorCode: string | null | undefined,
): boolean {
  if (status !== 402) return false;
  /*
   * The Gateway now names the out-of-money refusals outright, and a named one
   * is the answer whatever the headers say. Before this, ANY error_code meant
   * "not out of credit", so a 402 INSUFFICIENT_ALLOWANCE lost its Top up
   * button. FREE_CREDIT_USED is NOT in the list on purpose: it is its own
   * refusal (`isFreeCreditUsedRefusal`), whose way on is your own key,
   * Copilot or a plan -- a Free account cannot buy credit, so a Top up button
   * there would be a button that fails.
   */
  if (errorCode) return OUT_OF_CREDIT_CODES.has(errorCode);
  if (headers.get('x-lobstack-quota-meter') !== 'spend') return false;
  if (headers.get('x-lobstack-quota-meter-state') === 'unreadable') return false;
  if (headers.get('x-lobstack-quota-weekly-credit-usd') !== null) return false;
  return true;
}
