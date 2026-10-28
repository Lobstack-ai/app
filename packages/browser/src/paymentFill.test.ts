import { connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DomainPolicy } from './policy.js';
import { BrowserSession } from './session.js';
import { LiveChannel } from './live.js';
import type { CheckoutInspection, LivePayment } from './checkout.js';

/*
 * SAVED CARDS AND BANK ACCOUNTS IN A REAL CHROMIUM.
 *
 * The checkout pages are served by Playwright's router at made-up https
 * addresses on `.example`, so the page's address is a real https URL with no
 * certificate to fake. The daemon's half is a plain socket client, as for
 * logins (loginFill.test.ts): `inspect`, then `fillpay`.
 *
 * Every number here is a standard test value: the 4242 test card, a test
 * routing number.
 */

const MERCHANT = 'checkout.lumen-goods.example';
const CARD = { number: '4242424242424242', cardholder: 'Jane Example', postcode: '94107', expMonth: 12, expYear: 2034, cvc: '987' };
const BANK = { holder: 'Jane Example', routing: '110000000', account: '000123456789', iban: '', swift: '' };

const CHECKOUT = `<!doctype html><html><head><title>Checkout</title></head><body>
  <h1>Lumen Goods</h1>
  <p>Linen tote $36.00</p><p>Subtotal $36.00</p><p>Shipping $8.00</p><p>Tax $4.00</p><p>Total $48.00</p>
  <form id="f" onsubmit="document.title='SUBMITTED'; return false;">
    <label>Name on card <input name="ccname" autocomplete="cc-name"></label>
    <label>Card number <input name="cardnumber" autocomplete="cc-number" inputmode="numeric"></label>
    <label>Expiry (MM / YY) <input name="exp" autocomplete="cc-exp" placeholder="MM / YY"></label>
    <label>CVC <input name="cvc" autocomplete="cc-csc"></label>
    <label>ZIP <input name="zip" autocomplete="postal-code"></label>
    <button type="submit">Pay $48.00</button>
  </form></body></html>`;

/* Card fields in a payment processor's frame, the way hosted fields are. */
const FRAMED = `<!doctype html><html><head><title>Checkout</title></head><body>
  <p>Order total</p><p>$19.99</p>
  <iframe src="https://js.stripe.com/v3/elements-inner-card.html" width="500" height="200"></iframe>
  <iframe src="https://ads.lumen-goods-partner.example/frame" width="300" height="100"></iframe>
</body></html>`;
const STRIPE_FRAME = `<!doctype html><html><body>
  <input name="cardnumber" autocomplete="cc-number"><input name="exp-date" autocomplete="cc-exp"><input name="cvc" autocomplete="cc-csc">
</body></html>`;
/* A processor's frame inside somebody else's frame: never filled. */
const NESTED = `<!doctype html><html><head><title>Checkout</title></head><body><p>Total $5.00</p>
  <iframe src="https://ads.lumen-goods-partner.example/wrapper" width="500" height="250"></iframe></body></html>`;
const AD_WRAPPER = `<!doctype html><html><body><iframe src="https://js.stripe.com/v3/elements-inner-card.html" width="480" height="200"></iframe></body></html>`;
/* A careless confirmation page: it prints the number back, grouped and with no-break spaces. */
const ECHO = `<!doctype html><html><head><title>Thanks</title></head><body><p id="echo">Charged to 4242\u00a04242\u00a04242\u00a04242 · acct 0001-2345-6789</p></body></html>`;
const AD_FRAME = `<!doctype html><html><body><input name="cardnumber" placeholder="Card number"></body></html>`;

const PAYROLL = `<!doctype html><html><head><title>Direct deposit</title></head><body><form>
  <label>Account holder <input name="holder"></label>
  <label>Routing number <input name="routing"></label>
  <label>Account number <input name="account_number"></label>
  <label>Confirm account number <input name="account_confirm"></label>
  <button type="submit">Save</button></form></body></html>`;

const dirs: string[] = [];
const channels: LiveChannel[] = [];
afterAll(async () => {
  for (const c of channels) await c.stop();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function open(): Promise<BrowserSession> {
  const dir = mkdtempSync(join(tmpdir(), 'pay-fill-'));
  dirs.push(dir);
  const s = new BrowserSession({ userDataDir: dir, policy: new DomainPolicy('*'), headless: true, navigationTimeoutMs: 20_000, canShowWindow: () => false });
  await s.navigate('about:blank');
  const routes: Record<string, string> = {
    [`https://${MERCHANT}/pay`]: CHECKOUT,
    [`https://${MERCHANT}/framed`]: FRAMED,
    'https://js.stripe.com/v3/elements-inner-card.html': STRIPE_FRAME,
    'https://ads.lumen-goods-partner.example/frame': AD_FRAME,
    'https://payroll.northwind.example/deposit': PAYROLL,
    'https://evil.example/pay': CHECKOUT,
    'http://checkout.lumen-goods.example/pay': CHECKOUT,
    [`https://${MERCHANT}/other-seller`]: CHECKOUT,
    [`https://${MERCHANT}/pricier`]: CHECKOUT.replace('Total $48.00', 'Total $480.00'),
    [`https://${MERCHANT}/nested`]: NESTED,
    'https://ads.lumen-goods-partner.example/wrapper': AD_WRAPPER,
    [`https://${MERCHANT}/echo`]: ECHO,
    [`https://${MERCHANT}/pay#review`]: CHECKOUT,
    [`https://${MERCHANT}/thanks`]: ECHO,
  };
  await s.activePage()!.context().route('**/*', (route) => {
    const body = routes[route.request().url()];
    return body ? route.fulfill({ status: 200, contentType: 'text/html', body }) : route.fulfill({ status: 404, body: '' });
  });
  return s;
}

/** The daemon's side: hello with the token, one message, one answer. */
async function over<T>(s: BrowserSession, msg: Record<string, unknown>, answer: string): Promise<T & { raw: string }> {
  const path = join(tmpdir(), `pf-${Date.now()}-${Math.random().toString(36).slice(2)}.sock`);
  const live = new LiveChannel(s, path, 'test-token');
  channels.push(live);
  await live.start();
  return new Promise((resolve, reject) => {
    const sock = connect(path);
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (c: string) => {
      buf += c;
      for (const line of buf.split('\n')) {
        if (!line) continue;
        try {
          const m = JSON.parse(line) as T & { type: string };
          if (m.type === answer) {
            sock.destroy();
            resolve({ ...m, raw: buf });
          }
        } catch {
          /* partial */
        }
      }
    });
    sock.on('error', reject);
    sock.write(`${JSON.stringify({ type: 'hello', token: 'test-token' })}\n`);
    sock.write(`${JSON.stringify({ id: 'x1', ...msg })}\n`);
  });
}

const inspect = (s: BrowserSession) => over<{ inspection: CheckoutInspection }>(s, { type: 'inspect' }, 'inspected');
const fill = (s: BrowserSession, payment: LivePayment) => over<{ ok: boolean; text: string; host: string | null }>(s, { type: 'fillpay', payment }, 'payfilled');
const value = (s: BrowserSession, sel: string) => s.activePage()!.locator(sel).inputValue();

describe('filling a saved card', () => {
  it('reads the checkout for the card, fills on the approved host, never submits, and no read tool says the number', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      const { inspection } = await inspect(s);
      expect(inspection).toMatchObject({ ok: true, host: MERCHANT, amount: '$48.00', needsCvc: true });
      expect(inspection.fields).toEqual(expect.arrayContaining(['cardNumber', 'cardExp', 'cardCvc', 'postcode', 'cardName']));

      const filled = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      expect(filled.ok).toBe(true);
      expect(filled.text).toMatch(/^Filled card number, name on the card, expiry, security code, postcode on checkout\.lumen-goods\.example\. Nothing was submitted\./);
      expect(filled.raw).not.toContain(CARD.number);
      expect(await value(s, 'input[name=cardnumber]')).toBe(CARD.number);
      expect(await value(s, 'input[name=exp]')).toBe('12/34');
      expect(await value(s, 'input[name=cvc]')).toBe('987');
      /* The fill does not press Pay. */
      expect(await s.activePage()!.title()).toBe('Checkout');

      const reads = [await s.read(), await s.current(), await s.find('*')].map((o) => s.mask(o).text);
      for (const r of reads) {
        expect(r).not.toContain(CARD.number);
        expect(r).not.toContain('4242 4242');
      }
      /* A screenshot paints over the filled boxes: its pixels do not depend on the number in them. */
      const page = s.activePage()!;
      await page.mouse.click(1, 1);
      const shot = (await s.screenshot()).image!.data;
      await page.locator('input[name=cardnumber]').evaluate((el) => ((el as HTMLInputElement).value = '5555555555554444'));
      expect((await s.screenshot()).image!.data).toBe(shot);
      /* ...and the comparison can fail: a box nobody filled is drawn as it is. */
      await page.locator('h1').evaluate((el) => (el.textContent = 'Changed'));
      expect((await s.screenshot()).image!.data).not.toBe(shot);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('refuses another host and an unencrypted page, and fills nothing', async () => {
    const s = await open();
    try {
      await s.navigate('https://evil.example/pay');
      const elsewhere = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      expect(elsewhere.ok).toBe(false);
      expect(elsewhere.text).toMatch(/^Refused: this page is on evil\.example, and the person approved filling on checkout\.lumen-goods\.example/);
      expect(await value(s, 'input[name=cardnumber]')).toBe('');

      await s.navigate(`http://${MERCHANT}/pay`);
      const plain = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      expect(plain.ok).toBe(false);
      expect(plain.text).toMatch(/not encrypted/);
      expect(await value(s, 'input[name=cardnumber]')).toBe('');
      const { inspection } = await inspect(s);
      expect(inspection.ok).toBe(false);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('fills a payment processor’s frame on the page, never any other frame', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/framed`);
      const page = s.activePage()!;
      await page.waitForLoadState('load');
      const { inspection } = await inspect(s);
      expect(inspection).toMatchObject({ ok: true, amount: '$19.99' });
      const filled = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/framed`, amount: '$19.99', card: { ...CARD, cvc: null } });
      expect(filled.ok).toBe(true);
      expect(filled.text).toMatch(/The security code box was left empty/);
      const stripe = page.frames().find((f) => f.url().startsWith('https://js.stripe.com'))!;
      const ad = page.frames().find((f) => f.url().includes('partner'))!;
      expect(await stripe.locator('input[name=cardnumber]').inputValue()).toBe(CARD.number);
      expect(await ad.locator('input[name=cardnumber]').inputValue()).toBe('');
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe('filling a saved bank account', () => {
  it('fills the account form, twice where it asks twice, and submits nothing', async () => {
    const s = await open();
    try {
      await s.navigate('https://payroll.northwind.example/deposit');
      const filled = await fill(s, { host: 'payroll.northwind.example', page: 'https://payroll.northwind.example/deposit', amount: null, bank: BANK });
      expect(filled.ok).toBe(true);
      expect(filled.raw).not.toContain(BANK.account);
      expect(await value(s, 'input[name=routing]')).toBe(BANK.routing);
      expect(await value(s, 'input[name=account_number]')).toBe(BANK.account);
      expect(await value(s, 'input[name=account_confirm]')).toBe(BANK.account);
      expect(await value(s, 'input[name=holder]')).toBe(BANK.holder);
      const all = s.mask(await s.find('*')).text;
      expect(all).not.toContain(BANK.account);
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe('the review: a fill is bound to the page, the total, and the checkout’s own frames', () => {
  it('refuses another path on the approved host, and a total that changed since the card', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/other-seller`);
      const path = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      expect(path.ok).toBe(false);
      expect(path.text).toMatch(/^Refused: this is https:\/\/checkout\.lumen-goods\.example\/other-seller/);
      expect(await value(s, 'input[name=cardnumber]')).toBe('');

      await s.navigate(`https://${MERCHANT}/pricier`);
      const pricier = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pricier`, amount: '$48.00', card: CARD });
      expect(pricier.ok).toBe(false);
      expect(pricier.text).toMatch(/total is now \$480\.00/);
      expect(await value(s, 'input[name=cardnumber]')).toBe('');
    } finally {
      await s.close();
    }
  }, 60_000);

  it('never fills a processor frame that is not the checkout page’s own child', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/nested`);
      await s.activePage()!.waitForLoadState('load');
      await s.activePage()!.waitForTimeout(300);
      const out = await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/nested`, amount: '$5.00', card: CARD });
      expect(out.ok).toBe(false);
      const stripe = s.activePage()!.frames().find((f) => f.url().startsWith('https://js.stripe.com'))!;
      expect(await stripe.locator('input[name=cardnumber]').inputValue()).toBe('');
    } finally {
      await s.close();
    }
  }, 60_000);

  it('a page that prints a filled number back, grouped or with no-break spaces, reads as withheld', async () => {
    const s = await open();
    try {
      await s.navigate('https://payroll.northwind.example/deposit');
      await fill(s, { host: 'payroll.northwind.example', page: 'https://payroll.northwind.example/deposit', amount: null, bank: BANK });
      await s.navigate(`https://${MERCHANT}/pay`);
      await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      await s.navigate(`https://${MERCHANT}/echo`);
      const read = s.mask(await s.read()).text;
      expect(read).not.toMatch(/4242.4242/);
      expect(read).not.toContain('0001-2345-6789');
      expect(s.maskText('IBAN DE89 3704 0044 0532 0130 00')).toContain('DE89 3704'); // never filled here: not masked
      /* The element that shows it is painted over in a screenshot. */
      expect(s.secretFieldMasks(s.activePage()!).length).toBeGreaterThan(1);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('holds the agent’s own page actions while a payment card waits, and lets go', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      const held = await over<{ ok: boolean }>(s, { type: 'hold', on: true }, 'held');
      expect(held.ok).toBe(true);
      const nav = await s.navigate('https://evil.example/pay');
      expect(nav.isError).toBe(true);
      expect(nav.text).toMatch(/waiting for the person to approve/);
      expect(s.activePage()!.url()).toBe(`https://${MERCHANT}/pay`);
      await over(s, { type: 'hold', on: false }, 'held');
      expect((await s.navigate('https://evil.example/pay')).isError).toBeFalsy();
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe('review 3: the filled page lasts until its document goes', () => {
  const check = (s: BrowserSession) => over<{ open: boolean | null }>(s, { type: 'filledcheck' }, 'filledstate');

  it('a fragment or a same-document change keeps it; a real navigation ends it', async () => {
    const s = await open();
    try {
      expect((await check(s)).open).toBe(false);
      await s.navigate(`https://${MERCHANT}/pay`);
      await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      expect((await check(s)).open).toBe(true);
      /* Same document: a fragment, a history entry pushed by the page. */
      await s.activePage()!.evaluate(() => {
        location.hash = 'review';
        history.pushState({}, '', '/pay?step=confirm');
      });
      expect((await check(s)).open).toBe(true);
      /* Another tab opened and closed leaves it as it was. */
      await s.newTab(`https://${MERCHANT}/thanks`);
      await s.closeTab(1);
      expect((await check(s)).open).toBe(true);
      /* A new document in that tab: gone. */
      await s.navigate(`https://${MERCHANT}/thanks`);
      expect((await check(s)).open).toBe(false);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('closing the filled tab ends it', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      await s.activePage()!.close();
      expect((await check(s)).open).toBe(false);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('4: holds are per card: letting go of one leaves the other', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      await over(s, { type: 'hold', on: true, hold: 'h1' }, 'held');
      await over(s, { type: 'hold', on: true, hold: 'h2' }, 'held');
      await over(s, { type: 'hold', on: false, hold: 'h2' }, 'held');
      expect((await s.navigate('https://evil.example/pay')).isError).toBe(true);
      await over(s, { type: 'hold', on: false, hold: 'h1' }, 'held');
      expect((await s.navigate('https://evil.example/pay')).isError).toBeFalsy();
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe('review 4: the filled page is tracked from the browser’s events, never from the page', () => {
  const check = (s: BrowserSession) => over<{ open: boolean | null }>(s, { type: 'filledcheck' }, 'filledstate');
  const cardVal = (s: BrowserSession) => s.activePage()!.evaluate(() => (document.querySelector('input[name=cardnumber]') as HTMLInputElement | null)?.value ?? null);

  it('ZZA: a page script deleting any mark does not end it', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      await s.activePage()!.evaluate(() => {
        delete (window as unknown as { __lobstackFilled?: unknown }).__lobstackFilled;
      });
      expect((await check(s)).open).toBe(true);
      expect(await cardVal(s)).toContain('4242');
    } finally {
      await s.close();
    }
  }, 60_000);

  it('ZZB: a page that traps a property before the fill does not end it either', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      await s.activePage()!.evaluate(() => {
        Object.defineProperty(window, '__lobstackFilled', { get: () => undefined, set: () => undefined, configurable: false });
      });
      await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      expect((await check(s)).open).toBe(true);
      expect(await cardVal(s)).toContain('4242');
    } finally {
      await s.close();
    }
  }, 60_000);

  it('ZZC: navigating away ends it; coming back is a new, empty document', async () => {
    const s = await open();
    try {
      await s.navigate(`https://${MERCHANT}/pay`);
      await fill(s, { host: MERCHANT, page: `https://${MERCHANT}/pay`, amount: '$48.00', card: CARD });
      await s.navigate(`https://${MERCHANT}/thanks`);
      expect((await check(s)).open).toBe(false);
      await s.back();
      /* Coming back is a new document: the boxes are empty (autocomplete=off keeps the browser from restoring them), and the rule is not needed. */
      expect(await cardVal(s)).toBe('');
      expect((await check(s)).open).toBe(false);
    } finally {
      await s.close();
    }
  }, 60_000);
});
