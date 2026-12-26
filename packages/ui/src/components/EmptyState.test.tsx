import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyState } from './EmptyState.js';
import { SkeletonCards, SkeletonRows, SkeletonTable, SkeletonThread } from './Skeleton.js';

describe('EmptyState', () => {
  it('keeps the .empty classes the screens are already spaced by', () => {
    const html = renderToStaticMarkup(
      <EmptyState tight glyph={<svg />} title="No skills yet." note="Paste one." action={<button type="button">Browse</button>} />,
    );
    expect(html).toContain('class="empty empty--tight"');
    expect(html).toContain('<span class="empty__glyph" aria-hidden="true">');
    expect(html).toContain('<p class="empty__lead">No skills yet.</p>');
    expect(html).toContain('<p class="empty__note">Paste one.</p>');
    expect(html).toContain('<div class="empty__action"><button');
  });

  it('draws only what it is given', () => {
    const html = renderToStaticMarkup(<EmptyState title="Nothing matches." />);
    expect(html).toBe('<div class="empty"><p class="empty__lead">Nothing matches.</p></div>');
  });
});

describe('an empty state with Lob', () => {
  /* 2026-11-01: Lob, not the orb, where "nothing" is the news. */
  it('stands Lob where the glyph would be, sized for the screen, in the expression asked', () => {
    const html = renderToStaticMarkup(<EmptyState lob="happy" title="Nothing needs you." />);
    expect(html).toContain('class="empty empty--mark"');
    expect(html).toContain('class="mascot empty__mark"');
    expect(html).toContain('width:64px');
    // Happy: Lob himself, with the happy arcs (the "done" picture).
    expect(html).toContain('data-look="done"');
    expect(html).toContain('/avatars/states/done.webp');
    expect(html).not.toContain('<canvas');
    expect(renderToStaticMarkup(<EmptyState tight lob="default" title="No conversations yet" />)).toContain('width:56px');
  });
});

describe('skeletons', () => {
  /* A screen reader hears one "Loading", not twenty grey bars. */
  it.each([
    ['rows', <SkeletonRows key="r" label="Loading runs" />, 'Loading runs'],
    ['table', <SkeletonTable key="t" label="Loading the library" />, 'Loading the library'],
    ['cards', <SkeletonCards key="c" label="Reading the library" />, 'Reading the library'],
    ['thread', <SkeletonThread key="h" />, 'Opening the conversation'],
  ])('%s: one status, one spoken label, every bar hidden', (_, node, label) => {
    const html = renderToStaticMarkup(node);
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain(`<span class="sr-only">${label}</span>`);
    const bars = html.match(/<span class="skel(?: [^"]*)?"[^>]*>/g) ?? [];
    expect(bars.length).toBeGreaterThan(3);
    expect(bars.filter((b) => !b.includes('aria-hidden="true"'))).toEqual([]);
  });
});
