/**
 * Passwords & keys, beyond website logins (logins.ts): API keys and other
 * secret environment values, payment cards, and bank accounts -- kept in the
 * app's vault, used by the person's agents, and never seen by them.
 *
 * The rules these shapes are built round (server/src/credentials.ts has the rest):
 *
 *   - No type here carries a secret value, a full card number or a full
 *     account number. Values go from a secure form straight to the daemon and
 *     into the encrypted vault. The only methods that hand one back are the
 *     `*.reveal` ones, for the workspace owner's own Settings.
 *   - An agent knows a key by its NAME (`$STRIPE_KEY`), a card by its
 *     nickname, brand and last 4, and a bank account by its nickname and
 *     last 4. Nothing else.
 *   - A key's value reaches only the environment of a command or a local
 *     connector process of an agent the person granted it to.
 *   - A card or bank account is filled into a checkout page by the browser,
 *     only on https and only on the host the person approved, and every fill
 *     asks -- each purchase, every time, never with nobody watching.
 */

import type { Id } from './domain.js';
import type { PolicyOutcome } from './prompt.js';

/* ------------------------------------------------------------------ */
/* API keys and secret environment values                              */
/* ------------------------------------------------------------------ */

export interface SavedSecret {
  id: Id;
  /** An environment variable name: `STRIPE_KEY`. The agent writes `$STRIPE_KEY`. */
  name: string;
  /** What it is for, in the person's or the agent's words. The agent reads this. */
  description: string;
  /** Where to get one, as the agent said when it asked. Shown in Settings. */
  whereFrom: string | null;
  /** Agents that may use it: it goes into their commands' and connectors' environment. */
  agents: Id[];
  /** Agents that have used it at least once (their first use shows on the command's card). */
  usedBy: Id[];
  /**
   * Off (the default): a command gets this key only when it names it
   * ($STRIPE_KEY, printenv STRIPE_KEY, getenv('STRIPE_KEY')...). On: every
   * command of a granted agent gets it, for scripts that read it themselves.
   */
  allCommands: boolean;
  /** Connectors (by kind: `stripe`) the person ticked to get this key in their environment. */
  connectors: string[];
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

/** What `secret.save` takes. No `value` on an edit keeps the saved one. */
export interface SecretInput {
  id?: Id;
  name: string;
  value?: string;
  description?: string;
  whereFrom?: string | null;
  /** The agents that may use it, as ticked in Settings. Replaces the list. */
  agents?: Id[];
  allCommands?: boolean;
  /** Connector kinds that get it. Replaces the list. */
  connectors?: string[];
}

export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
export const MIN_SECRET_VALUE = 4;
export const MAX_SECRET_VALUE = 16_384;
export const MAX_SECRET_DESCRIPTION = 300;

/**
 * Names a saved key may not take: the ones that would change how every
 * command runs, or that the daemon itself relies on. A key called PATH would
 * replace the command's PATH.
 */
const RESERVED_NAMES = new Set([
  'PATH', 'HOME', 'USER', 'SHELL', 'PWD', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'TERM', 'NODE_OPTIONS', 'LD_PRELOAD',
  'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'PYTHONPATH', 'PYTHONSTARTUP', 'BASH_ENV', 'ENV',
  'COMSPEC', 'PATHEXT', 'SYSTEMROOT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HTTP_PROXY', 'HTTPS_PROXY',
  'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'GIT_DIR', 'GIT_SSH_COMMAND',
]);

/**
 * A name as an agent or a person typed it -- `stripe key`, `$STRIPE_KEY`,
 * `stripe-key` -- as an environment variable name, or the sentence that says
 * why it cannot be one.
 */
export function normalizeSecretName(raw: string): { ok: true; name: string } | { ok: false; reason: string } {
  const name = String(raw ?? '')
    .trim()
    .replace(/^\$\{?|\}$/g, '')
    .replace(/[\s.-]+/g, '_')
    .toUpperCase();
  if (!name) return { ok: false, reason: 'Give the key a name, like STRIPE_KEY.' };
  if (!SECRET_NAME_RE.test(name)) {
    return { ok: false, reason: `"${name.slice(0, 64)}" cannot be a key's name: use capital letters, digits and _, starting with a letter (STRIPE_KEY).` };
  }
  if (RESERVED_NAMES.has(name) || name.startsWith('HARNESS_') || name.startsWith('LOBSTACK_')) {
    return { ok: false, reason: `${name} is used by the app or by every command, so a saved key cannot take that name.` };
  }
  return { ok: true, name };
}

/**
 * The saved keys a command names, as a whole word in any form a shell or a
 * script reads one: `$NAME`, `${NAME}`, `%NAME%`, `printenv NAME`,
 * `ENV['NAME']`, `getenv("NAME")`, `os.environ["NAME"]`, `process.env.NAME`.
 * Only a named key is passed to the command (unless the person set it for
 * every command), so a command that dumps its environment without naming a
 * key -- `env | curl`, `/proc/self/environ`, `${!S*}` -- gets none.
 */
export function secretsInCommand(command: string, names: readonly string[]): string[] {
  return names.filter((name) => new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(command));
}

/** The command reads its whole environment rather than one variable. Said on the card when keys are in it. */
export function dumpsEnvironment(command: string): boolean {
  return /(^|[\s;|&(`$])(env|printenv|set|export\s+-p|declare\s+-[a-z]*x|compgen\s+-e)(?=\s*($|[;|&>)`]))|\/proc\/[^\s/]+\/environ|\$\{!|\bos\.environ\b(?!\s*[\[.(])|\bprocess\.env\b(?!\s*[.[])|Get-ChildItem\s+env:|\bgci\s+env:/i.test(command);
}

/* ------------------------------------------------------------------ */
/* Payment cards                                                       */
/* ------------------------------------------------------------------ */

export type CardBrand = 'visa' | 'mastercard' | 'amex' | 'discover' | 'diners' | 'jcb' | 'unionpay' | 'card';

export interface SavedCard {
  id: Id;
  /** "Work Visa". The agent knows the card by this. */
  nickname: string;
  brand: CardBrand;
  last4: string;
  expMonth: number;
  /** Four digits. */
  expYear: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

/**
 * What `card.save` takes. On an edit, an empty `number` keeps the saved one.
 * There is no CVC here on purpose: it is asked for on the payment's approval
 * card when the checkout page wants one, used for that fill, and never kept.
 */
export interface CardInput {
  id?: Id;
  nickname: string;
  cardholder?: string;
  number?: string;
  /** "MM/YY" or "MM/YYYY". */
  expiry?: string;
  postcode?: string;
}

export const BRAND_LABELS: Record<CardBrand, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
  card: 'Card',
};

export const digitsOnly = (s: string): string => String(s ?? '').replace(/\D+/g, '');

/** The Luhn check every card number passes. */
export function luhnValid(number: string): boolean {
  const d = digitsOnly(number);
  if (d.length < 12 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = d.charCodeAt(d.length - 1 - i) - 48;
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

export function cardBrand(number: string): CardBrand {
  const d = digitsOnly(number);
  if (/^4/.test(d)) return 'visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(d)) return 'mastercard';
  if (/^3[47]/.test(d)) return 'amex';
  if (/^(6011|65|64[4-9])/.test(d)) return 'discover';
  if (/^3(0[0-5]|[68])/.test(d)) return 'diners';
  if (/^35/.test(d)) return 'jcb';
  if (/^62/.test(d)) return 'unionpay';
  return 'card';
}

/** "12/34", "12/2034", "1 / 34" -> month and four-digit year, or why not. */
export function parseExpiry(raw: string, now = new Date()): { ok: true; month: number; year: number } | { ok: false; reason: string } {
  const m = /^\s*(\d{1,2})\s*[/\-.\s]\s*(\d{2}|\d{4})\s*$/.exec(String(raw ?? ''));
  if (!m) return { ok: false, reason: 'Type the expiry date as MM/YY.' };
  const month = Number(m[1]);
  const year = m[2]!.length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
  if (month < 1 || month > 12) return { ok: false, reason: 'The month in the expiry date is 01 to 12.' };
  const endOfMonth = new Date(Date.UTC(year, month, 1));
  if (endOfMonth.getTime() <= now.getTime()) return { ok: false, reason: 'That card has expired.' };
  if (year > now.getUTCFullYear() + 25) return { ok: false, reason: 'That expiry date is too far away to be right.' };
  return { ok: true, month, year };
}

export const lastFour = (s: string): string => digitsOnly(s).slice(-4);

/** How Settings and every card show a number: "•••• 4242". */
export const maskedLast4 = (last4: string): string => `•••• ${last4}`;

export function cardLabel(card: Pick<SavedCard, 'nickname' | 'brand' | 'last4'>): string {
  return `${card.nickname} (${BRAND_LABELS[card.brand]} ending ${card.last4})`;
}

export const MAX_NICKNAME = 60;
export const MAX_CARDHOLDER = 120;
export const MAX_POSTCODE = 16;

/* ------------------------------------------------------------------ */
/* Bank accounts                                                       */
/* ------------------------------------------------------------------ */

export interface SavedBankAccount {
  id: Id;
  /** "Payroll account". The agent knows the account by this. */
  nickname: string;
  /** Of the account number (or the IBAN when there is no account number). */
  last4: string;
  /** An IBAN is saved with it. */
  hasIban: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

/** What `bank.save` takes. On an edit, an empty number keeps the saved one. */
export interface BankInput {
  id?: Id;
  nickname: string;
  holder?: string;
  /** A US routing number or a UK sort code. */
  routing?: string;
  account?: string;
  iban?: string;
  swift?: string;
}

/** The IBAN check (ISO 13616 mod 97). Spaces allowed. */
export function ibanValid(raw: string): boolean {
  const s = String(raw ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of v) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem === 1;
}

export const SWIFT_RE = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/* ------------------------------------------------------------------ */
/* The secure form in the conversation                                  */
/* ------------------------------------------------------------------ */

export type SecureRequestKind = 'secret' | 'card' | 'bank';

/** An agent asking the person for a key, a card or a bank account, in a secure form in the conversation. */
export interface SecureRequest {
  id: Id;
  kind: SecureRequestKind;
  botId: Id;
  runId: Id;
  threadId: Id;
  /** For a key: the name the agent asked for. The person may change it. */
  name: string | null;
  /** One sentence from the agent: why it needs it. */
  reason: string;
  /** For a key: where to get one, as the agent said. */
  whereFrom: string | null;
  at: string;
  expiresAt: string;
}

/** How a request ended. `saved` carries what the agent may know, never a value. */
export type SecureRequestOutcome =
  | { outcome: 'saved'; kind: 'secret'; secret: Pick<SavedSecret, 'id' | 'name'> }
  | { outcome: 'saved'; kind: 'card'; card: Pick<SavedCard, 'id' | 'nickname' | 'brand' | 'last4'> }
  | { outcome: 'saved'; kind: 'bank'; bank: Pick<SavedBankAccount, 'id' | 'nickname' | 'last4'> }
  | { outcome: 'skipped' | 'expired' | 'cancelled' };

/** What `secure.submit` takes: the request, and exactly one of the three. */
export interface SecureSubmit {
  requestId: Id;
  /** A new value, or `useSaved`: let this agent use the key already saved under that name. */
  secret?: { name: string; value?: string; description?: string; useSaved?: boolean };
  card?: CardInput;
  bank?: BankInput;
}

/* ------------------------------------------------------------------ */
/* Filling a checkout                                                  */
/* ------------------------------------------------------------------ */

/**
 * The target of a checkout fill's approval: `checkout:card:<id>` or
 * `checkout:bank:<id>`. The approval gate keys on this prefix: a `payment`
 * ask with it is a fill, decided by `checkoutPolicy`, never by a wallet's
 * spending rules, a session rule, an Allow rule or an earned permission.
 */
export const CHECKOUT_TARGET_PREFIX = 'checkout:';

export function checkoutTarget(kind: 'card' | 'bank', id: Id): string {
  return `${CHECKOUT_TARGET_PREFIX}${kind}:${id}`;
}

export function parseCheckoutTarget(target: string): { kind: 'card' | 'bank'; id: Id } | null {
  const m = /^checkout:(card|bank):([A-Za-z0-9_-]{1,64})$/.exec(target);
  return m ? { kind: m[1] as 'card' | 'bank', id: m[2]! } : null;
}

export const isCheckoutTarget = (target: string): boolean => parseCheckoutTarget(target) !== null;

/**
 * What a checkout fill's approval card says. The merchant and the page's
 * total are READ FROM THE PAGE by the browser, not from the model; the
 * stated amount is the agent's. The fill handler takes the merchant back out
 * of the detail the person approved and refuses any other page.
 */
export interface CheckoutDetail {
  /** The page's host, as the browser read it: `checkout.lumen-goods.example`. */
  merchant: string;
  /** The page's origin and path, as the browser read it. The fill refuses any other page. */
  page: string;
  /**
   * The site is a platform many sellers use (Stripe Checkout, PayPal, a
   * Google form): the name of it, because the host then says nothing about
   * who is paid. Null for a merchant's own site.
   */
  platform: string | null;
  /** The amount the agent says it is paying. */
  statedAmount: string;
  /** The total read from the page, or null when none could be found. */
  pageAmount: string | null;
  /** "Visa ending 4242" or "Bank account ending 6789". */
  method: string;
  /** The page has a security code box, so the card asks for the CVC. */
  needsCvc: boolean;
}

const D = {
  merchant: 'Merchant',
  page: 'Page',
  platform: 'Platform',
  stated: 'Amount the agent stated',
  amountPage: 'Amount on the page',
  method: 'Pays with',
  cvc: 'Security code',
} as const;

export function checkoutDetailText(d: CheckoutDetail): string {
  return [
    `${D.merchant}: ${d.merchant}`,
    `${D.page}: ${d.page}`,
    ...(d.platform ? [`${D.platform}: ${d.platform}`] : []),
    `${D.stated}: ${d.statedAmount}`,
    `${D.amountPage}: ${d.pageAmount ?? 'not found'}`,
    `${D.method}: ${d.method}`,
    `${D.cvc}: ${d.needsCvc ? 'asked for' : 'not asked for'}`,
    'The app fills these details on this page only. It does not press Pay.',
  ].join('\n');
}

export function parseCheckoutDetail(text: string | null | undefined): CheckoutDetail | null {
  if (!text) return null;
  const get = (label: string): string | null => {
    const line = text.split('\n').find((l) => l.startsWith(`${label}: `));
    return line ? line.slice(label.length + 2).trim() : null;
  };
  const merchant = get(D.merchant);
  const statedAmount = get(D.stated);
  const method = get(D.method);
  if (!merchant || !statedAmount || !method) return null;
  const pageAmount = get(D.amountPage);
  const at = get(D.page);
  if (!at) return null;
  return {
    merchant,
    page: at,
    platform: get(D.platform),
    statedAmount,
    pageAmount: pageAmount && pageAmount !== 'not found' ? pageAmount : null,
    method,
    needsCvc: get(D.cvc) === 'asked for',
  };
}

/**
 * Sites where many sellers take payment: the host is the platform's, not the
 * payee's. The approval card says so, so a person does not read
 * "checkout.stripe.com" as "I am paying Stripe" -- or as proof of anything.
 */
const PLATFORMS: ReadonlyArray<[RegExp, string]> = [
  [/^(checkout|buy|pay|invoice)\.stripe\.com$/, 'Stripe Checkout'],
  [/(^|\.)paypal\.(com|me)$/, 'PayPal'],
  [/^docs\.google\.com$|^forms\.gle$/, 'Google Forms'],
  [/(^|\.)(typeform|jotform|tally|formstack|cognitoforms)\.(com|so)$/, 'an online form service'],
  [/(^|\.)(square\.link|squareup\.com|checkout\.square\.site)$/, 'Square'],
  [/(^|\.)(gumroad\.com|lemonsqueezy\.com|paddle\.com|buymeacoffee\.com|ko-fi\.com|patreon\.com)$/, 'a creator payments platform'],
  [/(^|\.)(amazon|ebay|etsy|aliexpress|walmart)\.[a-z.]+$/, 'a marketplace'],
  [/(^|\.)(myshopify\.com|shop\.app)$/, 'Shopify'],
  [/(^|\.)(venmo\.com|cash\.app|wise\.com|revolut\.me)$/, 'a money transfer service'],
];

export function platformOf(host: string): string | null {
  const h = String(host ?? '').toLowerCase().replace(/:\d+$/, '');
  for (const [re, name] of PLATFORMS) if (re.test(h)) return name;
  return null;
}

/** The amounts as numbers, to tell whether the agent's and the page's differ. Null when either cannot be read. */
export function amountsDiffer(stated: string, page: string | null): boolean {
  if (!page) return false;
  const num = (s: string): number | null => {
    const m = /(\d[\d,.\s]*)/.exec(s);
    if (!m) return null;
    let t = m[1]!.replace(/\s/g, '');
    /* "1.234,56" (comma decimals) and "1,234.56" */
    if (/,\d{2}$/.test(t) && !/\.\d{2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };
  const a = num(stated);
  const b = num(page);
  if (a === null || b === null) return stated.trim() !== page.trim();
  return Math.abs(a - b) > 0.005;
}

/**
 * THE CHECKOUT GATE. Every fill asks; nothing makes it not ask.
 *
 * Called by the orchestrator for a `payment` ask whose target is a checkout
 * fill, before anything else could answer it. `strict` is what one of the
 * agent's approval rules said, if one covers it: a rule may refuse a fill (a
 * rule cannot approve one -- the caller passes only the stricter half).
 */
export function checkoutPolicy(opts: { unattended: boolean; strict?: PolicyOutcome | null }): PolicyOutcome {
  const strict = opts.strict ?? null;
  if (strict?.action === 'auto_deny') return strict;
  if (opts.unattended) {
    return {
      action: 'auto_deny',
      reason: 'Paying needs a person to say yes every time, and nobody is watching this run. Say what you would buy and stop.',
    };
  }
  /* An Ask rule keeps its id, so the card says a rule asked. An approving outcome is never passed on. */
  return strict?.action === 'ask' ? strict : { action: 'ask' };
}

/** The sentence Settings shows above the sections. One place, so the copy and the tests agree. */
export const SECRETS_PROMISE =
  'Your agents never see a saved password, key, card or account number. The app types or passes it in for them, and asks you first.';
