import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  attachmentKindFor,
  type AttachmentKind,
} from '@harness/core';

/**
 * Where an attachment's bytes live, and what is allowed to become one.
 *
 * The row is in the workspace database; the content is here, on disk, named by
 * its own SHA-256 under `<workspace>/attachments/`. See the V8 migration for
 * why the bytes are not in SQLite.
 *
 * WHAT MAKES THIS SAFE
 *
 * The filename is the hash, so nothing a person types reaches the filesystem.
 * A file called `../../harness.db` is stored as
 * `attachments/9f86d0818...` like everything else, and the name it was given
 * survives only as a column to display. That is the whole of the path-traversal
 * story, and it is a property of the design rather than of a sanitiser that has
 * to be right every time.
 *
 * Size is checked before anything is written, not after. A cap enforced after
 * the write is a cap that still filled the disk.
 */

const SHA256_HEX = /^[0-9a-f]{64}$/;

export interface InboundAttachment {
  name: string;
  mediaType: string;
  /** Raw content, already decoded from whatever the transport used. */
  data: Uint8Array;
}

export interface AcceptedAttachment extends InboundAttachment {
  kind: AttachmentKind;
  sha256: string;
}

/** Why an attachment was not accepted, phrased for the person who attached it. */
export class AttachmentRefused extends Error {}

export function attachmentsDir(workspaceDir: string): string {
  return join(workspaceDir, 'attachments');
}

/**
 * Check one attachment against every rule, before any of them is stored.
 *
 * Returns the accepted form rather than mutating, so a caller cannot half-apply
 * the rules: there is no path where a file is written and then found to be too
 * big.
 */
export function accept(input: InboundAttachment): AcceptedAttachment {
  const name = input.name.trim() || 'attachment';
  const kind = attachmentKindFor(input.mediaType);

  if (kind === null) {
    /*
     * Refused with the type named, and deliberately not "converted".
     *
     * A PDF that reaches a model as base64 is a large number of tokens spent
     * on a container format. A PDF that reaches it as nothing at all is worse:
     * the bot answers as though the file were empty, confidently, and neither
     * the person nor the bot can tell that is what happened. A sentence is the
     * honest third option.
     */
    throw new AttachmentRefused(
      `${name} is ${input.mediaType || 'of an unknown type'}, which an agent cannot read. ` +
        `Images and text files work — a PDF or a Word document does not, and sending one ` +
        `anyway would mean the agent answered as though it were empty.`,
    );
  }

  const limit = kind === 'image' ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES;
  if (input.data.byteLength > limit) {
    throw new AttachmentRefused(
      `${name} is ${mb(input.data.byteLength)} and the limit for ${
        kind === 'image' ? 'an image' : 'a text file'
      } is ${mb(limit)}. ` +
        (kind === 'image'
          ? 'A model sees a downscaled copy anyway, so a smaller one costs you nothing.'
          : 'It goes into the prompt, so a long file is spent from the context window.'),
    );
  }

  if (input.data.byteLength === 0) {
    throw new AttachmentRefused(`${name} is empty.`);
  }

  return {
    name,
    mediaType: input.mediaType,
    data: input.data,
    kind,
    sha256: createHash('sha256').update(input.data).digest('hex'),
  };
}

/** Check the whole set, so the count rule is reported once rather than per file. */
export function acceptAll(inputs: readonly InboundAttachment[]): AcceptedAttachment[] {
  if (inputs.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new AttachmentRefused(
      `${inputs.length} attachments is more than the ${MAX_ATTACHMENTS_PER_MESSAGE} a message ` +
        `may carry. Every one of them is spent from a context window, or billed as tokens.`,
    );
  }
  return inputs.map(accept);
}

/**
 * Write the content, and return whether it was already there.
 *
 * Idempotent by construction: the same bytes produce the same name, so a second
 * write of the same screenshot is a no-op. Written to a temporary name and
 * renamed, because a reader that opens a half-written file gets a corrupt image
 * rather than an error, and `rename` within a directory is atomic.
 */
export function store(workspaceDir: string, accepted: AcceptedAttachment): { deduped: boolean } {
  const dir = attachmentsDir(workspaceDir);
  mkdirSync(dir, { recursive: true });
  const final = join(dir, accepted.sha256);
  if (existsSync(final)) return { deduped: true };

  const temp = `${final}.${process.pid}.tmp`;
  writeFileSync(temp, accepted.data, { mode: 0o600 });
  renameSync(temp, final);
  return { deduped: false };
}

/**
 * Read content back by hash.
 *
 * The hash is validated as 64 hex characters before it is joined to a path.
 * Content addressing means a well-behaved caller can only ever pass a hash —
 * this is here for the caller that is not well-behaved, because the HTTP route
 * that serves these takes its argument from a URL.
 */
export function read(workspaceDir: string, sha256: string): Buffer | null {
  if (!SHA256_HEX.test(sha256)) return null;
  const path = join(attachmentsDir(workspaceDir), sha256);
  if (!existsSync(path) || !statSync(path).isFile()) return null;
  return readFileSync(path);
}

function mb(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.round(bytes / 1024)} KB`;
}
