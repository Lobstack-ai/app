/**
 * SVG, shown as a picture and never as a document.
 *
 * An SVG file is XML that can carry `<script>`, event handlers and
 * `<foreignObject>` HTML, and the app's origin would run all of it if the
 * markup ever reached the DOM. So it never does. The source is sanitised
 * (DOMPurify, SVG profile, no foreignObject), wrapped in a blob typed
 * `image/svg+xml`, and handed to an `<img>` -- a context in which browsers
 * run no script and fetch nothing, whatever the file says. The sanitising is
 * for the one way round that: an object URL somebody opens in a tab of its
 * own is a document again.
 *
 * DOMPurify is Apache-2.0 (dual MPL-2.0), and loads with this chunk only.
 */
export async function sanitizeSvg(source: string): Promise<string> {
  const { default: DOMPurify } = await import('dompurify');
  return DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['foreignObject', 'script', 'iframe', 'embed', 'object'],
    FORBID_ATTR: ['onload', 'onerror', 'onclick'],
  });
}

/** An object URL for a sanitised SVG, for an `<img>` only. Caller revokes. */
export async function svgImageUrl(source: string): Promise<string> {
  const clean = await sanitizeSvg(source);
  return URL.createObjectURL(new Blob([clean], { type: 'image/svg+xml' }));
}
