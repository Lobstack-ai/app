import { describe, expect, it } from 'vitest';
import { PICKER_SCRIPT, nonceOnlyScripts, withPicker } from './framePicker.js';

describe('the point-and-ask picker', () => {
  it('goes after a doctype, never before it, and before everything the page brought', () => {
    const page = '<!DOCTYPE html><html><head><script>alert(1)</script></head><body>x</body></html>';
    const out = withPicker(page, 'abcdefgh12345678');
    expect(out.startsWith('<!DOCTYPE html><script nonce="abcdefgh12345678">')).toBe(true);
    expect(out.indexOf('lob-picker')).toBeLessThan(out.indexOf('alert(1)'));
    expect(withPicker('<p>x</p>', 'abcdefgh12345678').startsWith('<script nonce="abcdefgh12345678">')).toBe(true);
  });

  it('refuses a nonce that could break out of the attribute', () => {
    expect(() => withPicker('<p>x</p>', '"><script>')).toThrow();
    expect(() => nonceOnlyScripts("default-src 'none'", 'a b')).toThrow();
  });

  /*
   * The page's own scripts stay off while the picker runs: the only script
   * source left is the nonce. 'unsafe-inline' beside a nonce is ignored by
   * browsers, so it must not be there at all rather than be relied on.
   */
  it('keeps every other rule of the policy and allows only the nonce', () => {
    const policy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'";
    const out = nonceOnlyScripts(policy, 'abcdefgh12345678');
    expect(out).toBe("sandbox allow-scripts; default-src 'none'; connect-src 'none'; script-src 'nonce-abcdefgh12345678'");
    expect(out).not.toContain('unsafe-inline');
  });

  it('only talks to its parent, and only listens to its parent', () => {
    expect(PICKER_SCRIPT).toContain("parent.postMessage(m, '*')");
    expect(PICKER_SCRIPT).toContain('if (e.source !== parent) return;');
    // Plain script text, parseable on its own.
    expect(() => new Function(PICKER_SCRIPT)).not.toThrow();
  });
});
