import { describe, expect, it } from 'vitest';
import { BrowserSession } from './session.js';
import { checkoutHostOf, checkoutMatches, isPaymentFrame } from './checkout.js';

/*
 * The 2026-10-27 security review's browser findings, kept as regressions:
 * each asserted the leak; each now asserts the safe behaviour.
 */

type Inner = { vaultSecrets: Set<string>; loosePatterns: Map<string, RegExp>; rememberNumber: (v: string) => void };

function bare(): BrowserSession {
  const s = Object.create(BrowserSession.prototype) as BrowserSession;
  const inner = s as unknown as Inner;
  inner.vaultSecrets = new Set();
  inner.loosePatterns = new Map();
  for (const v of ['4242424242424242', '000123456789', 'DE89370400440532013000']) inner.rememberNumber.call(s, v);
  return s;
}

describe('review: a filled number is masked however the page writes it', () => {
  it('spaced, no-break-spaced, dotted, dashed or grouped', () => {
    const s = bare();
    for (const t of ['Card 4242 4242 4242 4242', 'Card 4242 4242 4242 4242', 'Card 4242.4242.4242.4242', 'Card 4242  4242  4242  4242']) {
      expect(s.maskText(t), t).not.toMatch(/4242.{0,2}4242/);
    }
    expect(s.maskText('IBAN DE89 3704 0044 0532 0130 00')).not.toContain('3704');
    /* Groups on separate lines (a card-preview widget's innerText), and spaced dashes. */
    expect(s.maskText('4242\n4242\n4242\n4242')).not.toContain('4242\n4242');
    expect(s.maskText('4242 - 4242 - 4242 - 4242')).not.toContain('4242 - 4242');
    expect(s.maskText('acct ••••6789 / 0001 2345 6789')).not.toContain('0001 2345 6789');
    /* Not a different number that shares digits. */
    expect(s.maskText('order 4242 4242 4242 4243')).toContain('4243');
  });
});

describe('review: a fill is bound to the approved page, not just the host', () => {
  it('another seller’s path on a platform host is refused', () => {
    expect(checkoutMatches('checkout.stripe.com', 'https://checkout.stripe.com/c/pay/cs_live_ATTACKER', 'https://checkout.stripe.com/c/pay/cs_test_ours').ok).toBe(false);
    expect(checkoutMatches('docs.google.com', 'https://docs.google.com/forms/d/e/ATTACKER/viewform', 'https://docs.google.com/forms/d/e/OURS/viewform').ok).toBe(false);
    /* The query too: PayPal's token names whose checkout it is. */
    const ours = checkoutHostOf('https://www.paypal.com/checkoutnow?token=EC-OURS');
    expect(ours.ok && checkoutMatches('www.paypal.com', 'https://www.paypal.com/checkoutnow?token=EC-ATTACKER', ours.page).ok).toBe(false);
    expect(ours.ok && checkoutMatches('www.paypal.com', 'https://www.paypal.com/checkoutnow?token=EC-OURS#review', ours.page).ok).toBe(true);
    /* A processor's frame is still recognised; whether it is the page's own child is checked at fill time (paymentFill.test.ts). */
    expect(isPaymentFrame('https://js.stripe.com/v3/elements-inner-card.html')).toBe(true);
  });
});
