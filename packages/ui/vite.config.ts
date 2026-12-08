import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';
// @ts-expect-error -- a plain .mjs script with no type declarations; its exports are used as below.
import { buildThirdPartyLicenses, LICENSES_FILE } from '../../scripts/third-party-licenses.mjs';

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
 * THIRD_PARTY_LICENSES.txt in dist/, which Settings › Updates links to as
 * "Open-source licences" (scripts/third-party-licenses.mjs says what is in
 * it). A build that cannot make it fails. The Copilot CLI's licence goes in
 * when the packaged daemon beside it carries the CLI: release builds package
 * the daemon first, so its manifest says. `vite dev` serves it too, made on
 * request, so the link is not a dead end while working on the UI.
 */
function thirdPartyLicenses(): Plugin {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const daemon = `${root}apps/desktop/src-tauri/resources/daemon`;
  const build = (): string => {
    let copilotLicense: string | null = null;
    try {
      if (JSON.parse(readFileSync(`${daemon}/manifest.json`, 'utf8')).copilotCli) {
        copilotLicense = `${daemon}/node_modules/@github/copilot/LICENSE.md`;
      }
    } catch {
      // no packaged daemon: a plain UI build, which ships no Copilot CLI
    }
    if (copilotLicense && !existsSync(copilotLicense)) throw new Error(`the packaged daemon carries the Copilot CLI but not ${copilotLicense}`);
    return buildThirdPartyLicenses({ root, copilotLicense }) as string;
  };
  return {
    name: 'third-party-licenses',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: LICENSES_FILE as string, source: build() });
    },
    configureServer(server) {
      server.middlewares.use(`/${LICENSES_FILE as string}`, (_req, res) => {
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.end(build());
      });
    },
  };
}

/**
 * The UI is a plain SPA served by the daemon (or by `vite dev` while working on
 * it). It talks to the daemon over a WebSocket only -- there is no proxy here,
 * and nothing in this package may import from @harness/server.
 */
export default defineConfig({
  plugins: [react(), katexWoff2Only(), thirdPartyLicenses()],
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
  build: {
    target: 'es2022',
    sourcemap: true,
    /*
     * Two pages. index.html is the desktop app, unchanged. phone.html is the
     * iPhone app's screens (src/phone/), which import only what they use, so
     * the terminal, diagrams, PDF reader and canvas stay out of its bundle.
     */
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        phone: fileURLToPath(new URL('./phone.html', import.meta.url)),
      },
    },
  },
  /* pdf.js's worker is an ES module; keep it one in the build. */
  worker: { format: 'es' },
});
