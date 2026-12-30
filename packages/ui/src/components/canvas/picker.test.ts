import { describe, expect, it } from 'vitest';
import { FRAME_CSP_SCRIPTS } from '../../lib/preview/htmlFrame.js';
import { SELECTION_MAX, describePicked, pickedChip, pickerPageHref, pickerSrcdoc, readPickerMessage, type Picked } from './picker.js';

const frame = { name: 'the frame' };
const other = { name: 'another window' };
const pick = {
  source: 'lob-picker',
  type: 'pick',
  selector: 'main > section.hero > a.cta',
  tag: 'a.cta',
  text: 'Get started',
  html: '<a class="cta" href="#">Get started</a>',
  box: { x: 10, y: 20, w: 120, h: 40 },
};

describe('messages from the picker', () => {
  it('believes a pick from its own frame', () => {
    expect(readPickerMessage({ source: frame, data: pick }, frame)).toEqual({
      type: 'pick',
      picked: { selector: pick.selector, tag: pick.tag, text: pick.text, html: pick.html, box: pick.box },
    });
  });

  /* The sandbox's only door: a message from anywhere else is not the picker. */
  it('ignores the same message from another window, or when there is no frame', () => {
    expect(readPickerMessage({ source: other, data: pick }, frame)).toBeNull();
    expect(readPickerMessage({ source: null, data: pick }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: pick }, null)).toBeNull();
  });

  it('ignores the page’s own chatter and wrong shapes', () => {
    expect(readPickerMessage({ source: frame, data: 'hello' }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: { ...pick, source: 'something-else' } }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: { ...pick, selector: 42 } }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: { ...pick, box: { x: 'a', y: 0, w: 0, h: 0 } } }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: { source: 'lob-picker', type: 'wheel', dx: 0, dy: Number.NaN, x: 0, y: 0 } }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: { source: 'lob-picker', type: 'key', key: 'w' } }, frame)).toBeNull();
    expect(readPickerMessage({ source: frame, data: { source: 'lob-picker', type: 'navigate' } }, frame)).toBeNull();
  });

  it('caps what it keeps, whatever the frame sends', () => {
    const big = readPickerMessage({ source: frame, data: { ...pick, html: 'x'.repeat(50_000), text: 'y'.repeat(5000) } }, frame);
    expect(big?.type === 'pick' && big.picked.html.length).toBe(4000);
    expect(big?.type === 'pick' && big.picked.text.length).toBe(300);
  });

  it('reads the zoom gestures and shortcuts the frame forwards', () => {
    expect(readPickerMessage({ source: frame, data: { source: 'lob-picker', type: 'wheel', dx: 0, dy: -4, x: 5, y: 6 } }, frame)).toEqual({ type: 'wheel', dx: 0, dy: -4, x: 5, y: 6 });
    expect(readPickerMessage({ source: frame, data: { source: 'lob-picker', type: 'key', key: '0' } }, frame)).toEqual({ type: 'key', key: '0' });
    expect(readPickerMessage({ source: frame, data: { source: 'lob-picker', type: 'escape' } }, frame)).toEqual({ type: 'escape' });
  });
});

describe('what the bot is told', () => {
  const picked: Picked = { selector: pick.selector, tag: pick.tag, text: pick.text, html: pick.html, box: pick.box };

  it('describes the element in plain words: where, what it says, its markup', () => {
    expect(describePicked(picked)).toBe(
      'The element at: main > section.hero > a.cta\nIts text: “Get started”\nIts HTML:\n<a class="cta" href="#">Get started</a>',
    );
  });

  it('stays under the cap, the markup giving way first', () => {
    const out = describePicked({ ...picked, html: `<div>${'word '.repeat(2000)}</div>` });
    expect(out.length).toBeLessThanOrEqual(SELECTION_MAX);
    expect(out).toContain('The element at: main > section.hero > a.cta');
    expect(out.endsWith('…')).toBe(true);
  });

  it('reads as a chip: the tag, then the words', () => {
    expect(pickedChip(picked)).toEqual({ tag: '<a.cta>', text: '“Get started”' });
    expect(pickedChip({ ...picked, text: '' }).text).toBe('');
  });
});

describe('the frame while pointing', () => {
  it('lets only the picker run when the page’s scripts are off', () => {
    const doc = pickerSrcdoc('<!doctype html><script>alert(1)</script>', false, 'abcdefgh1234');
    expect(doc.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(doc).toContain("script-src 'nonce-abcdefgh1234'");
    expect(doc).not.toMatch(/script-src[^"]*unsafe-inline/);
    // The policy comes before the picker, and the picker before the page.
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<script nonce='));
    expect(doc.indexOf('<script nonce=')).toBeLessThan(doc.indexOf('alert(1)'));
  });

  it('runs beside the page’s scripts when they are on, without a nonce that would stop them', () => {
    const doc = pickerSrcdoc('<p>x</p>', true, 'abcdefgh1234');
    expect(doc).toContain(FRAME_CSP_SCRIPTS.replace(/"/g, '&quot;'));
    expect(doc).not.toContain("'nonce-");
  });

  it('asks the daemon for the picker, saying whether the page’s scripts may run', () => {
    expect(pickerPageHref('a'.repeat(64), false)).toMatch(/\/attachments\/a{64}\/page\?point=1&scripts=0$/);
    expect(pickerPageHref('a'.repeat(64), true)).toMatch(/\/attachments\/a{64}\/page\?point=1$/);
  });
});
