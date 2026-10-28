/**
 * Where a saved card or bank account may be filled: the checkout rule.
 *
 * A payment fill (server/src/checkoutTools.ts) is approved for ONE page host,
 * read from the page by this browser when the approval card was built -- not
 * from anything the agent said. When the fill happens, the page's address is
 * checked again, here, against that host, and again before each field, since
 * typing can move a page. Any difference refuses the fill.
 *
 * THE RULES (stricter than a login's, loginSite.ts)
 *
 *   - https only, always. No loopback or IP exception: nobody checks out on
 *     a router page, and an address with no name is not a merchant.
 *   - The host and port must be exactly the approved ones. No "also its
 *     subdomains": `pay.shop.example` is not `shop.example`, and the person
 *     approved the one they were shown.
 *   - A card's own fields may also sit in a payment processor's frame on
 *     that page (Stripe, Braintree, Adyen), and only those frames: the
 *     processor is not the merchant, but its frame on the merchant's page is
 *     where the merchant asks for the card.
 *
 * Pure: no Node, no DOM, so the tests run it directly.
 */

import { isIpOrLocal } from './loginSite.js';

export type CheckoutHost = { ok: true; host: string; page: string } | { ok: false; host: string; reason: string };

/** The page's host as the approval card shows it: `shop.example`, or `shop.example:8443`. */
export function checkoutHostOf(pageUrl: string): CheckoutHost {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return { ok: false, host: '', reason: 'This page has no web address, so nothing can be filled on it.' };
  }
  const name = url.hostname.toLowerCase().replace(/\.$/, '');
  const host = `${name}${url.port ? `:${url.port}` : ''}`;
  if (url.protocol !== 'https:') {
    return { ok: false, host, reason: `This page (${host || pageUrl}) is not encrypted. Card and bank details are only filled on an https page.` };
  }
  if (!name || isIpOrLocal(name) || !name.includes('.')) {
    return { ok: false, host, reason: `This page is at ${host}, which is not a site's name. Card and bank details are only filled on a named https site.` };
  }
  if (url.username || url.password) return { ok: false, host, reason: 'This page’s address carries a user name or password, so nothing is filled on it.' };
  return { ok: true, host, page: `https://${host}${url.pathname}${url.search}` };
}

/**
 * Whether the page at `pageUrl` is the host the person approved. `reason` is
 * the sentence the agent reads.
 */
export function checkoutMatches(approvedHost: string, pageUrl: string, approvedPage?: string): CheckoutHost {
  const page = checkoutHostOf(pageUrl);
  if (!page.ok) return page;
  const approved = String(approvedHost ?? '').trim().toLowerCase();
  if (!approved) return { ok: false, host: page.host, reason: 'No checkout page was approved, so nothing was filled.' };
  if (page.host !== approved) {
    return {
      ok: false,
      host: page.host,
      reason:
        `Refused: this page is on ${page.host}, and the person approved filling on ${approved}. Nothing was filled. ` +
        'If the checkout moved, call fill_payment again on the new page so the person can see where it is.',
    };
  }
  /*
   * The page too, not only the host: on a platform many sellers share
   * another path -- or another query (PayPal's `?token=EC-...`) -- on the
   * same host is somebody else's checkout. The whole address must be the
   * approved one; only the fragment may change.
   */
  if (approvedPage !== undefined && page.page !== approvedPage) {
    return {
      ok: false,
      host: page.host,
      reason:
        `Refused: this is ${page.page}, and the person approved filling on ${approvedPage}. Nothing was filled. ` +
        'If the checkout moved, call fill_payment again on the new page so the person can see it.',
    };
  }
  return page;
}

/** The two totals are the same amount (or neither page showed one). Written out here: this package does not import core. */
export function sameTotal(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  const num = (s: string): number | null => {
    const m = /(\d[\d,.\s]*)/.exec(s);
    if (!m) return null;
    let t = m[1]!.replace(/\s/g, '');
    if (/,\d{2}$/.test(t) && !/\.\d{2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };
  const x = num(a);
  const y = num(b);
  return x !== null && y !== null ? Math.abs(x - y) < 0.005 : a.trim() === b.trim();
}

/** Payment processors whose frames on a checkout page hold the card fields. */
export const PAYMENT_FRAME_HOSTS: readonly string[] = [
  'js.stripe.com',
  'checkout.stripe.com',
  'm.stripe.network',
  'assets.braintreegateway.com',
  'payments.braintree-api.com',
  'checkoutshopper-live.adyen.com',
  'checkoutshopper-test.adyen.com',
  'secure.checkout.com',
  'pay.datatrans.com',
];

export function isPaymentFrame(frameUrl: string): boolean {
  try {
    const u = new URL(frameUrl);
    return u.protocol === 'https:' && !u.port && PAYMENT_FRAME_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* The total on the page                                               */
/* ------------------------------------------------------------------ */

const MONEY = /(?:(?:US|CA|AU|NZ|HK|S)?[$€£¥₹]|USD|EUR|GBP|CAD|AUD|JPY|CHF|SEK|NOK|DKK|INR)\s?\d[\d,.\s]*\d|\d[\d,.]*\d?\s?(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|SEK|NOK|DKK|INR|€|£)/g;
const TOTAL_LABEL = /\b(?:grand\s+total|order\s+total|total\s+due|amount\s+due|total\s+to\s+pay|you\s+pay|to\s+pay|pay\s+now|total)\b/i;
const NOT_TOTAL = /\b(?:sub\s*-?\s*total|total\s+savings|you\s+save|discount|items?\s+total)\b/i;

function amountIn(line: string): string | null {
  const found = line.match(MONEY);
  if (!found?.length) return null;
  return found[found.length - 1]!.replace(/\s+/g, ' ').trim();
}

/**
 * The amount a checkout page says it will charge, read from its text, or null.
 * The last "Total" line wins (a grand total sits below the subtotal and the
 * shipping); "Subtotal" and "You save" never count. A label on a line of its
 * own takes the amount on the next line, as a two-column summary renders.
 */
export function readCheckoutTotal(text: string): string | null {
  const lines = String(text ?? '')
    .split(/\n+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 2000);
  let found: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!TOTAL_LABEL.test(line) || NOT_TOTAL.test(line)) continue;
    const here = amountIn(line) ?? (lines[i + 1] && !TOTAL_LABEL.test(lines[i + 1]!) ? amountIn(lines[i + 1]!) : null);
    if (here) found = here;
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* What is sent to the browser                                         */
/* ------------------------------------------------------------------ */

/**
 * A card or bank account to fill, sent by the daemon down the live socket
 * (`fillpay`). Flows one way: nothing this browser sends back contains it.
 */
export interface LivePayment {
  /** The approved page host, from the approval card the person said yes to. */
  host: string;
  /** The approved page: origin, path and query. */
  page: string;
  /** The total the page showed on the approval card (null: none was found). The fill refuses if it changed. */
  amount: string | null;
  card?: { number: string; cardholder: string; postcode: string; expMonth: number; expYear: number; cvc?: string | null };
  bank?: { holder: string; routing: string; account: string; iban: string; swift: string };
}

/** What `inspect` reports about the page, for the approval card. Never a value. */
export interface CheckoutInspection {
  ok: boolean;
  host: string;
  /** Origin, path and query. '' when nothing can be filled here. */
  page: string;
  /** Why nothing could be filled here, when `ok` is false. */
  reason: string | null;
  /** The page's total, or null. */
  amount: string | null;
  /** The page has a security code box. */
  needsCvc: boolean;
  /** Which kinds of field the page has: card number, routing, account... */
  fields: string[];
}
