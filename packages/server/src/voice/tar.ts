/**
 * Enough of tar to get three files out of an npm package.
 *
 * WHY THIS EXISTS RATHER THAN A DEPENDENCY
 *
 * The speech runtime — transformers.js and one ONNX WebAssembly binary — is
 * fetched on demand rather than depended on. Depending on it would put
 * `onnxruntime-node` (288 MB, and a postinstall that reaches for a 694 MB CUDA
 * provider) into every contributor's `node_modules` and every CI run, to ship
 * none of it: the browser build never touches that package. The registry hands
 * out `.tgz`, so something has to read one, and a tar dependency to avoid a
 * tar reader is a poor trade for fifteen lines.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO
 *
 * It does not extract. It yields entries and lets the caller pick, because the
 * caller wants three files out of 1,351 and writing the other 1,348 to disk to
 * then delete them is the version of this with a path-traversal bug in it.
 * Nothing here ever touches the filesystem, so `../../../.ssh/authorized_keys`
 * in a header is just a string that fails to match.
 *
 * The format, for the part used: 512-byte header, then the file's bytes padded
 * to the next 512 boundary. Name at 0 (100 bytes, NUL-padded), size at 124 (12
 * bytes, octal), type flag at 156 — '0' or NUL for a regular file, '5' for a
 * directory, 'x'/'g'/'L' for the metadata entries GNU and PAX interleave,
 * which carry a payload and must be walked past rather than read as files.
 */

export interface TarEntry {
  name: string;
  size: number;
  data: Buffer;
}

const BLOCK = 512;

/** Walk the entries of an uncompressed tar, yielding regular files only. */
export function* tarEntries(buf: Buffer): Generator<TarEntry> {
  for (let at = 0; at + BLOCK <= buf.length; ) {
    const name = field(buf, at, 100);
    /*
     * Two NUL blocks mark the end, but a truncated download simply runs out.
     * Either way an empty name means there is no more to read here, and
     * advancing a block rather than stopping would spend the rest of the file
     * finding nothing.
     */
    if (name === '') break;

    const size = Number.parseInt(field(buf, at + 124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) break;

    const type = String.fromCharCode(buf[at + 156] ?? 0);
    const start = at + BLOCK;
    const next = start + Math.ceil(size / BLOCK) * BLOCK;
    // A size that runs past the end means the archive is truncated; stop
    // rather than yield a short buffer that looks like a complete file.
    if (start + size > buf.length) break;

    if (type === '0' || type === '\0') {
      yield { name, size, data: buf.subarray(start, start + size) };
    }
    at = next;
  }
}

/**
 * Find one entry by its exact path within the archive.
 *
 * Exact, not a suffix: `dist/ort-wasm-simd-threaded.jsep.wasm` is a suffix of
 * nothing here today, and relying on that staying true is how the wrong file
 * gets served under the right name.
 */
export function findInTar(buf: Buffer, path: string): Buffer | null {
  for (const e of tarEntries(buf)) if (e.name === path) return e.data;
  return null;
}

function field(buf: Buffer, at: number, len: number): string {
  return buf.subarray(at, at + len).toString('utf8').replace(/\0.*$/s, '');
}
