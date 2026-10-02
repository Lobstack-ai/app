import { describe, expect, it } from 'vitest';
import { checkBrowserInput, closesOrEscapes } from './rpcBrowser.js';

/*
 * The person's input on a bot's browser (B3), checked before it reaches the
 * side door: what is accepted, in what form it travels, and what is refused
 * with which words.
 */

const refused = (e: unknown): string => {
  try {
    checkBrowserInput(e);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error(`accepted ${JSON.stringify(e)}`);
};

describe('the person’s input', () => {
  it('takes every kind in the contract, in one normal form', () => {
    expect(checkBrowserInput({ kind: 'click', x: 10, y: 20 })).toEqual({ kind: 'click', x: 10, y: 20, button: 'left', clicks: 1 });
    expect(checkBrowserInput({ kind: 'click', x: 1, y: 2, button: 'right', clicks: 2, modifiers: ['Shift', 'Control', 'Shift'] })).toEqual({
      kind: 'click', x: 1, y: 2, button: 'right', clicks: 2, modifiers: ['Control', 'Shift'],
    });
    expect(checkBrowserInput({ kind: 'key', key: 'Enter' })).toEqual({ kind: 'key', key: 'Enter' });
    expect(checkBrowserInput({ kind: 'key', key: 'a', modifiers: ['Control'] })).toEqual({ kind: 'key', key: 'a', modifiers: ['Control'] });
    // Playwright's own chord form arrives as the same thing.
    expect(checkBrowserInput({ kind: 'key', key: 'Control+Shift+z' })).toEqual({ kind: 'key', key: 'z', modifiers: ['Control', 'Shift'] });
    expect(checkBrowserInput({ kind: 'key', key: 'Shift++' })).toEqual({ kind: 'key', key: '+', modifiers: ['Shift'] });
    expect(checkBrowserInput({ kind: 'key', key: '+' })).toEqual({ kind: 'key', key: '+' });
    expect(checkBrowserInput({ kind: 'key', key: 'F5' })).toEqual({ kind: 'key', key: 'F5' });
    expect(checkBrowserInput({ kind: 'type', text: 'hi' })).toEqual({ kind: 'type', text: 'hi' });
    expect(checkBrowserInput({ kind: 'paste', text: 'x'.repeat(2000) })).toMatchObject({ kind: 'paste' });
    expect(checkBrowserInput({ kind: 'scroll', dy: 120 })).toEqual({ kind: 'scroll', dy: 120 });
    expect(checkBrowserInput({ kind: 'scroll', dy: 0, dx: -40 })).toEqual({ kind: 'scroll', dy: 0, dx: -40 });
    expect(checkBrowserInput({ kind: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, extra: 1 })).toEqual({ kind: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
    expect(checkBrowserInput({ kind: 'history', action: 'forward' })).toEqual({ kind: 'history', action: 'forward' });
  });

  it('opens http and https only, and reads a bare host as https', () => {
    expect(checkBrowserInput({ kind: 'navigate', url: 'example.com/a b' })).toEqual({ kind: 'navigate', url: 'https://example.com/a%20b' });
    expect(checkBrowserInput({ kind: 'navigate', url: 'http://intranet.local:8080/x' })).toEqual({ kind: 'navigate', url: 'http://intranet.local:8080/x' });
    expect(checkBrowserInput({ kind: 'navigate', url: 'localhost:3000/app' })).toEqual({ kind: 'navigate', url: 'https://localhost:3000/app' });
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', 'data:text/html,hi', 'about:blank', 'ftp://x.test/']) {
      expect(refused({ kind: 'navigate', url })).toBe('Only http and https addresses open from here.');
    }
    expect(refused({ kind: 'navigate', url: '' })).toBe('That address is empty or too long.');
    expect(refused({ kind: 'navigate', url: `https://x.test/${'a'.repeat(2100)}` })).toBe('That address is empty or too long.');
  });

  it('refuses keys that close the browser or reach the computer, in either form', () => {
    const closes = 'That key closes the browser or reaches the computer, so it is not sent.';
    expect(refused({ kind: 'key', key: 'Control+Alt+Delete' })).toBe(closes);
    expect(refused({ kind: 'key', key: 'Delete', modifiers: ['Alt', 'Control'] })).toBe(closes);
    for (const key of ['Control+W', 'Control+w', 'Meta+w', 'Meta+Q', 'Control+Shift+Q', 'Control+Shift+W', 'Alt+F4', 'Control+F4', 'Alt+Tab', 'Meta+Tab', 'Control+Tab', 'Control+T', 'Meta+n', 'Meta+Space', 'Meta+l', 'Meta+h']) {
      expect(refused({ kind: 'key', key }), key).toBe(closes);
    }
    // ...and lets through the ones a page needs.
    for (const key of ['Control+a', 'Control+c', 'Control+v', 'Meta+z', 'Shift+Tab', 'Control+Shift+ArrowLeft', 'w', 'Q']) {
      expect(() => checkBrowserInput({ kind: 'key', key }), key).not.toThrow();
    }
    expect(closesOrEscapes('w', ['Control'])).toBe(true);
    expect(closesOrEscapes('w', ['Shift'])).toBe(false);
  });

  it('says what was wrong with anything else', () => {
    expect(refused({ kind: 'key', key: 'Hyper+a' })).toBe('Modifiers are Alt, Control, Meta and Shift.');
    expect(refused({ kind: 'key', key: 'é' })).toBe('That key is not one the browser takes.');
    expect(refused({ kind: 'key', key: 'NotAKey' })).toBe('That key is not one the browser takes.');
    expect(refused({ kind: 'click', x: Number.NaN, y: 1 })).toBe('A click needs a point on the page.');
    expect(refused({ kind: 'click', x: 1e9, y: 1 })).toBe('A click needs a point on the page.');
    expect(refused({ kind: 'click', x: 1, y: 1, button: 'back' })).toBe('A click is left, right or middle.');
    expect(refused({ kind: 'click', x: 1, y: 1, clicks: 3 })).toBe('A click is single or double.');
    expect(refused({ kind: 'click', x: 1, y: 1, modifiers: 'Shift' })).toBe('Modifiers are Alt, Control, Meta and Shift.');
    expect(refused({ kind: 'type', text: 'x'.repeat(2001) })).toBe('That is more than 2,000 characters. Put it in in parts.');
    expect(refused({ kind: 'paste', text: 'x'.repeat(2001) })).toBe('That is more than 2,000 characters. Put it in in parts.');
    expect(refused({ kind: 'paste' })).toBe('There is no text to put in.');
    expect(refused({ kind: 'scroll', dy: 'far' })).toBe('A scroll needs a distance.');
    expect(refused({ kind: 'drag', from: { x: 1, y: 1 } })).toBe('A drag needs a start and an end on the page.');
    expect(refused({ kind: 'history', action: 'home' })).toBe('Back, forward or reload.');
    expect(refused({ kind: 'eval', code: '1' })).toBe('That input is not one the browser takes.');
    expect(refused(null)).toBe('That input is not one the browser takes.');
  });
});
