import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  attachmentKindFor,
  type InboundAttachment,
} from '@harness/core';

/**
 * Turning a dropped, pasted or picked file into something sendable.
 *
 * WHY THE RULES ARE HERE AS WELL AS IN THE DAEMON
 *
 * They are not duplicated to save the daemon a check — the daemon checks again
 * and its check is the one that counts, because a client is not a security
 * boundary. They are here because of WHEN the answer arrives. A 40MB video
 * refused by the daemon is 40MB read, base64'd, pushed through a socket and
 * rejected, and the person watches a progress-free pause to be told no. The
 * same refusal here is instant and happens while they are still looking at the
 * file they chose.
 *
 * The limits are imported rather than restated so the two cannot drift into
 * disagreeing, which would be worse than having only one of them.
 */

export interface PendingAttachment extends InboundAttachment {
  /** Stable across re-renders, so React can key a list of these. */
  key: string;
  bytes: number;
  kind: 'image' | 'text';
  /** An object URL for a thumbnail, revoked when the attachment is dropped. */
  previewUrl?: string;
}

export class AttachRefused extends Error {}

let seq = 0;

/**
 * Read one file, or explain why not.
 *
 * Async because `FileReader` is, and because a 5MB read is not something to do
 * on the keystroke that dropped it.
 */
export async function readFile(file: File): Promise<PendingAttachment> {
  const kind = attachmentKindFor(file.type);
  if (kind === null) {
    throw new AttachRefused(
      `${file.name || 'That file'} is ${file.type || 'of an unknown type'}, which an agent cannot ` +
        `read. Images and text files work; a PDF or a Word document does not.`,
    );
  }

  const limit = kind === 'image' ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES;
  if (file.size > limit) {
    throw new AttachRefused(
      `${file.name || 'That file'} is ${human(file.size)}, over the ${human(limit)} limit for ` +
        (kind === 'image' ? 'an image.' : 'a text file.'),
    );
  }
  if (file.size === 0) throw new AttachRefused(`${file.name || 'That file'} is empty.`);

  seq += 1;
  const buffer = await file.arrayBuffer();
  return {
    key: `att-${seq}`,
    name: file.name || (kind === 'image' ? 'pasted image' : 'attachment'),
    mediaType: file.type,
    bytes: file.size,
    kind,
    dataBase64: toBase64(new Uint8Array(buffer)),
    // Only for images, and only to show the person what they attached. Revoked
    // by the composer when the chip goes, because an object URL that is never
    // revoked holds the whole file in memory for the life of the document.
    ...(kind === 'image' ? { previewUrl: URL.createObjectURL(file) } : {}),
  };
}

/**
 * Read several, keeping the ones that work and collecting the refusals.
 *
 * A drop of five files where one is a PDF should attach four and say one
 * sentence — not refuse the lot, and not silently drop the PDF. `existing` is
 * counted so the per-message cap is enforced against the real total rather than
 * against this batch.
 */
export async function readFiles(
  files: readonly File[],
  existing: number,
): Promise<{ attachments: PendingAttachment[]; refusals: string[] }> {
  const attachments: PendingAttachment[] = [];
  const refusals: string[] = [];
  let room = MAX_ATTACHMENTS_PER_MESSAGE - existing;

  for (const file of files) {
    if (room <= 0) {
      refusals.push(
        `A message may carry ${MAX_ATTACHMENTS_PER_MESSAGE} attachments, so ${file.name} was not added.`,
      );
      continue;
    }
    try {
      attachments.push(await readFile(file));
      room -= 1;
    } catch (err) {
      refusals.push(err instanceof AttachRefused ? err.message : String(err));
    }
  }
  return { attachments, refusals };
}

/**
 * Base64 without a data-URL prefix, in chunks.
 *
 * `String.fromCharCode(...bytes)` on a 5MB array is a five-million-argument
 * call and throws `RangeError: too many arguments` in every engine that has a
 * stack. The chunk size is arbitrary and small enough to be safe everywhere.
 */
function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** What a person would call this size. */
export function human(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/**
 * The files on a paste or drop, ignoring everything that is not one.
 *
 * A paste carries the same content several ways — an image copied from a
 * browser arrives as a file AND as `text/html` AND as `text/plain` — and taking
 * all of them would attach a screenshot and also paste a URL into the message.
 * A file wins where there is one.
 */
export function filesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  const out: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) out.push(file);
  }
  return out;
}
