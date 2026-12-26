import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Monaco, the code editor (src/desktop/code/monaco.ts), in a build.
 *
 * It is some 2,400 files, and taking them through the build took it past the
 * 2 GB Node allows itself on an 8 GB machine. So esbuild (Vite's own) makes
 * them one finished file, which goes out beside the rest as it is, with no
 * source map: nobody here steps through Monaco.
 */
const require = createRequire(import.meta.url);
const viteRequire = createRequire(require.resolve('vite'));

/** Monaco also asks for its workers by itself, from source. This app hands it ready ones, so those requests go, or each would ship twice. */
const noWorkers = (code: string): string =>
  code
    .replace(/new Worker\(new URL\('[\w.]+\.worker\.js', import\.meta\.url\)[^)]*\)/g, "(() => { throw new Error('No worker was given') })()")
    .replace(/new URL\('[\w./]+editorWebWorkerMain\.js', import\.meta\.url\)/g, "new URL('about:blank')");

/** Its styles come with it, and are there before it draws. */
const withStyles = (css: string, code: string): string =>
  `const l=document.createElement("link");l.rel="stylesheet";l.href=new URL(${JSON.stringify(`./${css}`)},import.meta.url).href;` +
  `const s=new Promise((r)=>{l.onload=l.onerror=r});document.head.append(l);await s;\n${code}`;

async function bundle(entry: string): Promise<{ code: string; css: string }> {
  const { build } = viteRequire('esbuild') as { build: (o: object) => Promise<{ outputFiles: Array<{ path: string; text: string }> }> };
  const out = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    outdir: dirname(entry),
    format: 'esm',
    target: 'es2022',
    minify: true,
    legalComments: 'none', // its licence is in THIRD_PARTY_LICENSES.txt
    loader: { '.ttf': 'dataurl' },
    plugins: [
      {
        name: 'no-workers',
        setup(b: { onLoad: (o: object, f: (a: { path: string }) => Promise<object>) => void }): void {
          b.onLoad({ filter: /monaco-editor[\\/].*([wW]orkerManager|[wW]orkerService)\.js$/ }, async ({ path }) => ({ contents: noWorkers(await readFile(path, 'utf8')), loader: 'js' }));
        },
      },
    ],
  });
  const file = (end: string): string => out.outputFiles.find((f) => f.path.endsWith(end))?.text ?? '';
  const [code, css] = [file('.js'), file('.css')];
  if (!code || !css) throw new Error('monaco-in-one: esbuild gave no script or no styles');
  if (/new Worker\(new URL\(/.test(code)) throw new Error('monaco-in-one: Monaco still asks for a worker of its own. Look at noWorkers()');
  return { code, css };
}

export function monacoInOne(): Plugin {
  const named = (source: string, end: string): string => `monaco-${createHash('sha256').update(source).digest('base64url').slice(0, 8)}.${end}`;
  return {
    name: 'monaco-in-one',
    apply: 'build',
    enforce: 'pre',
    async resolveId(id, from) {
      if (id !== './monacoParts.js' || !from) return null;
      const { code, css } = await bundle(join(dirname(from), 'monacoParts.ts'));
      const styles = named(css, 'css');
      const script = withStyles(styles, code);
      const name = named(script, 'js');
      this.emitFile({ type: 'asset', fileName: `assets/${styles}`, source: css });
      this.emitFile({ type: 'asset', fileName: `assets/${name}`, source: script });
      return { id: `/assets/${name}`, external: 'absolute' };
    },
  };
}

/** Monaco's workers as Monaco ships them, each one finished file. `monaco-worker/ts` is the address of one. */
export function monacoWorkers(): Array<{ find: string; replacement: string }> {
  const esm = require.resolve('monaco-editor/editor');
  const dir = join(esm.slice(0, esm.lastIndexOf('monaco-editor')), 'monaco-editor/min/vs/assets');
  const files = readdirSync(dir);
  return ['editor', 'css', 'html', 'json', 'ts'].map((name) => {
    const file = files.find((f) => f.startsWith(`${name}.worker-`) && f.endsWith('.js'));
    if (!file) throw new Error(`monaco-editor has no ${name} worker in ${dir}`);
    return { find: `monaco-worker/${name}`, replacement: `${join(dir, file).replace(/\\/g, '/')}?url` };
  });
}
