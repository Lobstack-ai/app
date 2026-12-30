import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Collapsible } from './Collapsible.js';

/*
 * Rendered, not mounted -- the convention this package already uses
 * (see ProviderPanel.test.tsx). `renderToStaticMarkup` gives the initial
 * state, which is where every property worth asserting about a disclosure
 * lives: what is in the DOM when closed, and what `aria-expanded` says.
 */

describe('Collapsible', () => {
  it('does not render its children when closed', () => {
    const html = renderToStaticMarkup(
      <Collapsible label="Models">
        <p>a very expensive subtree</p>
      </Collapsible>,
    );
    /*
     * The load-bearing assertion of the whole component. Hiding a collapsed
     * section with CSS still mounts every row in it, and the reason Settings
     * needed this at all is that the Models table is unbounded in height. A
     * collapsed table that still costs what an open one costs has saved
     * nothing but scroll.
     */
    expect(html).not.toContain('a very expensive subtree');
    expect(html).toContain('aria-expanded="false"');
  });

  it('renders its children when open', () => {
    const html = renderToStaticMarkup(
      <Collapsible label="Models" defaultOpen>
        <p>a very expensive subtree</p>
      </Collapsible>,
    );
    expect(html).toContain('a very expensive subtree');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('is-open');
  });

  it('shows the summary only when closed', () => {
    const shut = renderToStaticMarkup(
      <Collapsible label="Engine" summary="Copilot · signed in">
        <p>body</p>
      </Collapsible>,
    );
    const open = renderToStaticMarkup(
      <Collapsible label="Engine" summary="Copilot · signed in" defaultOpen>
        <p>body</p>
      </Collapsible>,
    );
    /*
     * The bar for collapsing anything: the closed state still answers the
     * question the section exists to answer. Open, the panel says it in full
     * and the summary would be saying it twice.
     */
    expect(shut).toContain('signed in');
    expect(open).not.toContain('collapse__summary');
  });

  it('points aria-controls at an element that exists in both states', () => {
    for (const markup of [
      renderToStaticMarkup(
        <Collapsible label="Models">
          <p>body</p>
        </Collapsible>,
      ),
      renderToStaticMarkup(
        <Collapsible label="Models" defaultOpen>
          <p>body</p>
        </Collapsible>,
      ),
    ]) {
      const controls = /aria-controls="([^"]+)"/.exec(markup)?.[1];
      expect(controls).toBeTruthy();
      /*
       * Closed, the panel is an empty `hidden` div carrying the same id.
       * `aria-controls` pointing at a node that is not in the document is the
       * usual way this pattern is got wrong, and it fails silently -- nothing
       * renders differently, a screen reader just stops being able to follow
       * the relationship.
       */
      expect(markup).toContain(`id="${controls}"`);
    }
  });

  it('renders the count when given one, and omits it at zero-less', () => {
    const withCount = renderToStaticMarkup(
      <Collapsible label="Models" count={0}>
        <p>body</p>
      </Collapsible>,
    );
    const without = renderToStaticMarkup(
      <Collapsible label="Models">
        <p>body</p>
      </Collapsible>,
    );
    /* Zero is a count, not an absence -- an engine reporting no models is
       worth showing as "0" rather than as nothing at all. */
    expect(withCount).toContain('collapse__count');
    expect(withCount).toContain('>0<');
    expect(without).not.toContain('collapse__count');
  });
});
