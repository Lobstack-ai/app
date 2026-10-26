/**
 * Where a saved login may be typed: the anti-phishing rule.
 *
 * A login in the vault (server/src/logins.ts) is saved for ONE site. The
 * agent's browser types it into the current page only when that page is on
 * the saved site -- checked here, in the browser process, against the address
 * the page actually has at the moment of typing, not against anything the
 * agent said. So an agent that was talked onto evil.example cannot have the
 * password typed there: the page is not the site, and nothing is typed.
 *
 * THE RULES
 *
 *   - https only. A site saved as plain http is refused when it is saved,
 *     except a loopback or IP address the person typed with `http://` -- a
 *     router page, a local dev server -- which then matches only itself.
 *   - The scheme, host and port must all be the saved ones.
 *   - "Also its subdomains" widens the host to the saved host's subdomains:
 *     saved `tradovate.com` matches `trader.tradovate.com`; saved
 *     `trader.tradovate.com` does not match `tradovate.com` or
 *     `evil.tradovate.com.example`. It is never offered for an IP address,
 *     for a single-label host, or for a bare public suffix (`co.uk`).
 *
 * Deliberately not "the registrable domain": telling `example.co.uk` from
 * `co.uk` needs the Public Suffix List, and a stale copy of it would be the
 * kind of quiet gap this rule exists to close. The person saves the domain
 * they mean and ticks the box; the rule is then one string comparison.
 *
 * Shared by the daemon (to normalise a site when it is saved, and to check
 * before it sends anything) and this package (the check that counts). Pure:
 * no Node, no DOM, so the tests run it directly.
 */

export interface LoginSite {
  scheme: 'https' | 'http';
  /** Lowercase, punycode, no trailing dot. An IPv6 address keeps its brackets. */
  host: string;
  /** '' for the scheme's default port. */
  port: string;
}

export type ParsedSite = { ok: true; site: LoginSite; label: string } | { ok: false; reason: string };

/** Suffixes under which anyone can register a name: "also its subdomains" is refused on these alone. */
const SHARED_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'ne.jp', 'or.jp',
  'com.br', 'com.cn', 'com.mx', 'co.in', 'co.za', 'com.tr', 'com.sg', 'com.hk', 'co.kr', 'com.ar', 'github.io',
  'vercel.app', 'netlify.app', 'herokuapp.com', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com',
  'blogspot.com', 'appspot.com', 'azurewebsites.net', 'cloudfront.net', 'amazonaws.com', 'fly.dev', 'onrender.com',
]);

/** An IP literal or a loopback name. */
export function isIpOrLocal(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.startsWith('[')) return true;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h);
}

/** The words a person reads for a site: the host for https on its own port, the whole origin otherwise. */
export function siteLabel(site: LoginSite): string {
  if (site.scheme === 'https' && !site.port) return site.host;
  return `${site.scheme}://${site.host}${site.port ? `:${site.port}` : ''}`;
}

/**
 * A site as a person typed or pasted it -- `trader.tradovate.com`,
 * `https://trader.tradovate.com/login?x=1`, `http://127.0.0.1:4321` -- as the
 * origin it names. Paths, queries and fragments are dropped; a user name or
 * password in the address is refused rather than dropped, because it means
 * the thing pasted was not what the person thought.
 */
export function parseLoginSite(raw: string): ParsedSite {
  const text = (raw ?? '').trim();
  if (!text) return { ok: false, reason: 'Say which site this login is for.' };
  if (text.length > 2048) return { ok: false, reason: 'That address is too long to be a site.' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, reason: `"${text.slice(0, 80)}" is not a web address.` };
  }
  if (url.username || url.password) return { ok: false, reason: 'Leave the user name and password out of the address.' };
  const scheme = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : null;
  if (!scheme) return { ok: false, reason: 'A login is for a web site: an https:// address.' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return { ok: false, reason: 'That address has no site in it.' };
  const local = isIpOrLocal(host);
  if (!local && !host.includes('.')) return { ok: false, reason: `"${host}" is not a full site name. Type it as it appears in the address bar.` };
  if (scheme === 'http' && !local) {
    return { ok: false, reason: `${host} would be sent without encryption. Save it as https://${host}.` };
  }
  const site: LoginSite = { scheme, host, port: url.port };
  return { ok: true, site, label: siteLabel(site) };
}

/** Why "also its subdomains" cannot be ticked for this site, or null when it can. */
export function subdomainsRefusal(site: LoginSite): string | null {
  if (isIpOrLocal(site.host)) return 'An IP address or a local name has no subdomains.';
  if (!site.host.includes('.')) return 'That name has no subdomains.';
  if (SHARED_SUFFIXES.has(site.host)) return `Anyone can make a site under ${site.host}, so a login cannot cover all of them.`;
  return null;
}

export type SiteMatch = { ok: true; host: string } | { ok: false; host: string; reason: string };

/**
 * Whether a page at `pageUrl` is the saved site. `reason` is the sentence the
 * agent reads, so it names both addresses and says what to do instead.
 */
export function siteMatchesPage(site: LoginSite, includeSubdomains: boolean, pageUrl: string): SiteMatch {
  const label = siteLabel(site);
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return { ok: false, host: '', reason: `This page has no web address, and the login is saved for ${label}. Open ${label} first.` };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const scheme = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : null;
  const refuse = (why: string): SiteMatch => ({
    ok: false,
    host,
    reason:
      `Refused: ${why} The login is saved for ${label}, and a saved login is only ever typed into its own site. ` +
      `Open ${label}'s sign-in page, then call fill_login again.`,
  });
  if (scheme !== site.scheme) {
    return refuse(scheme === 'http' ? `this page (${host || pageUrl}) is not encrypted.` : `this page is not a web site.`);
  }
  if (url.port !== site.port) return refuse(`this page is on ${host}${url.port ? `:${url.port}` : ''}, a different port.`);
  if (host === site.host) return { ok: true, host };
  if (includeSubdomains && subdomainsRefusal(site) === null && host.endsWith(`.${site.host}`)) return { ok: true, host };
  return refuse(`this page is on ${host}.`);
}
