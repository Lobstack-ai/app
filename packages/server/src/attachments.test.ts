import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MAX_ATTACHMENTS_PER_MESSAGE, MAX_IMAGE_BYTES, MAX_TEXT_BYTES } from '@harness/core';
import { AttachmentRefused, accept, acceptAll, attachmentsDir, read, store } from './attachments.js';

/**
 * What may become an attachment, and where its bytes go.
 *
 * Two properties carry the weight here and both are about a failure that is
 * invisible rather than loud.
 *
 * A file the model cannot read must be REFUSED, not silently dropped. A PDF
 * that reaches a model as nothing at all produces a confident answer about an
 * empty document, and neither the person nor the bot can tell that is what
 * happened.
 *
 * And the name a person gives a file must never reach the filesystem. That is
 * a property of content addressing rather than of a sanitiser — which is why
 * the test below attacks it with a path rather than trusting the comment.
 */

const DIRS: string[] = [];
function workspace(): string {
  const d = mkdtempSync(join(tmpdir(), 'lobbot-att-'));
  DIRS.push(d);
  return d;
}
afterAll(() => {
  for (const d of DIRS.splice(0)) rmSync(d, { recursive: true, force: true });
});

const png = (bytes = 32) => ({
  name: 'chart.png',
  mediaType: 'image/png',
  data: new Uint8Array(bytes).fill(7),
});

const text = (body = 'hello') => ({
  name: 'notes.md',
  mediaType: 'text/markdown',
  data: new TextEncoder().encode(body),
});

describe('what may be attached', () => {
  it('takes an image and a text file, and says which is which', () => {
    expect(accept(png()).kind).toBe('image');
    expect(accept(text()).kind).toBe('text');
  });

  it('accepts the application/* types that are text under another name', () => {
    for (const mediaType of ['application/json', 'application/yaml', 'application/sql']) {
      expect(accept({ name: 'f', mediaType, data: new TextEncoder().encode('{}') }).kind).toBe(
        'text',
      );
    }
  });

  /*
   * The refusal is the feature. A PDF that reaches a model as nothing produces
   * an answer about an empty document, confidently, and the sentence has to
   * say that rather than just "unsupported".
   */
  it('refuses a binary it cannot read, and says what would happen if it did not', () => {
    const boom = () =>
      accept({ name: 'report.pdf', mediaType: 'application/pdf', data: new Uint8Array(10) });
    expect(boom).toThrow(AttachmentRefused);
    expect(boom).toThrow(/report\.pdf/);
    expect(boom).toThrow(/as though it were empty/);
  });

  /*
   * SVG is an image that is also a document: it can carry script, and the app
   * renders in the same engine that would run it. No bot needs one.
   */
  it('refuses SVG even though it is an image type', () => {
    expect(() =>
      accept({ name: 'logo.svg', mediaType: 'image/svg+xml', data: new Uint8Array(10) }),
    ).toThrow(AttachmentRefused);
  });

  it('refuses a file with no type rather than guessing from the name', () => {
    expect(() =>
      accept({ name: 'notes.txt', mediaType: 'application/octet-stream', data: new Uint8Array(4) }),
    ).toThrow(/unknown type|cannot read/);
  });

  it('refuses an empty file', () => {
    expect(() => accept({ ...png(), data: new Uint8Array(0) })).toThrow(/empty/);
  });

  it('holds images and text to their own limits', () => {
    expect(() => accept(png(MAX_IMAGE_BYTES + 1))).toThrow(/limit for an image/);
    expect(() => accept(text('x'.repeat(MAX_TEXT_BYTES + 1)))).toThrow(/limit for a text file/);
    // And the boundary itself is allowed.
    expect(accept(png(MAX_IMAGE_BYTES)).kind).toBe('image');
  });

  it('counts the set once rather than complaining per file', () => {
    const many = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => png());
    expect(() => acceptAll(many)).toThrow(
      new RegExp(`more than the ${MAX_ATTACHMENTS_PER_MESSAGE}`),
    );
    expect(acceptAll(Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE }, () => png()))).toHaveLength(
      MAX_ATTACHMENTS_PER_MESSAGE,
    );
  });

  it('gives an unnamed file a name rather than an empty one', () => {
    expect(accept({ ...png(), name: '   ' }).name).toBe('attachment');
  });
});

describe('where the bytes go', () => {
  it('writes under the hash, so the name a person chose never reaches the disk', () => {
    const dir = workspace();
    const hostile = accept({
      ...png(),
      // The whole point: this is stored under a hash like everything else.
      name: '../../../harness.db',
    });
    store(dir, hostile);

    expect(hostile.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(attachmentsDir(dir), hostile.sha256))).toEqual(
      Buffer.from(hostile.data),
    );
    // The name survives as a label and nothing else.
    expect(hostile.name).toBe('../../../harness.db');
  });

  it('stores the same bytes once, however many times they are sent', () => {
    const dir = workspace();
    expect(store(dir, accept(png())).deduped).toBe(false);
    expect(store(dir, accept(png())).deduped).toBe(true);
  });

  it('reads back exactly what was written', () => {
    const dir = workspace();
    const a = accept(text('the quick brown fox'));
    store(dir, a);
    expect(read(dir, a.sha256)?.toString('utf8')).toBe('the quick brown fox');
  });

  /*
   * The route that serves these takes its argument from a URL, so the hash is
   * validated before it is joined to a path rather than after.
   */
  it('refuses to read anything that is not a hash', () => {
    const dir = workspace();
    writeFileSync(join(dir, 'secret.txt'), 'do not serve me');
    for (const bad of ['../secret.txt', '..%2Fsecret.txt', 'secret.txt', '', 'g'.repeat(64)]) {
      expect(read(dir, bad)).toBeNull();
    }
  });

  it('returns null for a hash that is well formed and absent', () => {
    expect(read(workspace(), 'a'.repeat(64))).toBeNull();
  });
});
