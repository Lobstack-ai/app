/**
 * Node-side text tidying and the never-return-secrets rules.
 *
 * Two things live here. The first is boring: collapsing the whitespace soup
 * that falls out of a DOM walk into something a model can read cheaply, and
 * capping it so one enormous page cannot eat a context window.
 *
 * The second is not boring. A browser that holds live sessions must not become
 * a way to read those sessions back out. There is no tool in this package that
 * returns cookies, localStorage or a password field's value, and the checks
 * below are the belt to that design's braces: even if a value reaches Node, it
 * is masked before it reaches a tool result.
 */

/**
 * Field names that suggest a value nobody should see in a transcript.
 *
 * Must stay in step with the copy inside `pageDescribeElements`, which cannot
 * import this because it is serialised into the page.
 */
export const SECRET_FIELD_RE =
  /pass(word|phrase|code)?|secret|token|otp|mfa|2fa|auth|credential|session|cookie|cvv|cvc|\bpin\b|\bssn\b|(^|[^a-z])(api[-_ ]?)?key([^a-z]|$)/i;

/**
 * A payment field, by its name, id, placeholder, autocomplete or label: card
 * number, expiry, security code, bank account, routing or IBAN. A bot never
 * types into one (session.ts); the person does.
 */
export const PAYMENT_FIELD_RE =
  /cc-(number|exp|csc|name|type)|card.?(number|no\b|num)|credit.?card|debit.?card|\bexpir|security.?code|\biban\b|routing.?(number|no)|account.?(number|no\b)|sort.?code|\bbic\b|swift/i;

/** Thirteen to nineteen digits (spaces and dashes allowed) that pass the Luhn check. */
export function looksLikeCardNumber(text: string): boolean {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** A card number anywhere in the text: "my card is 4242 4242 4242 4242" as well as the bare number. */
export function containsCardNumber(text: string): boolean {
  for (const m of text.matchAll(/\d(?:[ -]?\d){12,18}/g)) if (looksLikeCardNumber(m[0])) return true;
  return false;
}

/** What a withheld value is shown as. One string, so it is greppable. */
export const WITHHELD = '«withheld»';

export function looksSecret(...fragments: Array<string | null | undefined>): boolean {
  return SECRET_FIELD_RE.test(fragments.filter(Boolean).join(' '));
}

/**
 * Turn a raw DOM text dump into readable lines.
 *
 * Runs of spaces become one space, runs of blank lines become one blank line,
 * and every line is trimmed. Paragraph structure survives; the indentation of
 * the underlying HTML does not, which is the point.
 */
export function collapseWhitespace(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0\u200b\u2000-\u200a]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface Truncated {
  text: string;
  truncated: boolean;
}

/**
 * Cap the text and say so.
 *
 * Silent truncation is worse than useless: a model that does not know it is
 * reading half a page will confidently report that the thing it was looking
 * for is not there. The suffix is part of the contract.
 */
export function truncate(text: string, maxChars: number): Truncated {
  if (text.length <= maxChars) return { text, truncated: false };
  const head = text.slice(0, maxChars);
  // Prefer to cut at a line boundary if one is close, so we do not end
  // mid-word for the sake of a few characters.
  const lastBreak = head.lastIndexOf('\n');
  const body = lastBreak > maxChars - 200 ? head.slice(0, lastBreak) : head;
  return {
    text:
      `${body}\n\n[truncated: showing the first ${body.length.toLocaleString('en-US')} of ` +
      `${text.length.toLocaleString('en-US')} characters. Use browser_read with a CSS ` +
      `selector to read one part of the page instead.]`,
    truncated: true,
  };
}

/**
 * Mask anything that reads like a credential before it goes into a result.
 *
 * Deliberately crude: this is a last line of defence, not the mechanism. The
 * mechanism is not reading the value in the first place.
 */
export function maskValue(fieldFingerprint: string, value: string | null): string | null {
  if (value === null) return null;
  if (looksSecret(fieldFingerprint)) return WITHHELD;
  return value;
}
