import { describe, expect, it } from 'vitest';
import { DomainPolicy } from './policy.js';

/**
 * The policy is the one part of this package that has to be right even when
 * everything else is wrong, so it is tested on its own, without a browser.
 */
describe('DomainPolicy', () => {
  it('denies everything when nothing is configured, and says how to fix it', () => {
    const policy = new DomainPolicy('');
    expect(policy.isEmpty).toBe(true);

    const decision = policy.allows('https://example.com/');
    expect(decision.ok).toBe(false);
    expect(decision.reason).toMatch(/no allowed domains configured/i);
    expect(decision.reason).toMatch(/--allow=/);
  });

  it('allows a configured domain and its subdomains', () => {
    const policy = new DomainPolicy('example.com, *.internal.corp');

    expect(policy.allows('https://example.com/path').ok).toBe(true);
    expect(policy.allows('https://www.example.com/').ok).toBe(true);
    expect(policy.allows('https://deep.sub.example.com/').ok).toBe(true);
    expect(policy.allows('https://wiki.internal.corp/').ok).toBe(true);
    expect(policy.allows('https://internal.corp/').ok).toBe(true);
  });

  it('names the refused domain, so the model can report which one it needs', () => {
    const policy = new DomainPolicy('example.com');
    const decision = policy.allows('https://evil.test/steal');

    expect(decision.ok).toBe(false);
    expect(decision.reason).toContain('evil.test');
    expect(decision.reason).toContain('example.com');
  });

  it('does not match a domain that merely ends with the pattern', () => {
    // The classic allowlist leak: `example.com` must not permit
    // `notexample.com`, which an attacker can register in an afternoon.
    const policy = new DomainPolicy('example.com');
    expect(policy.allows('https://notexample.com/').ok).toBe(false);
    expect(policy.allows('https://example.com.evil.test/').ok).toBe(false);
  });

  it('treats --allow=* as permission for any host', () => {
    const policy = new DomainPolicy('*');
    expect(policy.allowAll).toBe(true);
    expect(policy.allows('https://anything.test/').ok).toBe(true);
    expect(policy.describe()).toMatch(/any domain/);
  });

  it('refuses non-web schemes even under --allow=*', () => {
    // file: would hand any page the user's disk; data: and javascript: are how
    // a host allowlist gets bypassed. Neither is ever what a task needs.
    const policy = new DomainPolicy('*');
    for (const url of ['file:///etc/passwd', 'data:text/html,<b>x', 'javascript:alert(1)']) {
      const decision = policy.allows(url);
      expect(decision.ok, url).toBe(false);
      expect(decision.reason).toMatch(/only opens http and https/i);
    }
  });

  it('accepts hosts written as URLs, with ports and wildcards', () => {
    const policy = new DomainPolicy('https://app.example.com:8443/login, *.cdn.test');
    expect(policy.patterns).toEqual(['app.example.com', 'cdn.test']);
    expect(policy.allows('https://app.example.com/anything').ok).toBe(true);
    expect(policy.allows('https://assets.cdn.test/').ok).toBe(true);
  });

  it('permits about:blank, because that is the tab Chromium opens by itself', () => {
    const policy = new DomainPolicy('example.com');
    expect(policy.allows('about:blank').ok).toBe(true);
    expect(policy.allows('about:settings').ok).toBe(false);
  });

  it('refuses anything that is not a URL at all', () => {
    const policy = new DomainPolicy('*');
    expect(policy.allows('not a url').ok).toBe(false);
  });
});
