#!/usr/bin/env node
/**
 * Turn the daemon into something an installed app can run.
 *
 * Until this existed, a packaged build was a launcher for the machine it was
 * built on: `lib.rs` fell back to `pnpm --filter @harness/server start` in the
 * workspace whose path was recorded at build time. On any other machine that
 * path does not exist, so the window opened and never connected. Everything in
 * PRODUCTION.md is downstream of fixing that.
 *
 * What comes out, under apps/desktop/src-tauri/resources/daemon:
 *
 *   daemon.mjs             the whole server, bundled to one file
 *   browser-server.mjs     the browser MCP server, same treatment
 *   builtin-server.mjs     the built-in connectors (watch-only wallets,
 *                          Telegram, Discord), same treatment
 *   product.config.json    read at boot; the one place a name lives
 *   node_modules/          better-sqlite3, the 1Password SDK (its WebAssembly
 *                          core is read from beside it, so it cannot be bundled),
 *                          playwright-core (the browser driver,
 *                          no browser), and the Copilot CLI when asked for
 *   runtime/               a Node distribution, including npm and npx
 *   manifest.json          what this build contains, for the shell and for us
 *   THIRD_PARTY_LICENSES.txt  the notices of everything above that is not ours
 *                          (third-party-licenses.mjs); packaging stops if it
 *                          cannot be made
 *
 * Two decisions worth knowing about.
 *
 * **The runtime is copied, not downloaded.** It is the Node running this
 * script. That means you package for the platform you build on, which is
 * already true of Tauri, and it means the bundle can never disagree with the
 * Node the code was tested against.
 *
 * **npm and npx come too.** Every connector in the catalogue is
 * `npx -y <some mcp server>`. That is a fine assumption on a developer's
 * machine and not one we get to make about anybody else's, so the daemon points
 * at this runtime's npx rather than at PATH.
 *
 *   node scripts/package-daemon.mjs
 *   node scripts/package-daemon.mjs --with-copilot   # +the CLI, +~283MB
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildThirdPartyLicenses, LICENSES_FILE, nodeLicensePath } from './third-party-licenses.mjs';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'apps/desktop/src-tauri/resources/daemon');
const WITH_COPILOT = process.argv.includes('--with-copilot');

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  amber: (s) => `\x1b[33m${s}\x1b[0m`,
};

const step = (m) => console.log(`\n${c.bold(m)}`);
const ok = (m, detail = '') => console.log(`  ${c.green('✓')} ${m}${detail ? c.dim(`  ${detail}`) : ''}`);
const note = (m) => console.log(`  ${c.dim(m)}`);

function bytes(n) {
  if (n > 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n > 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.round(n / 1024)} kB`;
}

function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

/* ------------------------------------------------------------------ */
/* Bundle                                                              */
/* ------------------------------------------------------------------ */

async function bundle(entry, outfile, { external }) {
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

/* ------------------------------------------------------------------ */
/* The Node runtime                                                    */
/* ------------------------------------------------------------------ */

/**
 * Copy the Node distribution running this script.
 *
 * Layout differs by platform and the daemon has to find `npx` in both:
 *   Windows   <root>/node.exe, <root>/npx.cmd, <root>/node_modules/npm
 *   POSIX     <root>/bin/node, <root>/bin/npx, <root>/lib/node_modules/npm
 */
function copyRuntime(dest) {
  const exe = process.execPath;
  const binDir = dirname(exe);
  const win = process.platform === 'win32';
  const distRoot = win ? binDir : resolve(binDir, '..');

  mkdirSync(dest, { recursive: true });
  // Node's notice (MIT, and the licences of the libraries it bundles) travels
  // with the copy. Throws when this Node has none: see nodeLicensePath.
  cpSync(nodeLicensePath(), join(dest, 'LICENSE'));

  if (win) {
    // On Windows the launchers are real files, not symlinks.
    for (const name of ['node.exe', 'npm.cmd', 'npx.cmd']) {
      const from = join(binDir, name);
      if (existsSync(from)) cpSync(from, join(dest, name));
    }
    const npm = join(binDir, 'node_modules', 'npm');
    if (existsSync(npm)) cpSync(npm, join(dest, 'node_modules', 'npm'), { recursive: true });

    /*
     * A build that quietly ships no runtime is worse than one that stops.
     *
     * `process.execPath` is wherever this Node came from, and not every
     * installation puts npm beside it -- nvm-windows and some scoop layouts
     * put the launchers somewhere else entirely. Without node.exe the app
     * cannot start at all; without npx every connector in the catalogue fails
     * the first time somebody tries to add one, which is a much worse way to
     * find out.
     */
    if (!existsSync(join(dest, 'node.exe'))) {
      throw new Error(
        `No node.exe beside ${exe}.\n` +
          'Package with the Node from a standard installer (nodejs.org), not a ' +
          'shim -- the app ships this runtime and has to be able to find it.',
      );
    }
  } else {
    mkdirSync(join(dest, 'bin'), { recursive: true });
    cpSync(exe, join(dest, 'bin', 'node'));

    const npm = join(distRoot, 'lib', 'node_modules', 'npm');
    if (existsSync(npm)) {
      cpSync(npm, join(dest, 'lib', 'node_modules', 'npm'), { recursive: true, dereference: true });
      /*
       * Write the launchers rather than copying them.
       *
       * `bin/npx` in a Node distribution is a symlink whose target shape is not
       * consistent across distributions -- some point at a file, some at a
       * directory, and `cpSync` needs to be told which before it will follow
       * one. A four-line shim that resolves everything relative to itself has
       * no such problem, and it keeps working if the app is installed
       * somewhere other than where it was packaged.
       */
      for (const name of ['npm', 'npx']) {
        const cli = `${name}-cli.js`;
        writeFileSync(
          join(dest, 'bin', name),
          `#!/bin/sh\nDIR=$(dirname "$(readlink -f "$0")")\n` +
            `exec "$DIR/node" "$DIR/../lib/node_modules/npm/bin/${cli}" "$@"\n`,
          { mode: 0o755 },
        );
      }
    }
  }

  return {
    version: process.version,
    platform: process.platform,
    arch: process.arch,
    hasNpx: existsSync(join(dest, win ? 'npx.cmd' : 'bin/npx')),
  };
}

/* ------------------------------------------------------------------ */
/* Native module                                                       */
/* ------------------------------------------------------------------ */

/**
 * Ship better-sqlite3 whole, rather than bundling it.
 *
 * It is the only native module in the daemon's entire production closure --
 * everything else is pure JavaScript, which is what makes this a copy rather
 * than a project. Its entry point resolves the compiled `.node` through
 * `bindings`, which walks the filesystem looking for `build/Release`; bundling
 * the JavaScript would break that walk. Left as an external and placed in a
 * `node_modules` beside the bundle, plain `require` finds it with no help.
 *
 * The source, the deps and the build intermediates are dropped: about 12 MB in
 * the workspace becomes about 2 MB shipped.
 */
/**
 * A package's own directory.
 *
 * `dirname(require.resolve(name))` lands on whichever file the entry point
 * happens to be, and walking up from there guesses at the layout. Under pnpm
 * that guess put us in the virtual store root and the "copy" was 3.3 GB of
 * every package in the workspace. Resolving the manifest is exact.
 */
function packageDir(name) {
  return dirname(require.resolve(`${name}/package.json`));
}

function copyBetterSqlite(dest) {
  const pkgRoot = packageDir('better-sqlite3');
  const to = join(dest, 'better-sqlite3');
  mkdirSync(to, { recursive: true });

  for (const name of ['package.json', 'LICENSE', 'lib']) {
    const from = join(pkgRoot, name);
    if (existsSync(from)) cpSync(from, join(to, name), { recursive: true });
  }
  const addon = join(pkgRoot, 'build', 'Release', 'better_sqlite3.node');
  if (!existsSync(addon)) {
    throw new Error(
      'better-sqlite3 has no compiled addon at build/Release/better_sqlite3.node.\n' +
        'Run `pnpm install` so its prebuild is fetched, then package again.',
    );
  }
  mkdirSync(join(to, 'build', 'Release'), { recursive: true });
  cpSync(addon, join(to, 'build', 'Release', 'better_sqlite3.node'));

  // `bindings` is better-sqlite3's own dependency and is how it finds the
  // addon above.
  for (const dep of ['bindings', 'file-uri-to-path']) {
    cpSync(packageDir(dep), join(dest, dep), { recursive: true, dereference: true });
  }

  return statSync(join(to, 'build', 'Release', 'better_sqlite3.node')).size;
}

/**
 * The 1Password SDK, for the built-in 1Password connector (builtin/onepassword.ts).
 *
 * Shipped whole, not bundled: `@1password/sdk-core` reads `core_bg.wasm` from
 * its own `__dirname`, which a bundle would move. It is about 14 MB, nearly
 * all of it that WebAssembly core, and it is what lets 1Password connect with
 * no desktop app installed. Its package.json is not exported, so the package
 * root is found from its entry point.
 */
function copyOnePasswordSdk(dest) {
  const serverRequire = createRequire(join(ROOT, 'packages/server/package.json'));
  const sdkEntry = serverRequire.resolve('@1password/sdk');
  const sdkRoot = dirname(dirname(sdkEntry));
  const coreEntry = createRequire(sdkEntry).resolve('@1password/sdk-core');
  const coreRoot = dirname(dirname(coreEntry));
  if (!existsSync(join(coreRoot, 'nodejs', 'core_bg.wasm'))) {
    throw new Error('@1password/sdk-core has no nodejs/core_bg.wasm. Run `pnpm install`, then package again.');
  }
  for (const [from, name] of [[sdkRoot, 'sdk'], [coreRoot, 'sdk-core']]) {
    cpSync(from, join(dest, '@1password', name), { recursive: true, dereference: true });
  }
  return dirSize(join(dest, '@1password'));
}

/**
 * The terminal's pseudo-terminal (server/src/terminal.ts): `@lydell/node-pty`,
 * which is node-pty with its native part prebuilt per platform, so no build
 * machine needs a compiler. The main package only picks the platform one, and
 * the platform one carries the JavaScript and `prebuilds/<platform>-<arch>/`:
 * pty.node (conpty.node on Windows), plus ConPTY's helpers on Windows and
 * spawn-helper on macOS. Both
 * are copied whole. This runs on each release runner, which installed its own
 * platform's package, so a build carries exactly the binary its OS needs.
 *
 * A build without it still works: the daemon reports "no terminal" and the
 * panel says so. That is why this warns rather than throws.
 */
function copyNodePty(dest) {
  const main = dirname(require.resolve('@lydell/node-pty'));
  const platformPkg = `@lydell/node-pty-${process.platform}-${process.arch}`;
  let platformDir;
  try {
    platformDir = dirname(dirname(createRequire(join(main, 'index.js')).resolve(platformPkg)));
  } catch {
    return null;
  }
  /*
   * The native part's name differs by OS: pty.node on macOS and Linux,
   * conpty.node (with conpty.dll and OpenConsole.exe beside it) on Windows.
   * Looking only for pty.node is how 0.11.1's first Windows build shipped
   * "no terminal" and failed the release check.
   */
  const prebuilds = join(platformDir, 'prebuilds', `${process.platform}-${process.arch}`);
  const addon = ['pty.node', 'conpty.node'].map((n) => join(prebuilds, n)).find((f) => existsSync(f));
  if (!addon) return null;
  cpSync(main, join(dest, '@lydell', 'node-pty'), { recursive: true, dereference: true });
  cpSync(platformDir, join(dest, '@lydell', `node-pty-${process.platform}-${process.arch}`), { recursive: true, dereference: true });
  return { pkg: platformPkg, size: statSync(addon).size };
}

/**
 * The Copilot CLI, which the SDK does not contain.
 *
 * `@github/copilot-sdk` resolves a SEPARATE platform package at runtime --
 * `@github/copilot-win32-x64` and friends -- and throws when node resolution
 * cannot find one. In a packaged build resolution starts from the bundled
 * daemon, whose node_modules held better-sqlite3 and nothing else, so every
 * installed app died 20ms into boot with
 *
 *     Could not resolve a @github/copilot platform package
 *
 * and the window sat on "Connecting..." forever, because nothing was listening.
 * That was true of every build, on every platform, for the life of the project.
 *
 * Two ways to fix it and this script does both halves of the choice:
 *
 *   · Ship it. `--with-copilot` copies the CLI in. Self-contained, works on a
 *     machine with no npm, and costs ~283MB -- ten times the rest of the
 *     installer put together.
 *   · Find it. Default. `resolveCopilotCli` in packages/runtime looks in the
 *     global npm location the sign-in screen already tells people to install
 *     to, then PATH. Small installer, one prerequisite, and the prerequisite
 *     was always in the onboarding copy.
 *
 * Either way the daemon no longer dies when the CLI is absent -- main.ts starts
 * regardless and the sign-in screen says what went wrong.
 */
function copyCopilotCli(dest) {
  const pkg = `@github/copilot-${process.platform}-${process.arch}`;
  // The loader package too: it is 20KB and it is what `copilot` on PATH runs.
  const wanted = ['@github/copilot', pkg];
  let total = 0;
  for (const name of wanted) {
    const from = packageDir(name);
    const to = join(dest, ...name.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true, dereference: true });
    total += dirSize(to);
  }
  return { pkg, bytes: total };
}

/* ------------------------------------------------------------------ */

async function main() {
  console.log(`\n  ${c.bold('Packaging the daemon')}`);

  /*
   * The notices first, before anything is deleted: a build that cannot say
   * what it ships stops here, with the last good package still in place.
   * Written at the end, once we know whether the Copilot CLI went in.
   */
  step('Third-party licences');
  let notices;
  try {
    notices = buildThirdPartyLicenses({ root: ROOT });
  } catch (err) {
    throw new Error(`could not generate ${LICENSES_FILE}: ${err?.message ?? err}`);
  }
  ok(LICENSES_FILE, 'npm packages, fonts, Node, npm and the Rust crates');

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  step('Bundling');
  const daemonSize = await bundle(join(ROOT, 'packages/server/src/main.ts'), join(OUT, 'daemon.mjs'), {
    // The native modules (and the terminal's, copied below), and `ws`'s two optional native accelerators, which it
    // already require()s inside a try/catch. `playwright-core` too: the PDF and
    // PNG renderer (browser/render.ts) imports it, and it ships whole beside the
    // bundle for the browser server anyway (see "Browser driver" below).
    external: ['better-sqlite3', 'bufferutil', 'utf-8-validate', 'playwright-core', '@lydell/node-pty'],
  });
  ok('daemon.mjs', bytes(daemonSize));

  /*
   * The document reader, as its own file beside the daemon.
   *
   * It is a worker thread, so it CANNOT be inside daemon.mjs: `new Worker(path)`
   * needs a real file on disk, and a bundler has no way to turn that into an
   * import. Same treatment as browser-server.mjs, and for the same reason.
   *
   * This is exactly the kind of thing that works from source and fails only in
   * a packaged build, so `extract.ts` checks for the file and says the reader
   * is missing rather than throwing a module-not-found at a user.
   */
  const extractEntry = join(ROOT, 'packages/server/src/extractWorker.ts');
  if (existsSync(extractEntry)) {
    const size = await bundle(extractEntry, join(OUT, 'extractWorker.js'), {
      external: ['better-sqlite3'],
    });
    ok('extractWorker.js', bytes(size));
  }

  let browserBundled = false;
  const browserEntry = join(ROOT, 'packages/browser/src/server.ts');
  if (existsSync(browserEntry)) {
    const size = await bundle(browserEntry, join(OUT, 'browser-server.mjs'), {
      external: ['playwright', 'playwright-core', 'better-sqlite3'],
    });
    browserBundled = true;
    ok('browser-server.mjs', bytes(size));
  }

  /*
   * The built-in connector server: the watch-only wallets, Telegram and
   * Discord, which have no vendor server to run with npx. Its own file for the
   * same reason as the browser's -- it is a separate process -- and the daemon
   * must never import it (manager.ts runs it; see builtin/server.ts).
   */
  let builtinBundled = false;
  const builtinEntry = join(ROOT, 'packages/server/src/builtin/server.ts');
  if (existsSync(builtinEntry)) {
    // The 1Password SDK stays on disk beside it (copyOnePasswordSdk), and is
    // only imported when a 1Password connector runs.
    const size = await bundle(builtinEntry, join(OUT, 'builtin-server.mjs'), { external: ['@1password/sdk'] });
    builtinBundled = true;
    ok('builtin-server.mjs', bytes(size));
  }

  step('Runtime');
  const runtime = copyRuntime(join(OUT, 'runtime'));
  ok(`Node ${runtime.version} (${runtime.platform}-${runtime.arch})`, bytes(dirSize(join(OUT, 'runtime'))));
  /*
   * The shell starts this runtime with `--disable-sigusr1` (lib.rs,
   * `packaged_daemon`), so a SIGUSR1 from another process cannot open the
   * inspector on a daemon holding the vault key. Node older than 22.14 does
   * not know the flag and exits on it -- which would be an app that never
   * starts. So the packaged runtime is asked, here, before it ships.
   */
  const sigusr1 = spawnSync(process.execPath, ['--disable-sigusr1', '-e', '0'], { encoding: 'utf8' });
  if (sigusr1.status !== 0) {
    throw new Error(
      `Node ${process.version} does not accept --disable-sigusr1, which the app starts the daemon with.\n` +
        'Package with Node 22.14 or later.',
    );
  }
  ok('--disable-sigusr1', 'the inspector cannot be opened by a signal');
  if (runtime.hasNpx) ok('npm and npx', 'connectors can install their MCP servers');
  else console.log(`  ${c.amber('!')} no npx in this runtime — every catalogue connector will fail`);

  step('Native modules');
  const addonSize = copyBetterSqlite(join(OUT, 'node_modules'));
  ok('better-sqlite3', `addon ${bytes(addonSize)}`);
  const opSize = copyOnePasswordSdk(join(OUT, 'node_modules'));
  ok('@1password/sdk', `the built-in 1Password connector, ${bytes(opSize)}`);
  const pty = copyNodePty(join(OUT, 'node_modules'));
  if (pty) ok('node-pty', `${pty.pkg}, addon ${bytes(pty.size)}`);
  else console.log(`  ${c.amber('!')} no prebuilt node-pty for ${process.platform}-${process.arch} — this build has no terminal`);

  step('Copilot CLI');
  let copilot = null;
  if (WITH_COPILOT) {
    try {
      copilot = copyCopilotCli(join(OUT, 'node_modules'));
      ok(copilot.pkg, bytes(copilot.bytes));
    } catch (err) {
      console.log(`  ${c.amber('!')} could not copy the Copilot CLI — ${err.message}`);
    }
  } else {
    note('Not bundled (~283MB). The daemon finds a global `npm i -g @github/copilot`,');
    note('which is what the sign-in screen asks for. Pass --with-copilot to ship it.');
  }

  step('Resources');
  cpSync(join(ROOT, 'product.config.json'), join(OUT, 'product.config.json'));
  ok('product.config.json');

  /*
   * The browser DRIVER ships in every build; a browser does not.
   *
   * Every bot has web access built in, and its browser is the Edge or Chrome
   * already on the machine (Windows always has Edge), driven by
   * `playwright-core` -- a few megabytes of JavaScript and no binaries. It
   * used to be `playwright` behind `--with-browser`, and without that flag
   * the app installed it later with `npm.cmd`, which Node 22 refuses to spawn
   * on Windows: `spawn EINVAL`, for everyone, every time.
   *
   * Copied without its TypeScript declarations and its trace-viewer/recorder
   * UI (`lib/vite`), neither of which a launch reads. `verify.mjs` starts
   * the packaged browser server from a copy with no workspace around it and
   * drives a real page, so a file this leaves out that a launch needs fails
   * the build rather than a user.
   */
  step('Browser driver');
  let driver = null;
  try {
    const from = packageDir('playwright-core');
    const to = join(OUT, 'node_modules', 'playwright-core');
    cpSync(from, to, {
      recursive: true,
      dereference: true,
      filter: (src) => {
        const rel = src.slice(from.length).split(sep).join('/');
        return !(rel === '/types' || rel.startsWith('/types/') || rel === '/lib/vite' || rel.startsWith('/lib/vite/'));
      },
    });
    driver = `playwright-core@${JSON.parse(readFileSync(join(to, 'package.json'), 'utf8')).version}`;
    ok(driver, bytes(dirSize(to)));
    note('No browser is bundled: agents drive the Edge or Chrome on the machine.');
  } catch (err) {
    console.log(`  ${c.red('✗')} could not copy playwright-core — ${err.message}`);
    process.exitCode = 1;
  }

  /*
   * The diagram library, one file of it.
   *
   * `post_diagram` draws Mermaid in the headless renderer, reading
   * `mermaid/dist/mermaid.min.js` through node resolution (outputs/diagram.ts).
   * That file is self-contained -- its dependencies are compiled into it -- so
   * the package's manifest, licence and that one file are all a packaged build
   * needs, not the tree of a hundred packages it was built from.
   */
  step('Diagram library');
  let diagrams = null;
  try {
    const from = packageDir('mermaid');
    const to = join(OUT, 'node_modules', 'mermaid');
    mkdirSync(join(to, 'dist'), { recursive: true });
    for (const name of ['package.json', 'LICENSE', 'dist/mermaid.min.js']) {
      if (existsSync(join(from, name))) cpSync(join(from, name), join(to, name));
    }
    diagrams = `mermaid@${JSON.parse(readFileSync(join(to, 'package.json'), 'utf8')).version}`;
    ok(diagrams, bytes(dirSize(to)));
  } catch (err) {
    console.log(`  ${c.amber('!')} could not copy mermaid — diagrams will post their source only (${err.message})`);
  }

  const manifest = {
    builtAt: new Date().toISOString(),
    node: runtime.version,
    platform: `${runtime.platform}-${runtime.arch}`,
    entry: 'daemon.mjs',
    browserServer: browserBundled ? 'browser-server.mjs' : null,
    builtinServer: builtinBundled ? 'builtin-server.mjs' : null,
    // The driver the browser server imports, beside it in node_modules. No
    // browser: the machine's own Edge or Chrome is used.
    browserDriver: driver,
    diagramLibrary: diagrams,
    npx: runtime.hasNpx,
    // Which CLI, if any, this build carries. The daemon reads it to tell the
    // difference between "the engine is missing because we did not ship it" and
    // "we shipped it and it is broken" -- two very different messages for the
    // sign-in screen, and it used to be able to say neither.
    copilotCli: copilot ? copilot.pkg : null,
    // The terminal's native module, or null when this platform had no prebuild.
    terminalPty: pty ? pty.pkg : null,
  };
  writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  step('Notices');
  if (copilot) {
    // The CLI's own licence, which it requires to travel with it (READINESS.md section 2).
    const copilotLicense = join(OUT, 'node_modules', '@github', 'copilot', 'LICENSE.md');
    try {
      notices = buildThirdPartyLicenses({ root: ROOT, copilotLicense });
    } catch (err) {
      throw new Error(`could not generate ${LICENSES_FILE} with the Copilot CLI: ${err?.message ?? err}`);
    }
  }
  writeFileSync(join(OUT, LICENSES_FILE), notices);
  ok(LICENSES_FILE, `${bytes(Buffer.byteLength(notices))}${copilot ? ', with the Copilot CLI License' : ''}`);

  step('Result');
  const total = dirSize(OUT);
  ok(`${OUT.replace(ROOT + sep, '')}`, bytes(total));
  note('The installed app runs this. It no longer needs the workspace.');
  console.log('');
}

main().catch((err) => {
  console.error(`\n  ${c.red('packaging failed')}: ${err?.message ?? err}\n`);
  process.exit(1);
});
