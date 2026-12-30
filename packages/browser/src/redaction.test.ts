import { describe, expect, it } from 'vitest';
import { WITHHELD, collapseWhitespace, looksSecret, maskValue, truncate } from './redaction.js';

describe('collapseWhitespace', () => {
  it('turns a DOM text dump into readable lines', () => {
    const raw = '\n\n  Widget   catalogue \n\n\n\n  The blue widget   costs 40.  \n\n';
    expect(collapseWhitespace(raw)).toBe('Widget catalogue\n\nThe blue widget costs 40.');
  });

  it('collapses non-breaking and zero-width spaces too', () => {
    expect(collapseWhitespace('a\u00a0\u200b b')).toBe('a b');
  });
});

describe('truncate', () => {
  it('leaves short text alone', () => {
    expect(truncate('short', 100)).toEqual({ text: 'short', truncated: false });
  });

  it('says it truncated, rather than silently returning half a page', () => {
    // Silent truncation is how a model ends up confidently reporting that
    // something is not on a page it only read a third of.
    const long = 'x'.repeat(5_000);
    const result = truncate(long, 1_000);
    expect(result.truncated).toBe(true);
    expect(result.text).toMatch(/\[truncated: showing the first [\d,]+ of 5,000 characters/);
    expect(result.text).toMatch(/browser_read with a CSS selector/);
  });
});

describe('looksSecret', () => {
  it('recognises the field names worth hiding', () => {
    for (const name of [
      'password',
      'passphrase',
      'user_secret',
      'api_key',
      'apiKey',
      'access token',
      'otp',
      'session',
      'cvv',
      'ssn',
    ]) {
      expect(looksSecret(name), name).toBe(true);
    }
  });

  it('leaves ordinary fields alone', () => {
    for (const name of ['email', 'search query', 'first name', 'monkey', 'quantity', 'street']) {
      expect(looksSecret(name), name).toBe(false);
    }
  });
});

describe('maskValue', () => {
  it('masks by field name, not by looking at the value', () => {
    expect(maskValue('password', 'hunter2')).toBe(WITHHELD);
    expect(maskValue('search', 'hunter2')).toBe('hunter2');
    expect(maskValue('password', null)).toBeNull();
  });
});
