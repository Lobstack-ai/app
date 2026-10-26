import { describe, expect, it } from 'vitest';
import { parseLoginSite, siteMatchesPage, subdomainsRefusal, type LoginSite } from './loginSite.js';

const site = (raw: string): LoginSite => {
  const p = parseLoginSite(raw);
  if (!p.ok) throw new Error(p.reason);
  return p.site;
};

describe('saving a site', () => {
  it('takes a bare host, or a pasted sign-in address, as the https origin', () => {
    expect(parseLoginSite('Trader.Tradovate.com')).toEqual({ ok: true, site: { scheme: 'https', host: 'trader.tradovate.com', port: '' }, label: 'trader.tradovate.com' });
    expect(parseLoginSite('https://trader.tradovate.com/welcome?next=/x#y')).toMatchObject({ ok: true, label: 'trader.tradovate.com' });
    expect(parseLoginSite('https://example.com:8443/login')).toMatchObject({ ok: true, label: 'https://example.com:8443' });
  });

  it('refuses plain http, except an IP or a local name typed that way', () => {
    expect(parseLoginSite('http://example.com')).toMatchObject({ ok: false, reason: expect.stringMatching(/https:\/\/example\.com/) });
    expect(parseLoginSite('http://127.0.0.1:4321/login')).toMatchObject({ ok: true, label: 'http://127.0.0.1:4321' });
    expect(parseLoginSite('http://localhost:3000')).toMatchObject({ ok: true, label: 'http://localhost:3000' });
  });

  it('refuses what is not a site', () => {
    expect(parseLoginSite('')).toMatchObject({ ok: false });
    expect(parseLoginSite('intranet')).toMatchObject({ ok: false });
    expect(parseLoginSite('ftp://example.com')).toMatchObject({ ok: false });
    expect(parseLoginSite('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(parseLoginSite('https://me:pw@example.com')).toMatchObject({ ok: false, reason: expect.stringMatching(/user name and password/) });
  });

  it('never offers "also its subdomains" for an IP, a local name or a shared suffix', () => {
    expect(subdomainsRefusal(site('tradovate.com'))).toBeNull();
    expect(subdomainsRefusal(site('https://10.0.0.1'))).not.toBeNull();
    expect(subdomainsRefusal(site('http://localhost:3000'))).not.toBeNull();
    expect(subdomainsRefusal(site('co.uk'))).not.toBeNull();
    expect(subdomainsRefusal(site('github.io'))).not.toBeNull();
  });
});

describe('typing a login only into its own site (the anti-phishing rule)', () => {
  const trader = site('trader.tradovate.com');

  it('matches the exact host', () => {
    expect(siteMatchesPage(trader, false, 'https://trader.tradovate.com/login')).toEqual({ ok: true, host: 'trader.tradovate.com' });
    expect(siteMatchesPage(trader, false, 'https://TRADER.tradovate.com./login').ok).toBe(true);
  });

  it('refuses another host, with a sentence that names both', () => {
    const m = siteMatchesPage(trader, false, 'https://evil.example/login');
    expect(m.ok).toBe(false);
    if (!m.ok) {
      expect(m.reason).toMatch(/evil\.example/);
      expect(m.reason).toMatch(/trader\.tradovate\.com/);
    }
    for (const url of [
      'https://tradovate.com/login',
      'https://evil.trader.tradovate.com/login',
      'https://trader.tradovate.com.evil.example/login',
      'https://xtrader.tradovate.com/login',
    ]) {
      expect(siteMatchesPage(trader, false, url).ok, url).toBe(false);
    }
  });

  it('with "also its subdomains", matches the host and anything under it, and nothing else', () => {
    const root = site('tradovate.com');
    expect(siteMatchesPage(root, true, 'https://trader.tradovate.com/').ok).toBe(true);
    expect(siteMatchesPage(root, true, 'https://a.b.tradovate.com/').ok).toBe(true);
    expect(siteMatchesPage(root, true, 'https://tradovate.com/').ok).toBe(true);
    expect(siteMatchesPage(root, true, 'https://eviltradovate.com/').ok).toBe(false);
    expect(siteMatchesPage(root, true, 'https://tradovate.com.evil.example/').ok).toBe(false);
    expect(siteMatchesPage(root, false, 'https://trader.tradovate.com/').ok).toBe(false);
  });

  it('refuses an unencrypted page for an https login, and a different port', () => {
    expect(siteMatchesPage(trader, false, 'http://trader.tradovate.com/login')).toMatchObject({ ok: false, reason: expect.stringMatching(/not encrypted/) });
    expect(siteMatchesPage(trader, false, 'https://trader.tradovate.com:8443/login').ok).toBe(false);
    expect(siteMatchesPage(trader, false, 'about:blank').ok).toBe(false);
    expect(siteMatchesPage(trader, false, 'not a url').ok).toBe(false);
  });

  it('an IP is matched only by the exact origin it was saved as, never by a name or another port', () => {
    const local = site('http://127.0.0.1:4321');
    expect(siteMatchesPage(local, false, 'http://127.0.0.1:4321/login').ok).toBe(true);
    expect(siteMatchesPage(local, true, 'http://127.0.0.1:4322/login').ok).toBe(false);
    expect(siteMatchesPage(local, false, 'http://localhost:4321/login').ok).toBe(false);
    expect(siteMatchesPage(local, false, 'https://127.0.0.1:4321/login').ok).toBe(false);
    // An https name never matches a page on a bare IP.
    expect(siteMatchesPage(trader, true, 'https://203.0.113.9/login').ok).toBe(false);
  });
});
