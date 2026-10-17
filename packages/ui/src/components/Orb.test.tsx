import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Orb, orbSeed } from './Orb.js';
import { EmptyState } from './EmptyState.js';
import { ORB_STATES } from './orb/orbRenderer.js';
import { Store } from '../state/store.js';

describe('the Orb', () => {
  it('is decoration: hidden from a screen reader, sized, and safe to render with no window', () => {
    const html = renderToStaticMarkup(<Orb size={24} state="waiting" />);
    expect(html).toBe('<span class="orb orb--waiting" style="width:24px;height:24px" aria-hidden="true"><canvas></canvas></span>');
  });

  it('keeps the website’s four states, and only "approved" carries the gold', () => {
    expect(Object.keys(ORB_STATES)).toEqual(['idle', 'working', 'waiting', 'approved']);
    for (const [state, p] of Object.entries(ORB_STATES)) {
      expect(p.tintAmt > 0, state).toBe(state === 'approved');
    }
    // The tint is the brand gold #D9B779, and the shader is the site's.
    const src = readFileSync(fileURLToPath(new URL('./orb/orbRenderer.ts', import.meta.url)), 'utf8');
    expect(src).toContain('gl.uniform3f(u.tint, 217 / 255, 183 / 255, 121 / 255)');
  });

  it('gives two cards two different seeds, and one card the same seed every render', () => {
    expect(orbSeed('apr_1')).toBe(orbSeed('apr_1'));
    expect(orbSeed('apr_1')).not.toBe(orbSeed('apr_2'));
  });

  it('stands in for the glyph on an empty state that asks for it', () => {
    const html = renderToStaticMarkup(<EmptyState orb glyph={<svg />} title="Nothing needs you." />);
    expect(html).toContain('class="orb orb--idle empty__orb"');
    expect(html).not.toContain('empty__glyph');
  });
});

describe('toasts', () => {
  afterEach(() => vi.useRealTimers());

  it('merge the same words instead of stacking them, and keep an approved mark', () => {
    vi.useFakeTimers();
    const store = new Store();
    for (let i = 0; i < 5; i += 1) store.toast('info', 'Approved: Refund the charge', undefined, 'approved');
    expect(store.getSnapshot().toasts).toHaveLength(1);
    expect(store.getSnapshot().toasts[0]!.mark).toBe('approved');
    store.toast('info', 'Approved: Reply to Sam');
    expect(store.getSnapshot().toasts).toHaveLength(2);
    // A toast with a button is its own, even with the same words.
    const run = (): void => undefined;
    store.toast('warn', 'Log out?', { label: 'Log Out', run });
    store.toast('warn', 'Log out?', { label: 'Log Out', run });
    expect(store.getSnapshot().toasts).toHaveLength(4);
    vi.advanceTimersByTime(7000);
    expect(store.getSnapshot().toasts).toHaveLength(0);
  });
});
