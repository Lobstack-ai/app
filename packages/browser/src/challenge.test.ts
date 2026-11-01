import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectChallenge, humanCheckReason, humanCheckSkipped } from './challenge.js';

/*
 * Challenge detection on saved pages. The two lists matter equally: a check
 * missed is a bot reading "Just a moment..." as the answer, and a page
 * mistaken for one interrupts a person for nothing.
 */
const page = (name: string): string => readFileSync(new URL(`./__fixtures__/challenges/${name}`, import.meta.url), 'utf8');

describe('detectChallenge', () => {
  it.each([
    ['cloudflare-just-a-moment.html', 'https://clutch.co/profile/thoughtbot', 'cloudflare'],
    ['cloudflare-security-verification.html', 'https://clutch.co/profile/thoughtbot', 'cloudflare'],
    ['ddg-anomaly.html', 'https://html.duckduckgo.com/html/?q=x', 'duckduckgo'],
    ['recaptcha-wall.html', 'https://example.org/search', 'recaptcha'],
  ])('recognises %s', (file, url, kind) => {
    const found = detectChallenge({ html: page(file), url, status: 200 });
    expect(found).not.toBeNull();
    expect(found!.kind).toBe(kind);
    expect(found!.host).toBe(new URL(url).hostname);
  });

  it.each(['article-about-captcha.html', 'contact-form-turnstile.html', 'plain-article.html', 'ddg-results.html'])(
    'leaves an ordinary page alone: %s',
    (file) => {
      expect(detectChallenge({ html: page(file), url: 'https://example.com/', status: 200 })).toBeNull();
    },
  );

  it('reads the cf-mitigated header whatever the body says', () => {
    expect(detectChallenge({ html: '<html></html>', url: 'https://a.example/', status: 403, headers: { 'cf-mitigated': 'challenge' } })?.kind).toBe(
      'cloudflare',
    );
  });

  it('a widget counts on a blocked status, not on a full page that answered 200', () => {
    const form = page('contact-form-turnstile.html');
    expect(detectChallenge({ html: form, url: 'https://a.example/', status: 200 })).toBeNull();
    expect(detectChallenge({ html: form, url: 'https://a.example/', status: 403 })?.kind).toBe('turnstile');
  });

  it('a short page with an hCaptcha iframe is a wall', () => {
    const html = '<html><body><p>One moment.</p><iframe src="https://newassets.hcaptcha.com/captcha/v1/abc"></iframe></body></html>';
    expect(detectChallenge({ html, url: 'https://b.example/' })?.kind).toBe('hcaptcha');
  });

  it('says the sentences the brief asks for', () => {
    expect(humanCheckReason('clutch.co')).toBe('clutch.co wants a human check — complete it in the browser here, then Continue.');
    expect(humanCheckSkipped('clutch.co', 'skipped')).toMatch(/^clutch\.co requires a human check; skipped\./);
    expect(humanCheckSkipped('clutch.co', 'unattended')).toMatch(/Nobody is watching this run/);
    expect(humanCheckSkipped('clutch.co', 'timeout')).toMatch(/Do not retry clutch\.co now/);
  });
});

/*
 * Performance counts skipped human checks by these words in a tool result
 * (store/src/repos/metrics.ts). Changing them there and not here would make
 * the count read zero silently.
 */
describe('the words a skipped human check leaves behind', () => {
  it('always contain the phrase Performance counts', () => {
    for (const why of ['skipped', 'timeout', 'unattended', 'unavailable', 'still_blocked', 'recent'] as const) {
      expect(humanCheckSkipped('example.com', why)).toContain('requires a human check; skipped');
    }
  });
});
