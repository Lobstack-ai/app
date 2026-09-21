#!/usr/bin/env node
/**
 * Point a release build at an update channel.
 *
 * The updater needs two things that must not live in this repository: a public
 * key, whose private half signs every release, and an endpoint to ask. Both are
 * written into `tauri.conf.json` here, at release time, from the environment --
 * so a developer build has no channel at all and cannot accidentally offer
 * somebody an update from a server that is not ours.
 *
 *   TAURI_UPDATER_PUBKEY     the public half of `pnpm tauri signer generate`
 *   HARNESS_UPDATE_ENDPOINT  where the manifest lives; {{target}} and
 *                            {{arch}} and {{current_version}} are substituted
 *                            by the updater
 *
 * Both absent is not an error: it prints what it skipped and leaves the config
 * alone, which is what a local `build-app.ps1` should do.
 *
 *   node scripts/configure-updater.mjs
 *   node scripts/configure-updater.mjs --clear     # back to no channel
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONF = join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json');

const clear = process.argv.includes('--clear');
const pubkey = (process.env.TAURI_UPDATER_PUBKEY ?? '').trim();
const endpoint = (process.env.HARNESS_UPDATE_ENDPOINT ?? '').trim();

const conf = JSON.parse(readFileSync(CONF, 'utf8'));

if (clear || !pubkey || !endpoint) {
  delete conf.plugins?.updater;
  if (conf.plugins && Object.keys(conf.plugins).length === 0) delete conf.plugins;
  if (conf.bundle) delete conf.bundle.createUpdaterArtifacts;
  writeFileSync(CONF, `${JSON.stringify(conf, null, 2)}\n`);

  if (clear) {
    console.log('  updater: cleared — this build has no update channel');
  } else {
    const missing = [
      pubkey ? null : 'TAURI_UPDATER_PUBKEY',
      endpoint ? null : 'HARNESS_UPDATE_ENDPOINT',
    ].filter(Boolean);
    console.log(`  updater: not configured (${missing.join(' and ')} unset)`);
    console.log('           the build works; it just will not offer updates.');
  }
  process.exit(0);
}

/*
 * A key that is not a key is worse than no key: the build succeeds, ships, and
 * every update it is offered fails verification on the user's machine, which
 * looks like a broken app rather than a bad secret. Tauri's public keys are
 * base64 and comfortably longer than this.
 */
if (pubkey.length < 40) {
  console.error('  updater: TAURI_UPDATER_PUBKEY does not look like a Tauri public key.');
  process.exit(1);
}
try {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:') {
    // An update channel over plain HTTP is an install-anything channel for
    // anyone on the same network. The signature would still be checked, but
    // there is no reason to accept the downgrade.
    console.error('  updater: HARNESS_UPDATE_ENDPOINT must be https.');
    process.exit(1);
  }
} catch {
  console.error(`  updater: HARNESS_UPDATE_ENDPOINT is not a URL: ${endpoint}`);
  process.exit(1);
}

conf.plugins = { ...(conf.plugins ?? {}), updater: { endpoints: [endpoint], pubkey } };
conf.bundle = { ...(conf.bundle ?? {}), createUpdaterArtifacts: true };

/*
 * macOS updates from a `.app.tar.gz`, and Tauri only emits one for a target it
 * was asked to bundle.
 *
 * `createUpdaterArtifacts` alone is not enough. The bundle targets are
 * nsis/dmg/appimage/deb; `dmg` builds the `.app` on the way past but does not
 * list it, so no updater payload was produced for macOS — and none ever has
 * been. v0.3.0 and v0.3.1 both shipped a `.dmg` with no `.sig` beside it while
 * Windows and Linux each got theirs, which means every Mac that has ever
 * installed this app can check for updates, be told there are none, and be
 * right in a way nobody intended.
 *
 * Adding `app` here rather than to tauri.conf.json keeps it tied to the thing
 * that needs it: a build with no update channel has no use for the payload.
 */
if (Array.isArray(conf.bundle.targets) && !conf.bundle.targets.includes('app')) {
  conf.bundle.targets = [...conf.bundle.targets, 'app'];
}
writeFileSync(CONF, `${JSON.stringify(conf, null, 2)}\n`);

console.log(`  updater: configured  ${endpoint}`);
