import { describe, expect, it } from 'vitest';
import type { LiveBrowserInput } from '@harness/core';
import {
  ClickGroup,
  DRAG_SLOP,
  TextBatch,
  WheelBatch,
  addressFrom,
  boxOnPicture,
  boxPercent,
  isDrag,
  mapKey,
  splitAddress,
  toPage,
  wheelPixels,
  type Keyish,
} from './browserInput.js';

/** Timers the test moves by hand. */
function clock() {
  let now = 0;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        seq += 1;
        due.set(seq, { at: now + ms, fn });
        return seq;
      },
      clear: (h: unknown) => void due.delete(h as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...due]) {
        if (t.at <= now) {
          due.delete(id);
          t.fn();
        }
      }
    },
  };
}

const key = (k: string, mods: Partial<Keyish> = {}): Keyish => ({ key: k, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });

describe('page coordinates', () => {
  const page = { w: 1280, h: 800 };
  const rect = { left: 100, top: 50, width: 640, height: 400 };

  it('maps a click on the half-size picture to the page’s own pixels', () => {
    expect(toPage(100, 50, rect, page)).toEqual({ x: 0, y: 0 });
    expect(toPage(420, 250, rect, page)).toEqual({ x: 640, y: 400 });
    expect(toPage(740, 450, rect, page)).toEqual({ x: 1280, y: 800 });
  });

  it('never sends a point off the page, whatever the pointer did', () => {
    expect(toPage(20, 10, rect, page)).toEqual({ x: 0, y: 0 });
    expect(toPage(5000, 5000, rect, page)).toEqual({ x: 1280, y: 800 });
  });

  it('puts an element the bot touched where it is on the picture', () => {
    const box = { x: 476, y: 456, w: 328, h: 46 };
    expect(boxOnPicture(box, page, { width: 640, height: 400 })).toEqual({ left: 238, top: 228, width: 164, height: 23 });
    // As percentages, which follow the picture at any size with nothing to measure.
    expect(boxPercent(box, page)).toEqual({ left: '37.188%', top: '57%', width: '25.625%', height: '5.75%' });
  });
});

describe('a press that moved', () => {
  it('is a drag past the slop and a click within it', () => {
    expect(isDrag({ x: 10, y: 10 }, { x: 10 + DRAG_SLOP, y: 10 })).toBe(false);
    expect(isDrag({ x: 10, y: 10 }, { x: 13, y: 13 })).toBe(true);
    expect(isDrag({ x: 10, y: 10 }, { x: 11, y: 9 })).toBe(false);
  });
});

describe('keys, by Playwright’s names', () => {
  it('types printable characters, shifted or not', () => {
    expect(mapKey(key('a'), false)).toEqual({ kind: 'text', text: 'a' });
    expect(mapKey(key('A', { shiftKey: true }), false)).toEqual({ kind: 'text', text: 'A' });
    expect(mapKey(key(' '), false)).toEqual({ kind: 'text', text: ' ' });
    expect(mapKey(key('é'), false)).toEqual({ kind: 'text', text: 'é' });
  });

  it('presses named keys, with the modifiers held', () => {
    expect(mapKey(key('Enter'), false)).toEqual({ kind: 'send', event: { kind: 'key', key: 'Enter' } });
    expect(mapKey(key('Tab', { shiftKey: true }), false)).toEqual({ kind: 'send', event: { kind: 'key', key: 'Tab', modifiers: ['Shift'] } });
    for (const k of ['Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F1', 'F12']) {
      expect(mapKey(key(k), false)).toEqual({ kind: 'send', event: { kind: 'key', key: k } });
    }
  });

  it('sends chords as chords', () => {
    expect(mapKey(key('a', { ctrlKey: true }), false)).toEqual({ kind: 'send', event: { kind: 'key', key: 'a', modifiers: ['Control'] } });
    expect(mapKey(key('a', { metaKey: true }), true)).toEqual({ kind: 'send', event: { kind: 'key', key: 'a', modifiers: ['Meta'] } });
    expect(mapKey(key('Z', { ctrlKey: true, shiftKey: true }), false)).toEqual({
      kind: 'send',
      event: { kind: 'key', key: 'Z', modifiers: ['Control', 'Shift'] },
    });
    expect(mapKey(key(' ', { ctrlKey: true }), false)).toEqual({ kind: 'send', event: { kind: 'key', key: 'Space', modifiers: ['Control'] } });
    expect(mapKey(key('f', { altKey: true }), false)).toEqual({ kind: 'send', event: { kind: 'key', key: 'f', modifiers: ['Alt'] } });
  });

  it('types what Option and AltGr produce instead of chording them', () => {
    expect(mapKey(key('å', { altKey: true }), true)).toEqual({ kind: 'text', text: 'å' });
    expect(mapKey(key('@', { ctrlKey: true, altKey: true }), false)).toEqual({ kind: 'text', text: '@' });
  });

  it('keeps Escape for leaving the page, and the platform’s paste for the paste event', () => {
    expect(mapKey(key('Escape'), false)).toEqual({ kind: 'leave' });
    expect(mapKey(key('v', { metaKey: true }), true)).toEqual({ kind: 'paste' });
    expect(mapKey(key('v', { ctrlKey: true }), false)).toEqual({ kind: 'paste' });
    // Control+V on a Mac is not a paste there; the page gets the chord.
    expect(mapKey(key('v', { ctrlKey: true }), true)).toEqual({ kind: 'send', event: { kind: 'key', key: 'v', modifiers: ['Control'] } });
  });

  it('sends nothing for a lone modifier, a composition or a key the page cannot take', () => {
    expect(mapKey(key('Shift', { shiftKey: true }), false)).toBeNull();
    expect(mapKey(key('Meta', { metaKey: true }), true)).toBeNull();
    expect(mapKey({ ...key('a'), isComposing: true }, false)).toBeNull();
    expect(mapKey(key('Dead'), false)).toBeNull();
    expect(mapKey(key('MediaPlayPause'), false)).toBeNull();
  });
});

describe('typing, gathered', () => {
  it('sends a burst of keys as one type, and flushes on demand', () => {
    const c = clock();
    const sent: string[] = [];
    const batch = new TextBatch((t) => sent.push(t), 60, c.timers);
    for (const ch of 'hello') batch.add(ch);
    expect(sent).toEqual([]);
    c.advance(60);
    expect(sent).toEqual(['hello']);
    batch.add('!');
    batch.flush();
    expect(sent).toEqual(['hello', '!']);
    c.advance(100);
    expect(sent).toEqual(['hello', '!']);
  });

  it('sums a trackpad’s small wheel deltas into one scroll', () => {
    const c = clock();
    const sent: Array<[number, number]> = [];
    const wheel = new WheelBatch((dx, dy) => sent.push([dx, dy]), 50, c.timers);
    wheel.add(0, 12.4);
    wheel.add(2, 30);
    wheel.add(0, 7.7);
    c.advance(50);
    expect(sent).toEqual([[2, 50]]);
    expect(wheelPixels(3, 1, 800)).toBe(48);
    expect(wheelPixels(1, 2, 800)).toBe(800);
  });
});

describe('clicks', () => {
  const at = { x: 100, y: 200 };
  const screen = { x: 10, y: 10 };

  it('sends a single click once the moment for a second has passed', () => {
    const c = clock();
    const sent: LiveBrowserInput[] = [];
    const g = new ClickGroup((e) => sent.push(e), c.timers);
    g.click(at, screen, 'left', []);
    expect(sent).toEqual([]);
    c.advance(250);
    expect(sent).toEqual([{ kind: 'click', x: 100, y: 200 }]);
  });

  it('makes two quick clicks in one place one double click, never three clicks', () => {
    const c = clock();
    const sent: LiveBrowserInput[] = [];
    const g = new ClickGroup((e) => sent.push(e), c.timers);
    g.click(at, screen, 'left', []);
    c.advance(120);
    g.click({ x: 101, y: 200 }, { x: 11, y: 10 }, 'left', []);
    c.advance(1000);
    expect(sent).toEqual([{ kind: 'click', x: 100, y: 200, clicks: 2 }]);
  });

  it('keeps two clicks apart when the second lands somewhere else', () => {
    const c = clock();
    const sent: LiveBrowserInput[] = [];
    const g = new ClickGroup((e) => sent.push(e), c.timers);
    g.click(at, screen, 'left', ['Shift']);
    g.click({ x: 400, y: 20 }, { x: 60, y: 60 }, 'left', []);
    c.advance(300);
    expect(sent).toEqual([
      { kind: 'click', x: 100, y: 200, modifiers: ['Shift'] },
      { kind: 'click', x: 400, y: 20 },
    ]);
  });

  it('sends right and middle clicks at once, after any click still held', () => {
    const c = clock();
    const sent: LiveBrowserInput[] = [];
    const g = new ClickGroup((e) => sent.push(e), c.timers);
    g.click(at, screen, 'left', []);
    g.click(at, screen, 'right', ['Control']);
    g.click(at, screen, 'middle', []);
    expect(sent).toEqual([
      { kind: 'click', x: 100, y: 200 },
      { kind: 'click', x: 100, y: 200, button: 'right', modifiers: ['Control'] },
      { kind: 'click', x: 100, y: 200, button: 'middle' },
    ]);
  });
});

describe('the address', () => {
  it('opens what a person types the way a browser would', () => {
    expect(addressFrom('example.com')).toBe('https://example.com/');
    expect(addressFrom('  https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    expect(addressFrom('http://intranet.local/x')).toBe('http://intranet.local/x');
    expect(addressFrom('localhost:3000/app')).toBe('https://localhost:3000/app');
  });

  it('refuses what is not a web address', () => {
    expect(addressFrom('')).toBeNull();
    expect(addressFrom('two words')).toBeNull();
    expect(addressFrom('javascript:alert(1)')).toBeNull();
    expect(addressFrom('file:///etc/passwd')).toBeNull();
  });

  it('splits an address into the host and the quiet rest', () => {
    expect(splitAddress('https://www.harborbank.example/accounts/4471?range=7d')).toEqual({ host: 'harborbank.example', rest: '/accounts/4471?range=7d' });
    expect(splitAddress('https://example.com/')).toEqual({ host: 'example.com', rest: '' });
    expect(splitAddress('about:blank')).toEqual({ host: 'about:blank', rest: '' });
  });
});
