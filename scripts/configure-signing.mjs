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
 * Windows, one of, in this order of precedence:
 *   WINDOWS_SIGN_COMMAND            a command Tauri runs per file, `%1` is the path.
 *                                   The escape hatch: any issuer's CLI, written
 *                                   verbatim. Wins over everything below.
 *   AZURE_* (all six)               Azure Artifact Signing (formerly Trusted
 *                                   Signing), through `artifact-signing-cli`, the
 *                                   tool Tauri documents. The release workflow
 *                                   installs it when this plan says so.
 *     AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET
 *                                   the app registration that holds the
 *                                   "Artifact Signing Certificate Profile Signer"
 *                                   role; read by the CLI from the environment,
 *                                   never written into the config
 *     AZURE_SIGNING_ENDPOINT        the account's regional endpoint, e.g.
 *                                   https://eus.codesigning.azure.net
 *     AZURE_SIGNING_ACCOUNT         the Artifact Signing account name
 *     AZURE_SIGNING_PROFILE         the certificate profile name
 *   WINDOWS_CERTIFICATE_THUMBPRINT  a certificate already imported into the user's
 *                                   store. The release workflow sets this after
 *                                   importing the WINDOWS_CERTIFICATE secret.
 *   WINDOWS_TIMESTAMP_URL           optional; default below, thumbprint path only.
 *                                   Without a timestamp a signature dies with the
 *                                   certificate.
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
 * Azure Artifact Signing, from six values that only make sense together.
 *
 * Returns null when none of them is set (the unsigned path, unchanged), an
 * error when SOME are set -- half a configuration is a mistake, and quietly
 * shipping unsigned because one secret was misspelt is the failure this whole
 * file exists to prevent -- and otherwise the sign command.
 *
 * The command carries the endpoint, account and profile, which are not
 * secrets. The three credentials stay in the environment, where the CLI reads
 * them; they are never written into tauri.conf.json or printed.
 */
export const AZURE_SIGNING_VARS = [
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_SIGNING_ENDPOINT',
  'AZURE_SIGNING_ACCOUNT',
  'AZURE_SIGNING_PROFILE',
];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function azurePlan(env) {
  const set = AZURE_SIGNING_VARS.filter((n) => has(env, n));
  if (set.length === 0) return null;
  const missing = AZURE_SIGNING_VARS.filter((n) => !has(env, n));
  if (missing.length > 0) {
    return {
      error:
        `Azure Artifact Signing is half configured: ${set.join(', ')} set, ` +
        `${missing.join(', ')} missing. Add the rest, or remove these, in the repository's Actions secrets.`,
    };
  }
  const v = (n) => env[n].trim();
  for (const n of ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID']) {
    if (!GUID.test(v(n))) return { error: `${n} should be a GUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).` };
  }
  // The single most common mistake: the portal shows a secret's "Secret ID"
  // (a GUID) right beside its "Value", and only the Value authenticates.
  if (GUID.test(v('AZURE_CLIENT_SECRET'))) {
    return {
      error:
        "AZURE_CLIENT_SECRET looks like the secret's ID, not its Value. In the app registration's " +
        "Certificates & secrets, copy the Value column (shown once, when the secret is created).",
    };
  }
  const endpoint = v('AZURE_SIGNING_ENDPOINT').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9]+\.codesigning\.azure\.net$/.test(endpoint)) {
    return {
      error:
        `AZURE_SIGNING_ENDPOINT should be the region's endpoint, like https://eus.codesigning.azure.net ` +
        `(the "Account URI" on the Artifact Signing account's Overview), not "${endpoint}".`,
    };
  }
  // Names go into a command line that Tauri splits on whitespace, so they are
  // held to Azure's own naming rules rather than trusted.
  const account = v('AZURE_SIGNING_ACCOUNT');
  if (!/^[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]$/.test(account)) {
    return { error: 'AZURE_SIGNING_ACCOUNT is not a valid Artifact Signing account name (3-24 letters, digits, hyphens).' };
  }
  const profile = v('AZURE_SIGNING_PROFILE');
  if (!/^[A-Za-z][A-Za-z0-9-]{3,98}[A-Za-z0-9]$/.test(profile)) {
    return { error: 'AZURE_SIGNING_PROFILE is not a valid certificate profile name (5-100 letters, digits, hyphens).' };
  }
  return {
    endpoint,
    account,
    profile,
    // -d is the description Windows shows in a UAC prompt; one word, because
    // the string form of signCommand is split on spaces.
    signCommand: `artifact-signing-cli -e ${endpoint} -a ${account} -c ${profile} -d Lobstack %1`,
  };
}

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
    const azure = azurePlan(env);
    if (azure?.error) return { error: azure.error };
    if (azure) {
      return {
        signed: 'yes',
        how: 'azure-artifact-signing',
        azure: { endpoint: azure.endpoint, account: azure.account, profile: azure.profile },
        windows: { signCommand: azure.signCommand },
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
    // Never print a WINDOWS_SIGN_COMMAND: it is free-form and can carry a
    // credential. The Azure command is built here from non-secret names (the
    // credentials stay in the environment), so it is shown.
    const shown = plan.how === 'signCommand' ? { ...plan, windows: { signCommand: '[set]' } } : plan;
    console.log(JSON.stringify(shown));
    return;
  }

  if (target === 'windows') {
    const conf = JSON.parse(readFileSync(CONF, 'utf8'));
    writeFileSync(CONF, `${JSON.stringify(applyPlan(conf, plan), null, 2)}\n`);
  }

  const vite = plan.signed === 'yes' ? 'true' : plan.signed === 'n/a' ? 'n/a' : 'false';
  if (process.env.GITHUB_ENV) {
    // WINDOWS_SIGNING_HOW lets the workflow install the Azure client only when
    // this plan -- the one place the decision is made -- says it will be used.
    appendFileSync(process.env.GITHUB_ENV, `VITE_CODE_SIGNED=${vite}\nWINDOWS_SIGNING_HOW=${plan.how ?? 'none'}\n`);
  }

  const say = {
    yes: plan.azure
      ? `signed (Azure Artifact Signing: account ${plan.azure.account}, profile ${plan.azure.profile}, ${plan.azure.endpoint})`
      : `signed (${plan.how})`,
    no: 'NOT signed — no certificate configured. The installer will trigger an OS warning.',
    'not-notarized':
      'signed but NOT notarized — macOS refuses a downloaded app like this exactly as if it were unsigned.',
    'n/a': 'not applicable on Linux',
  }[plan.signed];
  console.log(`  signing: ${target}: ${say}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
