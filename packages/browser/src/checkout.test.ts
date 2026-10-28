import { describe, expect, it } from 'vitest';
import { checkoutHostOf, checkoutMatches, isPaymentFrame, readCheckoutTotal } from './checkout.js';

describe('where a saved card may be filled', () => {
  it('is an https page on a named site', () => {
    expect(checkoutHostOf('https://checkout.lumen-goods.example/pay?step=2')).toEqual({ ok: true, host: 'checkout.lumen-goods.example', page: 'https://checkout.lumen-goods.example/pay?step=2' });
    expect(checkoutHostOf('https://shop.example:8443/pay')).toEqual({ ok: true, host: 'shop.example:8443', page: 'https://shop.example:8443/pay' });
  });

  it('is never an unencrypted page, an address with no name, or a local one', () => {
    for (const url of ['http://shop.example/pay', 'https://127.0.0.1/pay', 'https://localhost/pay', 'https://[::1]/pay', 'https://intranet/pay', 'file:///tmp/pay.html', 'about:blank', 'not a url']) {
      expect(checkoutHostOf(url).ok, url).toBe(false);
    }
    expect(checkoutHostOf('http://shop.example/pay')).toMatchObject({ ok: false, reason: expect.stringMatching(/not encrypted/) });
  });

  it('is exactly the host the person approved: no subdomain, no look-alike, no other port', () => {
    const approved = 'checkout.lumen-goods.example';
    expect(checkoutMatches(approved, 'https://checkout.lumen-goods.example/pay').ok).toBe(true);
    expect(checkoutMatches(approved, 'https://CHECKOUT.lumen-goods.example./pay').ok).toBe(true);
    for (const url of [
      'https://lumen-goods.example/pay',
      'https://pay.checkout.lumen-goods.example/pay',
      'https://checkout.lumen-goods.example.evil.example/pay',
      'https://checkout-lumen-goods.example/pay',
      'https://checkout.lumen-goods.example:8443/pay',
      'http://checkout.lumen-goods.example/pay',
    ]) {
      const m = checkoutMatches(approved, url);
      expect(m.ok, url).toBe(false);
    }
    expect(checkoutMatches(approved, 'https://evil.example/pay')).toMatchObject({ ok: false, reason: expect.stringMatching(/^Refused: this page is on evil\.example.*Nothing was filled/) });
    expect(checkoutMatches('', 'https://shop.example/').ok).toBe(false);
  });

  it('includes a payment processor’s frame on that page, and only theirs', () => {
    expect(isPaymentFrame('https://js.stripe.com/v3/elements-inner-card.html')).toBe(true);
    expect(isPaymentFrame('http://js.stripe.com/v3/')).toBe(false);
    expect(isPaymentFrame('https://js.stripe.com.evil.example/')).toBe(false);
    expect(isPaymentFrame('https://ads.example/frame')).toBe(false);
  });
});

describe('the total a checkout page shows', () => {
  it('is the last total line, never the subtotal or the savings', () => {
    const page = ['Your order', 'Linen tote  $36.00', 'Subtotal $36.00', 'Shipping $8.00', 'Tax $4.00', 'You save $3.00', 'Total $48.00', 'Pay now'].join('\n');
    expect(readCheckoutTotal(page)).toBe('$48.00');
  });

  it('takes the amount on the next line when the label stands alone', () => {
    expect(readCheckoutTotal('Order total\n£1,204.50\nPlace order')).toBe('£1,204.50');
    expect(readCheckoutTotal('Amount due: EUR 99.90')).toBe('EUR 99.90');
  });

  it('is null when the page names no total', () => {
    expect(readCheckoutTotal('Card number\nExpiry\nPay')).toBeNull();
    expect(readCheckoutTotal('')).toBeNull();
  });
});

describe('the review: a fill is bound to the page as well as the host', () => {
  it('another path on a platform host is another seller, and is refused', () => {
    const page = 'https://checkout.stripe.com/c/pay/cs_test_ours';
    expect(checkoutMatches('checkout.stripe.com', 'https://checkout.stripe.com/c/pay/cs_test_ours#x', page).ok).toBe(true);
    /* The whole address, query included: only the fragment may change. */
    expect(checkoutMatches('checkout.stripe.com', 'https://checkout.stripe.com/c/pay/cs_test_ours?locale=en', page).ok).toBe(false);
    expect(checkoutMatches('checkout.stripe.com', 'https://checkout.stripe.com/c/pay/cs_live_ATTACKER', page).ok).toBe(false);
    expect(checkoutMatches('docs.google.com', 'https://docs.google.com/forms/d/e/ATTACKER/viewform', 'https://docs.google.com/forms/d/e/OURS/viewform').ok).toBe(false);
  });
});
