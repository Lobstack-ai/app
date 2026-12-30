/**
 * Bundle one entry point to a single ESM file for Node.
 *
 * Used by `package-daemon.mjs` (what an installed app runs) and by
 * `perf-baseline.mjs` (which measures that same daemon). One function, so the
 * daemon whose start-up is measured is built the way the one that ships is.
 */

import { statSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * What `daemon.mjs` leaves on disk instead of bundling: the native modules
 * (and the terminal's), and `ws`'s two optional native accelerators, which it
 * already require()s inside a try/catch. `playwright-core` too: the PDF and
 * PNG renderer (browser/render.ts) imports it, and it ships whole beside the
 * bundle for the browser server anyway.
 */
export const DAEMON_EXTERNALS = ['better-sqlite3', 'bufferutil', 'utf-8-validate', 'playwright-core', '@lydell/node-pty'];

export async function bundle(entry, outfile, { external }) {
  const esbuild = require('esbuild');
  const result = await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    // ESM, not CJS: the source is ESM and uses `import.meta.url`, which CJS
    // output cannot express. Node runs .mjs natively.
    format: 'esm',
    target: 'node20',
    sourcemap: 'linked',
    // Keeps stack traces from a user's crash report readable, and costs a few
    // hundred kilobytes we are not short of.
    minify: false,
    external,
    logLevel: 'warning',
    // esbuild resolves TypeScript's `.js` specifiers back to `.ts` for us,
    // which is what lets the workspace's ESM-style imports bundle at all.
    resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'],
    define: { 'process.env.HARNESS_PACKAGED': '"1"' },
    /*
     * Give the bundle a real `require`.
     *
     * ESM output has none, so esbuild emits a shim that throws on any
     * `require()` it could not resolve at build time -- and CJS dependencies
     * deep in the tree do exactly that with Node builtins (vscode-jsonrpc
     * reaches for `util` at import time). The shim checks for an existing
     * `require` before throwing, so handing it one from `createRequire` makes
     * every dynamic require work, including the externals we deliberately left
     * on disk. `__filename` and `__dirname` are here for the same reason: CJS
     * packages assume them and ESM does not provide them.
     */
    banner: {
      js: [
        "import { createRequire as __harnessCreateRequire } from 'node:module';",
        "import { fileURLToPath as __harnessFileURLToPath } from 'node:url';",
        "import { dirname as __harnessDirname } from 'node:path';",
        'const require = __harnessCreateRequire(import.meta.url);',
        'const __filename = __harnessFileURLToPath(import.meta.url);',
        'const __dirname = __harnessDirname(__filename);',
      ].join('\n'),
    },
  });
  if (result.errors.length) throw new Error(`${entry} failed to bundle`);
  return statSync(outfile).size;
}
