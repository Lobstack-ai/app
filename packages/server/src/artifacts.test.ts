import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ArtifactRefused,
  acceptArtifact,
  displayName,
  mediaTypeFor,
  readInside,
  storeArtifact,
} from './artifacts.js';

const DIRS: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'artifacts-'));
  DIRS.push(d);
  return d;
};
afterEach(() => {
  while (DIRS.length) rmSync(DIRS.pop() as string, { recursive: true, force: true });
});

describe('acceptArtifact', () => {
  it('refuses an oversized file before anything is written', () => {
    /* The rule attachments.ts states and this inherits: a cap enforced after
       the write is a cap that already filled the disk. */
    const huge = Buffer.alloc(65 * 1024 * 1024);
    expect(() => acceptArtifact({ name: 'big.mp4', data: huge })).toThrow(ArtifactRefused);
  });

  it('refuses an empty file', () => {
    expect(() => acceptArtifact({ name: 'x.txt', data: Buffer.alloc(0) })).toThrow(ArtifactRefused);
  });

  it('content-addresses, so the same bytes store once', () => {
    const dir = tmp();
    const a = acceptArtifact({ name: 'one.txt', data: Buffer.from('hello') });
    const b = acceptArtifact({ name: 'two.txt', data: Buffer.from('hello') });
    expect(a.sha256).toBe(b.sha256);
    expect(storeArtifact(dir, a).deduped).toBe(false);
    /* Different name, same bytes: one file. The name lives on the row. */
    expect(storeArtifact(dir, b).deduped).toBe(true);
  });
});

describe('displayName', () => {
  it('keeps a filename a filename, never a path', () => {
    /*
     * The bytes are stored under their content hash, so this never reaches
     * the filesystem. It IS rendered in a thread and used as a download
     * filename, and `../../etc/passwd` in a Content-Disposition header is its
     * own small problem.
     */
    expect(displayName('../../etc/passwd')).toBe('passwd');
    expect(displayName('a/b/c.pdf')).toBe('c.pdf');
    expect(displayName('C:\\Users\\me\\report.pdf')).toBe('report.pdf');
    expect(displayName('re\u0000port.pdf')).toBe('report.pdf');
    expect(displayName('   ')).toBe('file');
  });
});

describe('mediaTypeFor', () => {
  it('answers octet-stream for anything it does not know', () => {
    expect(mediaTypeFor('report.pdf')).toBe('application/pdf');
    expect(mediaTypeFor('clip.mp4')).toBe('video/mp4');
    /* The honest answer and the safe one. */
    expect(mediaTypeFor('thing.wat')).toBe('application/octet-stream');
    expect(mediaTypeFor('noextension')).toBe('application/octet-stream');
  });
});

/*
 * THE SECURITY BOUNDARY OF THE WHOLE FEATURE.
 *
 * `post_file` is a filesystem read whose result lands in a conversation, and
 * the unattended auto-approve for artifacts rests entirely on this being
 * right. Get it wrong and a bot posts a credential file into a thread at 6am
 * with nobody watching.
 */
describe('readInside', () => {
  it('reads a file inside the root', () => {
    const root = tmp();
    writeFileSync(join(root, 'report.txt'), 'the report');
    expect(readInside(root, 'report.txt').toString()).toBe('the report');
    expect(readInside(root, './report.txt').toString()).toBe('the report');
  });

  it('reads a file in a subdirectory', () => {
    const root = tmp();
    mkdirSync(join(root, 'out'));
    writeFileSync(join(root, 'out', 'r.txt'), 'nested');
    expect(readInside(root, 'out/r.txt').toString()).toBe('nested');
  });

  it('refuses a path that climbs out with ..', () => {
    const root = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'secret.txt'), 'vault key');
    expect(() => readInside(root, `../${join(outside, 'secret.txt')}`)).toThrow(ArtifactRefused);
    expect(() => readInside(root, '/etc/passwd')).toThrow(ArtifactRefused);
  });

  it('refuses a SYMLINK pointing out of the root', () => {
    /*
     * THE ONE THAT MATTERS. `resolve()` alone collapses `..` and stops the
     * obvious attack; it does not stop this one, because a symlink inside the
     * worktree resolves to a path that still starts with the root. Only asking
     * the filesystem where it actually goes catches it -- which is why this
     * uses realpath on both sides and not a string prefix.
     */
    const root = tmp();
    const outside = tmp();
    const secret = join(outside, 'vault.json');
    writeFileSync(secret, '{"key":"do not post me"}');
    symlinkSync(secret, join(root, 'innocent.json'));

    expect(() => readInside(root, 'innocent.json')).toThrow(ArtifactRefused);
  });

  it('refuses a symlinked directory that escapes', () => {
    const root = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'vault.json'), 'secret');
    symlinkSync(outside, join(root, 'elsewhere'));
    expect(() => readInside(root, 'elsewhere/vault.json')).toThrow(ArtifactRefused);
  });

  it('refuses a directory, and a file that is not there', () => {
    const root = tmp();
    mkdirSync(join(root, 'adir'));
    expect(() => readInside(root, 'adir')).toThrow(ArtifactRefused);
    expect(() => readInside(root, 'nope.txt')).toThrow(ArtifactRefused);
  });

  it('does not tell the model where a refused path resolved to', () => {
    /* The refusal is read by the model. Naming the resolved path hands it a
       working oracle for probing the filesystem one guess at a time. */
    const root = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'vault.json'), 'secret');
    symlinkSync(join(outside, 'vault.json'), join(root, 'link.json'));
    try {
      readInside(root, 'link.json');
      throw new Error('should have refused');
    } catch (err) {
      expect(err).toBeInstanceOf(ArtifactRefused);
      expect((err as Error).message).not.toContain(outside);
    }
  });
});
