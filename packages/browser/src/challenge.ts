/**
 * Telling a "prove you are a person" page from a page.
 *
 * WE NEVER TRY TO GET PAST ONE. Not by solving it, not by waiting it out with
 * a disguise, not with a solver service. A check is a site saying "a person,
 * please", and the honest answer is to hand it to the person (humanCheck.ts)
 * or to move on to another source. This file only recognises the page.
 *
 * THE COST OF A FALSE POSITIVE is a person interrupted for nothing, and the
 * cost of a false negative is a bot reading "Just a moment..." as the answer.
 * So the markers come in two strengths:
 *
 *   - STRONG markers only appear on a challenge interstitial: Cloudflare's
 *     challenge platform script and options, its "Just a moment..." and
 *     "Performing security verification" pages, DuckDuckGo's anomaly page, a
 *     `cf-mitigated: challenge` header. One is enough.
 *   - WEAK markers also appear on ordinary pages: a contact form with a
 *     Turnstile or reCAPTCHA widget, an article about CAPTCHAs, a login page
 *     with hCaptcha. They count only when the page has almost nothing else on
 *     it -- which is what an interstitial looks like and a real page does not.
 */

export type ChallengeKind = 'cloudflare' | 'duckduckgo' | 'recaptcha' | 'hcaptcha' | 'turnstile' | 'generic';

export interface Challenge {
  kind: ChallengeKind;
  /** The site asking, for the sentence a person reads. */
  host: string;
  /** What gave it away, for logs and tests. Never shown to a model as advice. */
  marker: string;
}

export interface ChallengeInput {
  html: string;
  url: string;
  status?: number | undefined;
  /** Response headers, lower-cased names. */
  headers?: Record<string, string | string[] | undefined> | undefined;
}

/** Below this much readable text, a page with a widget on it is the widget. */
const THIN_PAGE_CHARS = 1_200;

const STRONG: Array<[ChallengeKind, RegExp, string]> = [
  ['cloudflare', /\/cdn-cgi\/challenge-platform\//i, 'challenge-platform script'],
  ['cloudflare', /window\._cf_chl_opt\b|\b_cf_chl_opt\s*=/i, 'cf_chl_opt'],
  ['cloudflare', /<title>\s*just a moment\.{0,3}\s*<\/title>/i, '"Just a moment" title'],
  ['cloudflare', /performing security verification/i, '"Performing security verification"'],
  ['cloudflare', /<title>\s*attention required!?\s*\|\s*cloudflare\s*<\/title>/i, '"Attention Required" title'],
  ['cloudflare', /\bid=["']cf-challenge-|\bclass=["'][^"']*\bcf-challenge\b|\bcf-chl-widget-|\bid=["']challenge-form["'][^>]*cf/i, 'cf-chl markup'],
  ['duckduckgo', /bots use duckduckgo too/i, 'DuckDuckGo anomaly text'],
  ['duckduckgo', /\banomaly-modal__|class=["'](?:[^"']*\s)?anomaly-modal(?:\s[^"']*)?["']|duckduckgo\.com\/anomaly\.js/i, 'DuckDuckGo anomaly page'],
];

const WEAK: Array<[ChallengeKind, RegExp, string]> = [
  ['turnstile', /\bcf-turnstile\b|challenges\.cloudflare\.com\/turnstile/i, 'Turnstile widget'],
  ['recaptcha', /<iframe\b[^>]*\bsrc=["'][^"']*(?:google\.com|recaptcha\.net)\/recaptcha\//i, 'reCAPTCHA iframe'],
  ['recaptcha', /\bclass=["'][^"']*\bg-recaptcha\b/i, 'reCAPTCHA widget'],
  ['hcaptcha', /<iframe\b[^>]*\bsrc=["'][^"']*hcaptcha\.com\//i, 'hCaptcha iframe'],
  ['hcaptcha', /\bclass=["'][^"']*\bh-captcha\b/i, 'hCaptcha widget'],
  ['generic', /verify (?:that )?you are (?:a )?human|are you a robot\??|unusual traffic from your (?:computer )?network/i, 'human-check wording'],
];

function header(headers: ChallengeInput['headers'], name: string): string {
  const v = headers?.[name];
  return (Array.isArray(v) ? v.join(', ') : (v ?? '')).toLowerCase();
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

/** Roughly what a person would read on the page: no markup, scripts or styles. */
export function visibleTextLength(html: string): number {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim().length;
}

/**
 * The challenge on this page, or null for an ordinary page.
 *
 * Headers first: Cloudflare marks a challenge response with
 * `cf-mitigated: challenge` whatever the body says, and a 403/429/503 from
 * Cloudflare with its challenge markup in the body is one too.
 */
export function detectChallenge(input: ChallengeInput): Challenge | null {
  const host = hostOf(input.url);
  const html = input.html ?? '';

  if (header(input.headers, 'cf-mitigated').includes('challenge')) {
    return { kind: 'cloudflare', host, marker: 'cf-mitigated header' };
  }

  for (const [kind, re, marker] of STRONG) {
    if (re.test(html)) return { kind, host, marker };
  }

  const blockedStatus = input.status === 403 || input.status === 429 || input.status === 503;
  const thin = visibleTextLength(html) < THIN_PAGE_CHARS;
  /* A widget on a full page is a form with a CAPTCHA on it, which is the page's business, not a wall. */
  if (thin || blockedStatus) {
    for (const [kind, re, marker] of WEAK) {
      if (re.test(html)) return { kind, host, marker: blockedStatus && !thin ? `${marker} on a ${input.status}` : marker };
    }
  }
  return null;
}

/** The one sentence a person is shown, and the one a bot is told when nobody passed it. */
export function humanCheckReason(host: string): string {
  return `${host} wants a human check — complete it in the browser here, then Continue.`;
}

export function humanCheckSkipped(host: string, why: 'skipped' | 'timeout' | 'unattended' | 'unavailable' | 'still_blocked' | 'recent'): string {
  const tail =
    why === 'unattended'
      ? 'Nobody is watching this run, so it was not asked; a note was left for the person.'
      : why === 'timeout'
        ? 'Nobody completed it in time.'
        : why === 'unavailable'
          ? 'There is no way to ask a person from here.'
          : why === 'still_blocked'
            ? 'The page still showed the check after Continue.'
            : why === 'recent'
              ? 'It was skipped a few minutes ago, so it was not asked again.'
              : 'The person skipped it.';
  return (
    `${host} requires a human check; skipped. ${tail} Do not retry ${host} now: use another source, ` +
    `or a site you already know with web_fetch. Never try to answer the check yourself.`
  );
}
