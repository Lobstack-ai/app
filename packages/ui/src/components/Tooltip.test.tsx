import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tooltip } from './Tooltip.js';

/* Rendered, not mounted: what matters closed is how the anchor is described. */
describe('Tooltip', () => {
  it('describes its anchor with the tip, so the reason is not mouse-only', () => {
    const html = renderToStaticMarkup(
      <Tooltip tip="Not active yet">
        <button type="button">Light</button>
      </Tooltip>,
    );
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}" hidden="">Not active yet</span>`);
    // Nothing floats until it is asked for.
    expect(html).not.toContain('role="tooltip"');
  });

  it('does not describe an icon button with the name it already has', () => {
    const html = renderToStaticMarkup(
      <Tooltip tip="New bot">
        <button type="button" aria-label="New bot">
          +
        </button>
      </Tooltip>,
    );
    expect(html).not.toContain('aria-describedby');
    expect(html).not.toContain('hidden');
  });

  it('keeps a description the anchor already had', () => {
    const html = renderToStaticMarkup(
      <Tooltip tip="Why">
        <button type="button" aria-describedby="other">
          x
        </button>
      </Tooltip>,
    );
    expect(html).toMatch(/aria-describedby="other [^"]+"/);
  });
});
