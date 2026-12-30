import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep, win32 } from 'node:path';
import type { LocalToolSpec, Repo } from '@harness/core';
import { baseName, isEnvFileName, unifiedDiff } from '@harness/core';

/**
 * Changing a file, with the change on the card before it is made.
 *
 * Before these existed, a bot on the Gateway changed files the only way it
 * could: through `shell`. On Windows that is cmd.exe, where writing a
 * multi-line README is a fight with quoting that the model loses often enough
 * to matter -- and when it wins, the person approving it read an `echo`, not a
 * change. These two tools make the change the thing on the card: a unified
 * diff of the file as it is on disk now against what it will be.
 *
 * WHAT HOLDS THEM IN PLACE
 *
 * 1. `kind: 'write'`, `readOnly: false`. The card draws the diff, and in an
 *    unattended run `applyApprovalPolicy` denies a write like every other
 *    non-read-only call unless the bot is on "Never ask". Nothing here
 *    loosens that.
 *
 * 2. `targetFor` is the one file, repo-relative, forward slashes. "Always
 *    allow" is keyed on the target (see `ruleFor`), so the most one click can
 *    grant is further changes to that same file for the rest of the session.
 *
 * 3. The path stays inside the worktree. Absolute paths, `..`, anything under
 *    `.git`, and a symlink that leads out are all refused -- realpath on the
 *    nearest existing ancestor, never a string prefix (lesson 22). A refusal
 *    does not say where a path resolved to (lesson 23).
 *
 * 4. What is written is what was shown. The diff is computed from disk when the
 *    card is built, and computed again when the person has said yes; if the two
 *    differ, the file moved underneath the card and nothing is written. Diff
 *    equality is the right test and not a content hash: an edit elsewhere in
 *    the file that leaves this hunk as shown is kept, while an overwrite that
 *    would now silently revert somebody's change is refused.
 *
 * LINE ENDINGS. A Windows checkout is usually CRLF. The model writes LF. A file
 * that is CRLF throughout is matched and diffed as LF and written back as CRLF,
 * so the card shows the change and not four hundred invisible ones. A file
 * with mixed endings is left exactly as it is, byte for byte, outside the
 * change. A byte-order mark is kept. A new file, or one that already ended with
 * a newline, ends with one.
 */

/** Past this, a diff on a card is not something a person can review. */
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_WHY = 120;

export interface FileToolContext {
  repo: Repo;
  /** The thread's worktree -- the same `cwd` the shell runs in. */
  cwd: string;
}

/** A refusal the model reads. Says what to do next; never where a path led. */
export class FileToolRefused extends Error {}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * `path` as repo-relative, forward-slash segments, or a reason it cannot be.
 *
 * Pure: no filesystem. `targetFor` uses this, and it has to be cheap and
 * unable to throw.
 */
export function repoRelative(raw: unknown): { rel: string; segments: string[] } | { error: string } {
  const path = asString(raw).trim();
  if (!path) return { error: 'path was empty.' };
  if (path.includes('\0')) return { error: 'That path is not a valid file name.' };
  // Both spellings on every platform: a model on Linux can still be handed a
  // Windows path, and `C:foo` is drive-relative, which isAbsolute calls relative.
  if (isAbsolute(path) || win32.isAbsolute(path) || /^[A-Za-z]:/.test(path)) {
    return { error: 'Give a path relative to the repository root, not an absolute one.' };
  }
  const segments = path.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  if (segments.length === 0) return { error: 'path does not name a file.' };
  if (segments.some((s) => s === '..')) {
    return { error: 'Give a path inside the repository, without "..".' };
  }
  // Case-insensitively: `.GIT` is the same directory on Windows and macOS.
  if (segments.some((s) => s.toLowerCase() === '.git')) {
    return { error: 'Files under .git are not changed with this tool. Use git through shell.' };
  }
  return { rel: segments.join('/'), segments };
}

/** Inside `root` and not in its `.git`, both already realpathed. */
export function insideWorktree(realRoot: string, real: string): boolean {
  const rel = relative(realRoot, real);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
  return rel.split(sep)[0]?.toLowerCase() !== '.git';
}

const OUTSIDE = 'That path is outside the repository. Only files in your checkout can be changed.';

/**
 * Where `rel` really is on disk, checked against symlinks.
 *
 * The file itself when it exists -- a symlink named README.md pointing at
 * ~/.ssh/config is the attack, so it is realpathed, not trusted. Otherwise the
 * nearest ancestor that exists, so that `mkdir -p` below it creates plain
 * directories under a place already proven to be inside.
 */
function locate(root: string, segments: string[]): { abs: string; exists: boolean } {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    throw new FileToolRefused('There is no checkout to change files in yet.');
  }
  const abs = join(realRoot, ...segments);

  let exists = false;
  try {
    lstatSync(abs);
    exists = true;
  } catch {
    /* a new file */
  }

  if (exists) {
    let real: string;
    try {
      real = realpathSync(abs);
    } catch {
      // A dangling symlink: it exists and leads nowhere we can check.
      throw new FileToolRefused(OUTSIDE);
    }
    if (!insideWorktree(realRoot, real)) throw new FileToolRefused(OUTSIDE);
    return { abs: real, exists: true };
  }

  let probe = dirname(abs);
  for (;;) {
    let real: string | null = null;
    try {
      real = realpathSync(probe);
    } catch {
      // Not there yet, so go up -- unless it IS there and leads nowhere: a
      // dangling link as a parent folder is a way out once `mkdir -p` or the
      // write follows it.
      if (lstatSync(probe, { throwIfNoEntry: false })) throw new FileToolRefused(OUTSIDE);
    }
    if (real !== null) {
      if (!insideWorktree(realRoot, real)) throw new FileToolRefused(OUTSIDE);
      const rest = relative(probe, abs);
      return { abs: join(real, rest), exists: false };
    }
    const up = dirname(probe);
    if (up === probe) throw new FileToolRefused(OUTSIDE);
    probe = up;
  }
}

/** A file's text, and how to put it back the way it was stored. */
interface Stored {
  /** Text with a CRLF-throughout file turned to LF. What is matched and diffed. */
  text: string;
  crlf: boolean;
  bom: boolean;
}

function readText(abs: string, rel: string): Stored {
  // `abs` is already realpathed, so this is the file itself and not a link.
  const stat = statSync(abs);
  if (!stat.isFile()) throw new FileToolRefused(`${rel} is not a file.`);
  // From the stat, before reading: see `readInside` on refusing after the damage.
  if (stat.size > MAX_FILE_BYTES) {
    throw new FileToolRefused(`${rel} is larger than 1MB, which is too big to review as a diff.`);
  }
  const buf = readFileSync(abs);
  if (buf.includes(0)) {
    throw new FileToolRefused(`${rel} is a binary file. These tools change text files.`);
  }
  let text = buf.toString('utf8');
  const bom = text.startsWith('﻿');
  if (bom) text = text.slice(1);
  const crlf = text.includes('\r\n') && !/(^|[^\r])\n/.test(text);
  return { text: crlf ? text.replace(/\r\n/g, '\n') : text, crlf, bom };
}

function toBytes(text: string, stored: Pick<Stored, 'crlf' | 'bom'>): Buffer {
  const body = stored.crlf ? text.replace(/\n/g, '\r\n') : text;
  return Buffer.from((stored.bom ? '﻿' : '') + body, 'utf8');
}

/** What a call would do: the diff for the card, and the bytes that match it. */
interface Plan {
  rel: string;
  abs: string;
  created: boolean;
  diff: string;
  bytes: Buffer;
}

function resolvePath(raw: unknown): { rel: string; segments: string[] } {
  const r = repoRelative(raw);
  if ('error' in r) throw new FileToolRefused(r.error);
  return r;
}

interface Edit {
  old_text?: unknown;
  new_text?: unknown;
}
const MAX_EDITS = 60;

/** The line in the file most like the first one asked for, so a near miss can be put right without reading it all again. */
function nearest(text: string, wanted: string): string {
  const words = (l: string): Set<string> => new Set(l.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []);
  const first = wanted.split('\n').find((l) => l.trim().length > 2) ?? '';
  const want = words(first);
  if (want.size < 2) return '';
  const lines = text.split('\n');
  let best = -1;
  let most = 0.5;
  lines.forEach((l, i) => {
    const has = words(l);
    const share = [...want].filter((w) => has.has(w)).length / Math.max(want.size, has.size, 1);
    if (share > most) [best, most] = [i, share];
  });
  if (best < 0) return '';
  const from = Math.max(0, best - 1);
  return ` The closest place is line ${best + 1}:\n${lines.slice(from, best + 1 + Math.min(12, wanted.split('\n').length)).join('\n')}`;
}

/** One replacement. `where` names it when there are several. */
function replaceOnce(text: string, e: Edit, crlf: boolean, rel: string, where: string): string {
  const oldRaw = asString(e.old_text);
  const newRaw = typeof e.new_text === 'string' ? e.new_text : null;
  if (!oldRaw) {
    throw new FileToolRefused(`${where}old_text was empty. Give the exact text to replace, copied from the file.`);
  }
  if (newRaw === null) throw new FileToolRefused(`${where}new_text is required. Use "" to delete old_text.`);
  // The model writes LF; in a CRLF file it is compared as the file is read.
  const oldText = crlf ? oldRaw.replace(/\r\n/g, '\n') : oldRaw;
  const newText = crlf ? newRaw.replace(/\r\n/g, '\n') : newRaw;

  const at = text.indexOf(oldText);
  if (at === -1) {
    throw new FileToolRefused(
      `${where}old_text was not found in ${rel}. Nothing was changed. Copy the text exactly, including spaces and indentation.${isEnvFileName(rel.split('/').at(-1) ?? rel) ? '' : nearest(text, oldText)}`,
    );
  }
  // Overlapping matches count: "aa" in "aaa" is two places, and either is a guess.
  let count = 0;
  for (let i = at; i !== -1; i = text.indexOf(oldText, i + 1)) count += 1;
  if (count > 1) {
    throw new FileToolRefused(
      `${where}old_text appears ${count} times in ${rel}. Nothing was changed. Include more of the surrounding lines ` +
        'so it matches exactly one place.',
    );
  }
  return text.slice(0, at) + newText + text.slice(at + oldText.length);
}

function planEdit(root: string, args: unknown): Plan {
  const a = (args ?? {}) as { path?: unknown; old_text?: unknown; new_text?: unknown; edits?: unknown };
  const { rel, segments } = resolvePath(a.path);
  const { abs, exists } = locate(root, segments);
  if (!exists) {
    throw new FileToolRefused(`There is no file at ${rel}. Use write_file to create one.`);
  }
  const stored = readText(abs, rel);

  const list = Array.isArray(a.edits) && a.edits.length ? a.edits : [{ old_text: a.old_text, new_text: a.new_text }];
  if (list.length > MAX_EDITS) throw new FileToolRefused(`That is ${list.length} edits in one call. Make at most ${MAX_EDITS}, or replace the file with write_file.`);
  /* All of them or none: a file is never left with half of a change. Each sees what the ones before it did. */
  let after = stored.text;
  list.forEach((e, i) => {
    after = replaceOnce(after, (e ?? {}) as Edit, stored.crlf, rel, list.length > 1 ? `Edit ${i + 1} of ${list.length}: ` : '');
  });
  refuseHidden(rel, stored.text, after);
  if (after === stored.text) throw new FileToolRefused(`That change leaves ${rel} exactly as it is.`);
  return {
    rel,
    abs,
    created: false,
    diff: unifiedDiff({ path: rel, before: stored.text, after }),
    bytes: toBytes(after, stored),
  };
}

function planWrite(root: string, args: unknown): Plan {
  const a = (args ?? {}) as { path?: unknown; content?: unknown };
  const { rel, segments } = resolvePath(a.path);
  if (typeof a.content !== 'string') throw new FileToolRefused('content is required.');
  const { abs, exists } = locate(root, segments);

  const stored: Stored | null = exists ? readText(abs, rel) : null;
  // A new file keeps the endings it was given; an existing one keeps its own.
  const crlf = stored ? stored.crlf : a.content.includes('\r\n') && !/(^|[^\r])\n/.test(a.content);
  let after = crlf ? a.content.replace(/\r\n/g, '\n') : a.content;
  const endsWithNewline = stored === null || stored.text === '' || stored.text.endsWith('\n');
  if (after !== '' && endsWithNewline && !after.endsWith('\n')) after += '\n';
  if (Buffer.byteLength(after, 'utf8') > MAX_FILE_BYTES) {
    throw new FileToolRefused('content is larger than 1MB, which is too big to review as a diff.');
  }
  refuseHidden(rel, stored?.text ?? '', after);
  if (stored && after === stored.text) {
    throw new FileToolRefused(`${rel} already has exactly this content.`);
  }
  return {
    rel,
    abs,
    created: !exists,
    diff: unifiedDiff({ path: rel, before: stored ? stored.text : null, after }) || emptyFileDiff(rel),
    bytes: toBytes(after, { crlf, bom: stored?.bom ?? false }),
  };
}

/**
 * A `.env` file is read with its values hidden, so writing back what was read
 * would replace every real password with the word that hid it.
 */
function refuseHidden(rel: string, before: string, after: string): void {
  if (!isEnvFileName(baseName(rel))) return;
  const count = (t: string): number => t.match(/\[(?:hidden|redacted)\]/g)?.length ?? 0;
  if (count(after) > count(before)) {
    throw new FileToolRefused(
      `The values in ${rel} are hidden from you, and this would write the word that hides them over the real ones. ` +
        'To add or change one setting, use edit_file on a line whose value you know, or on a comment or a name.',
    );
  }
}

/** A new, empty file has no lines to diff, and still deserves a card that says so. */
function emptyFileDiff(rel: string): string {
  return `new file mode 100644\n--- /dev/null\n+++ b/${rel}\n`;
}

/**
 * Write what the plan says, if it is still what the person was shown.
 *
 * `shown` is absent when nothing was: an engine that did not ask. Then there is
 * no card for the file to have moved underneath.
 */
function apply(plan: Plan, shown: { detail: string } | undefined): Record<string, unknown> {
  if (shown && shown.detail !== plan.diff) {
    throw new FileToolRefused(
      `${plan.rel} changed on disk after this change was shown for approval, so nothing was ` +
        'written. Read the file again and propose the change afresh.',
    );
  }
  if (plan.created) mkdirSync(dirname(plan.abs), { recursive: true });
  writeFileSync(plan.abs, plan.bytes);
  return { ok: true, path: plan.rel, created: plan.created, bytes: plan.bytes.length };
}

/** A text file in the project, for a tool that works on one it is given the path of. */
export function readProjectText(root: string, path: unknown): { rel: string; text: string } {
  const { rel, segments } = resolvePath(path);
  const { abs, exists } = locate(root, segments);
  if (!exists) throw new FileToolRefused(`There is no file at ${rel}.`);
  /* What a tool says about a file can hold pieces of it. */
  if (isEnvFileName(rel.split('/').at(-1) ?? rel)) throw new FileToolRefused(`${rel} holds passwords and keys, so it isn’t opened here.`);
  return { rel, text: readText(abs, rel).text };
}

/** The card's heading: the model's reason, when it gave one. */
function headingFor(args: unknown, fallback: (rel: string) => string): string {
  const a = (args ?? {}) as { why?: unknown; path?: unknown };
  const why = asString(a.why).replace(/\s+/g, ' ').trim();
  if (why) return why.length > MAX_WHY ? `${why.slice(0, MAX_WHY - 1).trimEnd()}…` : why;
  const r = repoRelative(a.path);
  return fallback('error' in r ? asString(a.path).trim() || 'a file' : r.rel);
}

function targetFor(args: unknown): string {
  const r = repoRelative((args as { path?: unknown } | null)?.path);
  // Empty falls back to the tool name in `targetForCall`; the call is refused anyway.
  return 'error' in r ? '' : r.rel;
}

const WHY = {
  type: 'string',
  description: 'One short line on what this change is for. Shown to the person as the heading.',
};

export function buildFileTools(ctx: FileToolContext): LocalToolSpec[] {
  const where = `in the ${ctx.repo.name} repository`;
  const seen =
    'A person sees the change as a diff and approves it before anything is written, so keep ' +
    'each call to one coherent change.';
  return [
    {
      name: 'edit_file',
      kind: 'write',
      readOnly: false,
      description:
        `Change part of a file ${where}: replace exact pieces of text with others. ` +
        'Make every change to one file in ONE call, as a list in `edits`: they are made in order, all of them or none. ' +
        'Each `old_text` must appear exactly once in the file -- copy it from the file, with its ' +
        'indentation, and include enough surrounding lines to make it unique. ' +
        `${seen} Use write_file to create a file or replace all of it.`,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative to the repository root, e.g. "src/app.ts".' },
          edits: {
            type: 'array',
            description: 'Every change to this file, in order.',
            items: {
              type: 'object',
              properties: {
                old_text: { type: 'string', description: 'The exact text to replace. Must occur once.' },
                new_text: { type: 'string', description: 'What replaces it. "" deletes it.' },
              },
              required: ['old_text', 'new_text'],
            },
          },
          old_text: { type: 'string', description: 'For a single change, instead of `edits`: the exact text to replace.' },
          new_text: { type: 'string', description: 'With old_text: what replaces it.' },
          why: WHY,
        },
        required: ['path'],
      },
      targetFor,
      intentionFor: (args) => headingFor(args, (rel) => `Change ${rel}`),
      detailFor: async (args) => planEdit(ctx.cwd, args).diff,
      handler: async (args, shown) => apply(planEdit(ctx.cwd, args), shown),
    },
    {
      name: 'write_file',
      kind: 'write',
      readOnly: false,
      description:
        `Create a file ${where}, or replace everything in one. Missing folders are created. ` +
        `${seen} To change part of an existing file, use edit_file instead.`,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative to the repository root, e.g. "docs/brief.md".' },
          content: { type: 'string', description: 'The whole file.' },
          why: WHY,
        },
        required: ['path', 'content'],
      },
      targetFor,
      intentionFor: (args) =>
        headingFor(args, (rel) => {
          const r = repoRelative(rel);
          const there = !('error' in r) && existsSync(join(ctx.cwd, ...r.segments));
          return `${there ? 'Change' : 'Create'} ${rel}`;
        }),
      detailFor: async (args) => planWrite(ctx.cwd, args).diff,
      handler: async (args, shown) => apply(planWrite(ctx.cwd, args), shown),
    },
  ];
}
