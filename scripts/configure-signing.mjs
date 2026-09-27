#!/usr/bin/env node
/**
 * Turn operating-system code signing on for a release build -- when, and only
 * when, the certificates exist.
 *
 * WHY THIS EXISTS. The release workflow always imported a Windows `.pfx` and
 * exported `WINDOWS_CERTIFICATE_PATH`, with a comment saying Tauri would pick it
 * up. Tauri v2 does not read that variable. It signs a Windows build from
 * `bundle.windows.certificateThumbprint` (a certificate already in the store)
 * or `bundle.windows.signCommand` (anything else: a cloud HSM, a hardware
 * token), and `tauri.conf.json` set neither -- so the day a certificate arrived
 * the build would have gone on shipping unsigned, and said nothing, because an
 * unset signing config is a supported state. This writes the config from the
 * environment, the same way `configure-updater.mjs` writes the update channel,
 * so a developer build is never signed by accident and a release is signed
 * without anybody editing a file.
 *
 *   node scripts/configure-signing.mjs --target=windows
 *   node scripts/configure-signing.mjs --target=macos --dry-run   # print, write nothing
 *
 * Windows, either of:
 *   WINDOWS_SIGN_COMMAND            a command Tauri runs per file, `%1` is the path.
 *                                   For a certificate held in a cloud HSM or on a
 *                                   token, which is how OV and EV certificates are
 *                                   issued now.
 *   WINDOWS_CERTIFICATE_THUMBPRINT  a certificate already imported into the user's
 *                                   store. The release workflow sets this after
 *                                   importing the WINDOWS_CERTIFICATE secret.
 *   WINDOWS_TIMESTAMP_URL           optional; default below. Without a timestamp a
 *                                   signature dies with the certificate.
 *
 * macOS: Tauri signs and notarizes from the environment itself
 * (APPLE_SIGNING_IDENTITY, and APPLE_ID/APPLE_PASSWORD/APPLE_TEAM_ID or
 * APPLE_API_KEY/APPLE_API_ISSUER/APPLE_API_KEY_PATH), so there is nothing to
 * write -- this only reports whether the result will get past Gatekeeper.
 *
 * Linux: AppImage and .deb are not code-signed by this pipeline, and no
 * desktop Linux refuses to run them for it.
 *
 * Either way it records the answer as `VITE_CODE_SIGNED` in $GITHUB_ENV, which
 * the UI build reads, so the app can say "this build is not code-signed" in
 * its own settings instead of leaving an OS warning as the only signal.
 */

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONF = join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json');
export const DEFAULT_TIMESTAMP_URL = 'http://timestamp.digicert.com';

const has = (env, name) => typeof env[name] === 'string' && env[name].trim() !== '';

/**
 * What to do, from the environment alone. Pure, so the verify script can hold
 * it to every combination without a certificate or a Windows runner.
 *
 * `signed` is one of:
 *   'yes'           the build will be signed (and, on macOS, notarized)
 *   'no'            it will not
 *   'not-notarized' macOS: signed, not notarized -- which Gatekeeper refuses
 *                   exactly as it refuses unsigned, so the UI treats it as 'no'
 *   'n/a'           Linux
 */
export function signingPlan(target, env) {
  if (target === 'windows') {
    if (has(env, 'WINDOWS_SIGN_COMMAND')) {
      return {
        signed: 'yes',
        how: 'signCommand',
        windows: { signCommand: env.WINDOWS_SIGN_COMMAND.trim() },
      };
    }
    if (has(env, 'WINDOWS_CERTIFICATE_THUMBPRINT')) {
      const thumbprint = env.WINDOWS_CERTIFICATE_THUMBPRINT.replace(/\s+/g, '').toUpperCase();
      if (!/^[0-9A-F]{40}$/.test(thumbprint)) {
        return { error: 'WINDOWS_CERTIFICATE_THUMBPRINT is not a 40-character SHA-1 thumbprint.' };
      }
      return {
        signed: 'yes',
        how: 'certificateThumbprint',
        windows: {
          certificateThumbprint: thumbprint,
          digestAlgorithm: 'sha256',
          timestampUrl: has(env, 'WINDOWS_TIMESTAMP_URL')
            ? env.WINDOWS_TIMESTAMP_URL.trim()
            : DEFAULT_TIMESTAMP_URL,
        },
      };
    }
    return { signed: 'no', how: null, windows: null };
  }

  if (target === 'macos') {
    if (!has(env, 'APPLE_SIGNING_IDENTITY')) return { signed: 'no', how: null };
    const byPassword = ['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID'].every((n) => has(env, n));
    const byApiKey = ['APPLE_API_KEY', 'APPLE_API_ISSUER', 'APPLE_API_KEY_PATH'].every((n) => has(env, n));
    if (byPassword || byApiKey) {
      return { signed: 'yes', how: byApiKey ? 'notarize:api-key' : 'notarize:apple-id' };
    }
    return { signed: 'not-notarized', how: 'identity-only' };
  }

  return { signed: 'n/a', how: null };
}

/** Write the Windows half into the config; clear it when there is none. */
export function applyPlan(conf, plan) {
  const next = structuredClone(conf);
  next.bundle = next.bundle ?? {};
  const win = { ...(next.bundle.windows ?? {}) };
  for (const key of ['certificateThumbprint', 'digestAlgorithm', 'timestampUrl', 'signCommand']) {
    delete win[key];
  }
  next.bundle.windows = { ...win, ...(plan.windows ?? {}) };
  return next;
}

function main() {
  const argv = process.argv.slice(2);
  const target = (argv.find((a) => a.startsWith('--target=')) ?? '').slice('--target='.length);
  const dryRun = argv.includes('--dry-run');
  if (!['windows', 'macos', 'linux'].includes(target)) {
    console.error('  signing: pass --target=windows, --target=macos or --target=linux');
    process.exit(2);
  }

  const plan = signingPlan(target, process.env);
  if (plan.error) {
    console.error(`  signing: ${plan.error}`);
    process.exit(1);
  }

  if (dryRun) {
    // Never print a sign command: it can carry a credential.
    const shown = plan.windows?.signCommand
      ? { ...plan, windows: { signCommand: '[set]' } }
      : plan;
    console.log(JSON.stringify(shown));
    return;
  }

  if (target === 'windows') {
    const conf = JSON.parse(readFileSync(CONF, 'utf8'));
    writeFileSync(CONF, `${JSON.stringify(applyPlan(conf, plan), null, 2)}\n`);
  }

  const vite = plan.signed === 'yes' ? 'true' : plan.signed === 'n/a' ? 'n/a' : 'false';
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `VITE_CODE_SIGNED=${vite}\n`);

  const say = {
    yes: `signed (${plan.how})`,
    no: 'NOT signed — no certificate configured. The installer will trigger an OS warning.',
    'not-notarized':
      'signed but NOT notarized — macOS refuses a downloaded app like this exactly as if it were unsigned.',
    'n/a': 'not applicable on Linux',
  }[plan.signed];
  console.log(`  signing: ${target}: ${say}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
