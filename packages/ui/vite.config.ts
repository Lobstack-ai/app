import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const shim = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

/**
 * KaTeX's stylesheet names every font three times -- woff2, woff, ttf -- and
 * Vite would bundle all sixty files. Every engine this app runs in reads
 * woff2, so the other two are dropped from the `src` lists before Vite sees
 * them: the maths chunk ships about 300KB of fonts instead of about 1.1MB.
 */
function katexWoff2Only(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/katex[\\/]dist[\\/]katex(\.min)?\.css$/.test(id)) return null;
      return code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\(["']?(?:woff|truetype)["']?\)/g, '');
    },
  };
}

/**
 * The UI is a plain SPA served by the daemon (or by `vite dev` while working on
 * it). It talks to the daemon over a WebSocket only -- there is no proxy here,
 * and nothing in this package may import from @harness/server.
 */
export default defineConfig({
  plugins: [react(), katexWoff2Only()],
  resolve: {
    alias: [
      // @harness/core is daemon-side code we consume for its types and its
      // pricing helpers; its id module is the only thing in it that reaches for
      // a Node builtin. See src/lib/node-crypto-shim.ts.
      { find: /^node:crypto$/, replacement: shim('./src/lib/node-crypto-shim.ts') },
    ],
  },
  server: { port: 5173 },
  preview: { port: 4173, strictPort: true },
  build: { target: 'es2022', sourcemap: true },
  /* pdf.js's worker is an ES module; keep it one in the build. */
  worker: { format: 'es' },
});
