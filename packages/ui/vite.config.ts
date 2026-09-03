import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const shim = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

/**
 * The UI is a plain SPA served by the daemon (or by `vite dev` while working on
 * it). It talks to the daemon over a WebSocket only -- there is no proxy here,
 * and nothing in this package may import from @harness/server.
 */
export default defineConfig({
  plugins: [react()],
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
});
