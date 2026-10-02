import { describe, expect, it } from 'vitest';
import { choseLabel, clickedLabel, onScreen, openedLabel, safeName, typedLabel } from './actions.js';

/* The live view's one-line account of a bot's action: plain, and never private. */

describe('action labels', () => {
  it('say what was done, quoting the element by what labels it', () => {
    expect(clickedLabel('Sign in', 'button', 'button')).toBe('Clicked "Sign in"');
    expect(typedLabel('Search', 'searchbox', 'input', false)).toBe('Typed into "Search"');
    expect(typedLabel('Search', 'searchbox', 'input', true)).toBe('Typed into "Search" and pressed Enter');
    expect(choseLabel('Size', 'Large', 'select', 'select', false)).toBe('Chose "Large" in "Size"');
    expect(openedLabel('https://www.example.com/a?token=abc')).toBe('Opened example.com');
    expect(openedLabel('https://docs.example.com/x', true)).toBe('Opened docs.example.com in a new tab');
    expect(openedLabel('about:blank')).toBe('Opened a blank page');
  });

  it('fall back to what the element is when it has no name', () => {
    expect(clickedLabel('', 'link', 'a')).toBe('Clicked a link');
    expect(typedLabel('', 'textbox', 'textarea', false)).toBe('Typed into a text box');
    expect(clickedLabel(null, 'element', 'div')).toBe('Clicked an element');
  });

  it('never quote a card number, a token, or a private field’s option', () => {
    expect(safeName('Pay with 4242 4242 4242 4242')).toBeNull();
    expect(clickedLabel('Copy sk_live_51HxQe2LkdIwHu7ixZgk1', 'button', 'button')).toBe('Clicked a button');
    expect(choseLabel('Expiry month', '04', 'select', 'select', true)).toBe('Chose an option in "Expiry month"');
    // Ordinary long words are not tokens: a token needs letters AND digits.
    expect(safeName('Internationalisation settings')).toBe('Internationalisation settings');
  });

  it('cut a long name rather than quote a paragraph', () => {
    const name = safeName('Read the whole of our terms and conditions before you continue to checkout today');
    expect(name!.length).toBeLessThanOrEqual(48);
    expect(name!.endsWith('…')).toBe(true);
  });
});

describe('a box on screen', () => {
  const viewport = { width: 1280, height: 900 };
  it('keeps a box any of which is visible, in CSS pixels', () => {
    expect(onScreen({ x: 10.04, y: 20, width: 100, height: 30 }, viewport)).toEqual({ x: 10, y: 20, w: 100, h: 30 });
    expect(onScreen({ x: -50, y: 880, width: 100, height: 40 }, viewport)).not.toBeNull();
  });
  it('drops one that is wholly off screen, empty, or unmeasured', () => {
    expect(onScreen({ x: 10, y: 1200, width: 100, height: 30 }, viewport)).toBeNull();
    expect(onScreen({ x: -200, y: 10, width: 100, height: 30 }, viewport)).toBeNull();
    expect(onScreen({ x: 10, y: 10, width: 0, height: 30 }, viewport)).toBeNull();
    expect(onScreen(null, viewport)).toBeNull();
    expect(onScreen({ x: 1, y: 1, width: 1, height: 1 }, null)).toBeNull();
  });
});
