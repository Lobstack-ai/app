#!/usr/bin/env node
/**
 * Sign the native code inside the bundled daemon, so Apple will notarize the app.
 *
 * WHY THIS EXISTS. Tauri signs the app's own binary, its frameworks and its
 * `externalBin` sidecars. It copies `bundle.resources` and signs nothing in
 * them (tauri-bundler 2.11.4, bundle/macos/app.rs: `copy_resources` adds no
 * sign paths). Our daemon lives in resources -- a whole Node runtime
 * (`runtime/bin/node`), better-sqlite3's `.node` addon, node-pty's `pty.node`
 * and its `spawn-helper` -- and Apple's notary service rejects a submission
 * containing ANY Mach-O file that is not signed with a Developer ID, the
 * hardened runtime and a secure timestamp. So the first build with a
 * certificate would have signed the app, uploaded it, and come back Invalid.
 *
 * Signing them here, before `tauri build` copies them into the bundle, is the
 * seam we own: the signature is embedded in each file, survives the copy, and
 * the outer app signature then seals them as resources.
 *
 *   node scripts/sign-macos-resources.mjs            # needs APPLE_SIGNING_IDENTITY
 *   node scripts/sign-macos-resources.mjs --list     # print what would be signed
 *
 * Executables (node, spawn-helper) get `daemon.entitlements.plist`, which is
 * Node's own list (nodejs/node tools/osx-entitlements.plist) minus
 * get-task-allow, which lets a debugger attach and which the notary service
 * rejects outright:
 *   allow-jit, allow-unsigned-executable-memory, disable-executable-page-protection
 *       V8 compiles JavaScript to machine code at runtime
 *   disable-library-validation
 *       the daemon loads native addons -- including ones `npx` fetches for a
 *       connector at runtime -- that nobody on this team signed
 *   allow-dyld-environment-variables
 *       matches the upstream binary
 * Libraries (`.node`, `.dylib`) are signed without entitlements, which do not
 * apply to them.
 *
 * The APP's entitlements are `Entitlements.plist` (bundle.macOS.entitlements):
 * just com.apple.security.device.audio-input. Tauri signs with the hardened
 * runtime by default, and under it the microphone is an entitlement as well as
 * a TCC permission -- without it, holding the mic button in a signed build
 * never reaches the dialog Info.plist's NSMicrophoneUsageDescription words.
 * WKWebView JITs in Apple's own process, so the app needs nothing else.
 *
 * Both plists are kept free of comments: they are embedded in the signature
 * and parsed by the kernel at launch, which is not the place to find out a
 * parser is stricter than expected.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, openSync, readSync, closeSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DAEMON = join(ROOT, 'apps/desktop/src-tauri/resources/daemon');
export const ENTITLEMENTS = join(ROOT, 'apps/desktop/src-tauri/daemon.entitlements.plist');

/**
 * Is this the start of a Mach-O file? Pure, so verify.mjs can hold it to
 * synthetic headers on a Linux box.
 *
 * Thin binaries: MH_MAGIC / MH_MAGIC_64 in either byte order. Universal
 * binaries: FAT_MAGIC, whose 0xCAFEBABE is also a Java class file's magic --
 * told apart the usual way, by the next word: a fat header's architecture
 * count is tiny, a class file's version number is 45 or more.
 */
export function isMachO(head) {
  if (!head || head.length < 8) return false;
  const be = head.readUInt32BE(0);
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(be)) return true;
  if (be === 0xcafebabe || be === 0xcafebabf) return head.readUInt32BE(4) > 0 && head.readUInt32BE(4) < 30;
  if (be === 0xbebafeca) return head.readUInt32LE(4) > 0 && head.readUInt32LE(4) < 30;
  return false;
}

/** A library is signed without entitlements; anything else Mach-O is a program. */
export const isLibrary = (file) => ['.node', '.dylib', '.so'].includes(extname(file).toLowerCase());

function head(file) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(8);
    const n = readSync(fd, buf, 0, 8, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** Every Mach-O file under `dir`, deepest first (Apple: sign inside out). Symlinks skipped. */
export function machOFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(full);
      else if (st.isFile() && st.size >= 8 && isMachO(head(full))) out.push(full);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort((a, b) => b.split(sep).length - a.split(sep).length);
}

function main() {
  const list = process.argv.includes('--list');
  const identity = (process.env.APPLE_SIGNING_IDENTITY ?? '').trim();

  if (!existsSync(DAEMON)) {
    console.error(`  daemon signing: ${DAEMON} does not exist — run scripts/package-daemon.mjs first`);
    process.exit(1);
  }
  const files = machOFiles(DAEMON);

  if (list) {
    for (const f of files) console.log(`  ${isLibrary(f) ? 'lib ' : 'exec'}  ${relative(DAEMON, f)}`);
    console.log(`  ${files.length} Mach-O file(s)`);
    return;
  }
  if (process.platform !== 'darwin') {
    console.log('  daemon signing: not macOS — nothing to do');
    return;
  }
  if (!identity) {
    // Same rule as the workflow: no identity is the supported unsigned path,
    // and configure-signing.mjs already reports the build as not signed.
    console.log('  daemon signing: skipped — APPLE_SIGNING_IDENTITY is not set');
    return;
  }

  let failed = 0;
  for (const file of files) {
    const args = ['--force', '--timestamp', '--options', 'runtime', '--sign', identity];
    if (!isLibrary(file)) args.push('--entitlements', ENTITLEMENTS);
    args.push(file);
    const res = spawnSync('codesign', args, { encoding: 'utf8' });
    const check = res.status === 0 && spawnSync('codesign', ['--verify', '--strict', file]).status === 0;
    if (check) {
      console.log(`  ✓ ${relative(DAEMON, file)}`);
    } else {
      failed += 1;
      console.error(`  ✗ ${relative(DAEMON, file)}\n${(res.stderr || res.stdout || '').trim()}`);
    }
  }
  if (failed > 0) {
    // A certificate is present, so the intent is a signed release. Shipping on
    // past this would upload an app the notary service will reject anyway.
    console.error(`  daemon signing: ${failed} of ${files.length} file(s) failed to sign`);
    process.exit(1);
  }
  console.log(`  daemon signing: ${files.length} Mach-O file(s) signed with the hardened runtime`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
