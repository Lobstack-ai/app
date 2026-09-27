import { describe, expect, it } from 'vitest';
import { previewKindFor } from './attachmentUrl.js';

/*
 * What the app is willing to render itself, and what it hands to the OS.
 *
 * The rule is not "can a browser display this" — it is "can this origin
 * display this WITHOUT executing it". The daemon serves every blob as
 * `application/octet-stream` with `nosniff` precisely so a stored file cannot
 * choose how the app's own origin treats it, and this function must not undo
 * that from the other side.
 */
describe('previewKindFor', () => {
  it('previews the image types the app already allows as blobs', () => {
    for (const t of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']) {
      expect(previewKindFor(t), t).toBe('image');
    }
    /* Parameters on the header must not defeat the match. */
    expect(previewKindFor('image/png; charset=binary')).toBe('image');
  });

  it('REFUSES to preview a document this origin would execute', () => {
    /*
     * The two that matter. An SVG is a script vector — core refuses it on the
     * way in and `safeImageType` refuses it on the way out — and an HTML file
     * rendered from this origin is stored XSS. Both are still openable and
     * savable; they are simply not rendered here.
     */
    expect(previewKindFor('image/svg+xml')).not.toBe('image');
    expect(previewKindFor('text/html')).not.toBe('image');
  });

  it('shows text as text, including html and svg SOURCE', () => {
    /* Source in a <pre> is safe where rendering is not, and being able to
       read what a bot wrote is the whole point of previewing it. */
    expect(previewKindFor('text/plain')).toBe('text');
    expect(previewKindFor('text/markdown')).toBe('text');
    expect(previewKindFor('text/csv')).toBe('text');
    expect(previewKindFor('text/html')).toBe('text');
    expect(previewKindFor('application/json')).toBe('text');
  });

  it('hands everything else to the operating system', () => {
    /*
     * A PDF is the case that started this. The app is not a PDF viewer, a
     * video player or a spreadsheet, and the machine already has all three.
     * `null` means "open it out there", not "you cannot have this file".
     */
    for (const t of [
      'application/pdf',
      'video/mp4',
      'application/zip',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '',
    ]) {
      expect(previewKindFor(t), t).toBe(null);
    }
  });
});
