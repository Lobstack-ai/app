import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { MAX_ARTIFACT_BYTES } from '@harness/core';
import { attachmentsDir } from './attachments.js';

/*
 * An artifact is a file in a thread, for a human.
 *
 * That sentence is the whole design, and the thing it is deliberately NOT is
 * an attachment. Attachments are model input: `image | text`, capped in
 * tokens, and read by `attachmentsFor` and `withAttachedText` on their way
 * into a prompt. Artifacts are read by nothing in the prompt path at all, so
 * a 40MB video row cannot become tokens by accident -- not because a filter is
 * careful about it, but because there is no code path that would.
 *
 * They share a blob directory on purpose (one store, one HTTP route, one
 * dedup). The cost of sharing it is that "is anything still using these bytes"
 * has to be asked of both tables -- `store.blobReferences`, never one repo's
 * own count.
 */

/** Why an artifact was refused, phrased for the person who will read it. */
export class ArtifactRefused extends Error {}

export interface AcceptedArtifact {
  name: string;
  mediaType: string;
  bytes: number;
  sha256: string;
  data: Buffer;
}

/**
 * A display name, and only ever a display name.
 *
 * The file on disk is named by its content hash, so nothing here reaches the
 * filesystem -- that is the property that makes a model-supplied filename safe
 * at all. This strips separators and control characters anyway, because the
 * name is also rendered in a thread and set as a download filename, and
 * `../../etc/passwd` in a Content-Disposition header is its own small problem.
 */
export function displayName(raw: string): string {
  /* The LAST segment, not the whole thing with separators rewritten. A
     display name for `../../etc/passwd` is `passwd`; mangling it to
     `-..-etc-passwd` keeps the attempt visible in the UI for no benefit. */
  const last = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = last
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/^\.+/, '')
    .replace(/["']/g, '')
    .trim()
    .slice(0, 120);
  return cleaned || 'file';
}

/**
 * Check an artifact against every rule, before any of it is written.
 *
 * Returns the accepted form rather than mutating, so there is no path where a
 * file is written and then found to be too big -- the same shape as
 * `attachments.accept`, and for the same reason it gives there: a cap enforced
 * after the write is a cap that already filled the disk.
 */
export function acceptArtifact(input: {
  name: string;
  mediaType?: string;
  data: Buffer;
}): AcceptedArtifact {
  if (input.data.length === 0) throw new ArtifactRefused('That file is empty.');
  if (input.data.length > MAX_ARTIFACT_BYTES) {
    const mb = Math.round(MAX_ARTIFACT_BYTES / (1024 * 1024));
    throw new ArtifactRefused(`That file is larger than ${mb}MB, which is the most one can be.`);
  }
  return {
    name: displayName(input.name),
    mediaType: input.mediaType?.trim() || 'application/octet-stream',
    bytes: input.data.length,
    sha256: createHash('sha256').update(input.data).digest('hex'),
    data: input.data,
  };
}

/**
 * Write the bytes. Idempotent, atomic, and shared with attachments.
 *
 * Identical in shape to `attachments.store` because it IS the same store --
 * same directory, same content addressing, same temp-then-rename so a reader
 * never opens a half-written file.
 */
export function storeArtifact(workspaceDir: string, accepted: AcceptedArtifact): { deduped: boolean } {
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
 * Read a file the bot named, from inside the bot's own working directory.
 *
 * THIS FUNCTION IS THE SECURITY BOUNDARY OF THE WHOLE FEATURE.
 *
 * `post_file` is a filesystem read whose result lands in a conversation, and
 * the unattended auto-approve for artifacts (see `applyApprovalPolicy`) rests
 * entirely on it being right. Get it wrong and a bot posts `vault.json` into a
 * thread at 6am with nobody watching.
 *
 * REALPATH, NOT A STRING PREFIX. `resolve()` collapses `..`, which stops the
 * obvious attack and not the real one: a symlink inside the worktree pointing
 * at `~/.ssh` resolves to a path that still starts with the root, and only
 * asking the filesystem where it actually goes catches it. Both sides are
 * realpathed, because the root itself may be reached through a symlink (macOS
 * `/tmp` is one) and comparing a resolved path to an unresolved root fails
 * every time on those machines.
 */
export function readInside(root: string, relative: string): Buffer {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    throw new ArtifactRefused('There is no working directory to read files from yet.');
  }

  const candidate = resolve(realRoot, relative);
  let real: string;
  try {
    real = realpathSync(candidate);
  } catch {
    throw new ArtifactRefused(`There is no file at ${relative}.`);
  }

  if (real !== realRoot && !real.startsWith(realRoot + sep)) {
    /*
     * Deliberately does not say where it resolved to. The refusal is read by
     * the model, which would otherwise be handed a working oracle for probing
     * the filesystem one guess at a time.
     */
    throw new ArtifactRefused(
      'That path is outside your working directory. You can only post files from where you work.',
    );
  }

  const stat = statSync(real);
  if (!stat.isFile()) throw new ArtifactRefused(`${relative} is not a file.`);
  /* Checked from the stat, BEFORE reading: a 4GB file refused after being
     loaded into memory is a refusal that already did the damage. */
  if (stat.size > MAX_ARTIFACT_BYTES) {
    const mb = Math.round(MAX_ARTIFACT_BYTES / (1024 * 1024));
    throw new ArtifactRefused(`${relative} is larger than ${mb}MB, which is the most one can be.`);
  }
  return readFileSync(real);
}

/**
 * Guess a media type from a filename.
 *
 * Only for the Content-Type stored on the row -- the HTTP route never echoes
 * it, and the UI only previews types that pass its own allow-list, so a wrong
 * guess here is cosmetic rather than a hole. Unknown means octet-stream, which
 * is the honest answer and the safe one.
 */
export function mediaTypeFor(name: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  return MEDIA_TYPES[ext] ?? 'application/octet-stream';
}

const MEDIA_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  csv: 'text/csv',
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  /* Data and documents a bot writes as text (post_file `content`). */
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  ics: 'text/calendar',
  vcf: 'text/vcard',
  ipynb: 'application/x-ipynb+json',
  mmd: 'text/vnd.mermaid',
  tex: 'application/x-tex',
  bib: 'application/x-bibtex',
  rtf: 'application/rtf',
  log: 'text/plain',
  ini: 'text/plain',
  /* Code. Text types, so a download opens in an editor rather than running. */
  py: 'text/x-python',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  jsx: 'text/javascript',
  ts: 'text/x-typescript',
  tsx: 'text/x-typescript',
  css: 'text/css',
  scss: 'text/x-scss',
  sql: 'application/sql',
  sh: 'text/x-shellscript',
  bash: 'text/x-shellscript',
  ps1: 'text/x-powershell',
  go: 'text/x-go',
  rs: 'text/x-rust',
  java: 'text/x-java',
  kt: 'text/x-kotlin',
  swift: 'text/x-swift',
  c: 'text/x-c',
  h: 'text/x-c',
  cpp: 'text/x-c++',
  hpp: 'text/x-c++',
  cs: 'text/x-csharp',
  rb: 'text/x-ruby',
  php: 'text/x-php',
  r: 'text/x-r',
  lua: 'text/x-lua',
  dart: 'text/x-dart',
  scala: 'text/x-scala',
  sol: 'text/x-solidity',
  graphql: 'application/graphql',
  proto: 'text/x-protobuf',
  dockerfile: 'text/x-dockerfile',
  tf: 'text/x-terraform',
  vue: 'text/x-vue',
  svelte: 'text/x-svelte',
};
