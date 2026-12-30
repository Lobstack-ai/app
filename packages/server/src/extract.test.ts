import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_TEXT_BYTES } from '@harness/core';
import {
  ExtractionFailed,
  extractDocument,
  extractableKindFor,
  type Extractor,
} from './extract.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const fixture = (name: string): Buffer => readFileSync(join(FIXTURES, name));

describe('extractableKindFor', () => {
  it('knows the document formats, and nothing else', () => {
    expect(extractableKindFor('application/pdf')).toBe('pdf');
    expect(
      extractableKindFor(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).toBe('ooxml');
    expect(
      extractableKindFor('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    ).toBe('ooxml');
    /* Everything below is either already an attachment kind or has no text
       form. `attachmentKindFor` in core is untouched and still answers null
       for the two above -- this is a separate, earlier decision. */
    expect(extractableKindFor('image/png')).toBe(null);
    expect(extractableKindFor('video/mp4')).toBe(null);
    expect(extractableKindFor('image/svg+xml')).toBe(null);
    expect(extractableKindFor('application/zip')).toBe(null);
    /* Parameters on the header must not defeat the match. */
    expect(extractableKindFor('application/pdf; charset=binary')).toBe('pdf');
  });
});

/*
 * Against real files, through the real worker.
 *
 * The injected-extractor tests below cover the decisions; these two cover the
 * thing those decisions are about, because a module that decides correctly
 * about text it cannot actually produce is worth nothing.
 */
describe('extraction, end to end', () => {
  it('reads a PDF', async () => {
    const out = await extractDocument({
      kind: 'pdf',
      bytes: fixture('sample.pdf'),
      name: 'sample.pdf',
    });
    expect(out.text).toContain('The quarterly figures are in paragraph four.');
    expect(out.truncated).toBe(false);
  }, 30_000);

  it('reads a Word document', async () => {
    const out = await extractDocument({
      kind: 'ooxml',
      bytes: fixture('sample.docx'),
      name: 'sample.docx',
    });
    expect(out.text).toContain('Revenue rose in the third quarter.');
    /* Paragraph breaks survive: without the </w:p> -> newline step every
       paragraph runs into the next as one line. */
    expect(out.text).toContain('Costs were flat.');
    expect(out.text.split('\n').filter((l) => l.trim()).length).toBeGreaterThan(1);
  }, 30_000);

  it('tells a person a scan is a scan', async () => {
    /*
     * A PDF with no text layer is a picture of a document. "This file is not
     * supported" sends somebody off to convert a file that is already in the
     * right format; naming it a scan tells them what to do instead.
     */
    await expect(
      extractDocument({ kind: 'pdf', bytes: fixture('scan.pdf'), name: 'scan.pdf' }),
    ).rejects.toThrow(/scan/i);
  }, 30_000);
});

describe('extractDocument', () => {
  const says = (text: string): Extractor => async () => text;

  it('refuses a document larger than the cap, before reading it', async () => {
    let called = false;
    const extractor: Extractor = async () => {
      called = true;
      return 'never';
    };
    await expect(
      extractDocument(
        { kind: 'pdf', bytes: Buffer.alloc(26 * 1024 * 1024), name: 'huge.pdf' },
        extractor,
      ),
    ).rejects.toThrow(ExtractionFailed);
    /* Refused BEFORE the work, not after. A cap enforced afterwards is a cap
       that already spent twenty seconds of the daemon's time. */
    expect(called).toBe(false);
  });

  it('announces truncation inside the text, not beside it', async () => {
    const out = await extractDocument(
      { kind: 'pdf', bytes: Buffer.from('x'), name: 'long.pdf' },
      says('a'.repeat(MAX_TEXT_BYTES + 5000)),
    );
    expect(out.truncated).toBe(true);
    /*
     * The flag alone is not enough and `withAttachedText` already makes this
     * argument: a silently halved document is one a model answers about as
     * though it had read the whole thing, confidently, with nobody able to
     * tell. The sentence is in the text the model receives.
     */
    expect(out.text).toContain('was not read');
    expect(out.text.length).toBeGreaterThan(MAX_TEXT_BYTES);
  });

  it('treats whitespace-only extraction as empty', async () => {
    /* A PDF whose text layer is a few stray spaces is a scan with noise in
       it, and must get the scan answer rather than an empty attachment. */
    await expect(
      extractDocument({ kind: 'pdf', bytes: Buffer.from('x'), name: 'blank.pdf' }, says('  \n \n ')),
    ).rejects.toThrow(/scan/i);
  });

  it('surfaces the reader’s own failure rather than inventing one', async () => {
    const boom: Extractor = async () => {
      throw new ExtractionFailed('that document is encrypted');
    };
    await expect(
      extractDocument({ kind: 'pdf', bytes: Buffer.from('x'), name: 'locked.pdf' }, boom),
    ).rejects.toThrow(/encrypted/);
  });
});
