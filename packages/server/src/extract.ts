import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_DOC_BYTES, MAX_TEXT_BYTES } from '@harness/core';

/*
 * Reading a PDF or a Word document, without letting its bytes near a model.
 *
 * THE RULE THIS PRESERVES. Attachments are `image | text` and nothing else,
 * and three separate sites refuse anything binary against that union. Rather
 * than widening it, a document that arrives is turned into TWO rows at intake:
 *
 *   · an `artifact`  -- the original bytes, downloadable, for the person
 *   · an `attachment` of kind `text` -- what was extracted, for the model
 *
 * So `attachmentsFor` and `withAttachedText` need no changes at all, and raw
 * binary never becomes an attachment row, never becomes a RuntimeImage, and
 * never reaches a prompt. The invariant is structural rather than a filter
 * somebody has to keep getting right.
 *
 * AT INTAKE, NOT AT READ TIME. This runs in `message.send`, while the person
 * who attached the file is still there -- so a scanned page with no text layer
 * is refused to their face rather than discovered mid-run by a bot that then
 * has to explain it. It also happens once instead of on every turn.
 */

export type ExtractableKind = 'pdf' | 'ooxml';

const OOXML = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

/**
 * Is this a document we can read words out of?
 *
 * Deliberately separate from `attachmentKindFor` in core, which is untouched:
 * it still answers `null` for every one of these, and still rejects SVG. This
 * is a different decision, taken before that one, about whether a file has a
 * text form worth extracting.
 */
export function extractableKindFor(mediaType: string): ExtractableKind | null {
  const type = mediaType.split(';')[0]!.trim().toLowerCase();
  if (type === 'application/pdf') return 'pdf';
  return OOXML.has(type) ? 'ooxml' : null;
}

export class ExtractionFailed extends Error {}

/* A large PDF is slow, not infinite. Past this something is wrong with the
   file and no answer is coming. */
const TIMEOUT_MS = 20_000;

function workerPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  /* Built output sits beside this file as .js; running from source it is the
     .ts, which tsx loads. Checked rather than assumed, because a wrong guess
     here fails only at runtime on a user's machine. */
  for (const name of ['extractWorker.js', 'extractWorker.ts']) {
    const candidate = join(here, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new ExtractionFailed('The document reader is missing from this build.');
}

export interface Extractor {
  (input: { kind: ExtractableKind; bytes: Buffer }): Promise<string>;
}

/**
 * Run the worker and get text back.
 *
 * Exported as a value so tests can substitute it -- the same injection shape
 * `fetchImpl` uses in the runtime adapters, and for the same reason: the thing
 * under test is what this module DECIDES, not whether pdfjs works.
 */
export const runWorker: Extractor = ({ kind, bytes }) =>
  new Promise<string>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(workerPath(), {
        workerData: { kind, bytes: new Uint8Array(bytes) },
      });
    } catch (err) {
      reject(new ExtractionFailed(err instanceof Error ? err.message : String(err)));
      return;
    }

    /*
     * The timer is cleared on every exit path. A worker that answers after
     * the timeout has already fired would otherwise be terminated twice, and
     * a timer left running holds the process open.
     */
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new ExtractionFailed('That document took too long to read.'));
    }, TIMEOUT_MS);

    const done = (fn: () => void): void => {
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };

    worker.on('message', (msg: { ok?: boolean; text?: string; error?: string }) => {
      done(() =>
        msg?.ok
          ? resolve(typeof msg.text === 'string' ? msg.text : '')
          : reject(new ExtractionFailed(msg?.error ?? 'that document could not be read')),
      );
    });
    worker.on('error', (err) => done(() => reject(new ExtractionFailed(err.message))));
    worker.on('exit', (code) => {
      /* Only reached when neither message nor error fired first -- a worker
         that died without saying why. */
      if (code !== 0) done(() => reject(new ExtractionFailed('The document reader stopped.')));
    });
  });

export interface ExtractResult {
  text: string;
  truncated: boolean;
}

/**
 * Text from one document, capped and honest about it.
 *
 * `extractor` is injected so a test can drive the decisions without spawning a
 * worker or shipping fixture PDFs for every branch.
 */
export async function extractDocument(
  input: { kind: ExtractableKind; bytes: Buffer; name: string },
  extractor: Extractor = runWorker,
): Promise<ExtractResult> {
  if (input.bytes.length > MAX_DOC_BYTES) {
    const mb = Math.round(MAX_DOC_BYTES / (1024 * 1024));
    throw new ExtractionFailed(
      `${input.name} is larger than ${mb}MB, which is the most a document can be for reading.`,
    );
  }

  let raw: string;
  try {
    raw = await extractor({ kind: input.kind, bytes: input.bytes });
  } catch (err) {
    /*
     * The reader's own words, wrapped in a sentence naming the file.
     *
     * pdfjs says things like "Invalid PDF structure." and fflate says
     * "invalid zip data" -- true, useful to keep, and not written for the
     * person who just dragged a file into a composer. Naming the file is what
     * turns it into something actionable when four were attached at once.
     */
    const why = err instanceof Error ? err.message : String(err);
    throw new ExtractionFailed(`${input.name} could not be read: ${why}`);
  }
  const text = raw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  if (!text) {
    /*
     * The fourth answer the old refusal was one short of. A PDF with no text
     * layer is a picture of a document, and saying "this file is not
     * supported" sends somebody to convert a file that is already the right
     * format. Telling them it is a scan tells them what to do instead.
     */
    throw new ExtractionFailed(
      `${input.name} has no text in it — it is probably a scan. Send a screenshot of the page ` +
        `you want read instead.`,
    );
  }

  if (text.length <= MAX_TEXT_BYTES) return { text, truncated: false };

  /*
   * Truncation is ANNOUNCED INSIDE THE TEXT, not just flagged on the side.
   * `withAttachedText` makes this argument already: a silently halved document
   * is one a model answers about as though it had read the whole thing, with
   * complete confidence and no way for anybody to tell.
   */
  const kept = text.slice(0, MAX_TEXT_BYTES);
  return {
    text: `${kept}\n\n[This document was longer than could be included. The text above is the first ${MAX_TEXT_BYTES.toLocaleString()} characters of it; the rest was not read.]`,
    truncated: true,
  };
}
