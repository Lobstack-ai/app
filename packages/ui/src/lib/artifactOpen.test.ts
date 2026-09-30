import { describe, expect, it } from 'vitest';
import { previewKindFor } from './attachmentUrl.js';
import { blobTypeFor } from './preview/formats.js';

/*
 * What the app is willing to render itself, and HOW.
 *
 * The rule is not "can a browser display this" -- it is "can this origin
 * display this WITHOUT executing it". The daemon serves every blob as
 * `application/octet-stream` with `nosniff` precisely so a stored file cannot
 * choose how the app's own origin treats it, and nothing here may undo that
 * from the other side. HTML and SVG are previewed now, but never as a
 * document of this origin: HTML in a sandboxed frame with no same-origin,
 * SVG sanitised into an <img>. The every-extension table lives in
 * preview/formats.test.ts; this file keeps the security-shaped cases.
 */
describe('previewKindFor', () => {
  it('previews the image types the app already allows as blobs', () => {
    for (const t of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']) {
      expect(previewKindFor(t), t).toBe('image');
    }
    /* Parameters on the header must not defeat the match. */
    expect(previewKindFor('image/png; charset=binary')).toBe('image');
  });

  it('never treats a document this origin would execute as an image', () => {
    /*
     * An SVG is a script vector and an HTML file rendered from this origin is
     * stored XSS. Both get renderers of their own that cannot execute here;
     * neither is ever the plain `image` kind, whose blob this origin trusts.
     */
    expect(previewKindFor('image/svg+xml')).toBe('svg');
    expect(previewKindFor('text/html')).toBe('html');
    expect(blobTypeFor('image/svg+xml', 'x.svg')).toBe('application/octet-stream');
    expect(blobTypeFor('text/html', 'x.html')).toBe('application/octet-stream');
    expect(blobTypeFor('image/png', 'x.html')).toBe('application/octet-stream');
  });

  it('shows text as text', () => {
    expect(previewKindFor('text/plain')).toBe('text');
    expect(previewKindFor('text/markdown')).toBe('markdown');
    expect(previewKindFor('text/csv')).toBe('csv');
    expect(previewKindFor('application/json')).toBe('json');
    expect(previewKindFor('text/x-anything-else')).toBe('text');
  });

  it('draws the formats that used to be handed to the operating system', () => {
    expect(previewKindFor('application/pdf')).toBe('pdf');
    expect(previewKindFor('video/mp4')).toBe('video');
    expect(previewKindFor('application/zip')).toBe('zip');
    expect(previewKindFor('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('xlsx');
  });

  it('still hands the unknown to the operating system', () => {
    /* `null` means "open it out there", not "you cannot have this file". */
    for (const t of ['', 'application/octet-stream', 'application/x-msdownload', 'application/vnd.sqlite3']) {
      expect(previewKindFor(t), t).toBe(null);
    }
  });
});
