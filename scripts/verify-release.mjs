#!/usr/bin/env node
/**
 * Say what a build actually produced, and whether it is signed.
 *
 * An unsigned build that everyone assumes is signed is how an unsigned build
 * reaches a user. The secrets in the release workflow are all optional by
 * design -- so that the pipeline is useful before the certificates arrive --
 * which makes it exactly the kind of pipeline where "signed" quietly becomes
 * "not signed" and nobody notices for three releases.
 *
 * So this prints the truth at the end of every build. It does not fail on an
 * unsigned artifact: shipping unsigned is a legitimate decision early on. It
 * fails only when there is nothing to ship at all.
 *
 *   node scripts/verify-release.mjs
 *   node scripts/verify-release.mjs --require-signed   # for the real release
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = join(ROOT, 'apps/desktop/src-tauri/target/release/bundle');
const CONF = join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json');
const REQUIRE_SIGNED = process.argv.includes('--require-signed');

const INSTALLERS = new Set(['.exe', '.msi', '.dmg', '.appimage', '.deb']);

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  amber: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
};

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const mb = (n) => `${(n / 1024 ** 2).toFixed(1)} MB`;

/**
 * Is this artifact signed?
 *
 * Asked of the operating system rather than inferred from whether a secret was
 * present, because "the secret existed" and "the binary is signed" are two
 * different claims and only the second one matters to a user. Where no tool is
 * available -- checking a Windows installer from Linux, say -- it says unknown
 * rather than guessing.
 */
function signature(file) {
  const ext = extname(file).toLowerCase();

  if ((ext === '.exe' || ext === '.msi') && process.platform === 'win32') {
    return windowsSignature(file);
  }

  if (ext === '.dmg' && process.platform === 'darwin') {
    return macSignature(file);
  }

  return { signed: null, detail: 'not checkable on this runner' };
}

/**
 * Authenticode, and the two things "Valid" does not tell you.
 *
 * WHO signed it: the publisher name Windows shows in its prompts, and which
 * route produced it -- an Azure Artifact Signing certificate is issued by
 * "Microsoft ID Verified CS ...", so the log says so instead of leaving it to
 * be inferred from which secrets were set.
 *
 * Whether it is TIMESTAMPED. Without a timestamp a signature is only valid
 * while its certificate is, and an Artifact Signing certificate lives for
 * three days: an untimestamped installer would pass this check on the runner
 * and fail on every machine by the weekend. So that is reported as unsigned.
 */
export function describeAuthenticode(info) {
  if (!info || info.Status !== 'Valid') return { signed: false, detail: info?.Status || 'unsigned' };
  const subject = String(info.Subject ?? '');
  const issuer = String(info.Issuer ?? '');
  const cn = (dn) => /CN=("[^"]+"|[^,]+)/.exec(dn)?.[1]?.replace(/^"|"$/g, '') ?? dn;
  const azure = /Microsoft ID Verified/i.test(issuer);
  const who = `${cn(subject)}${azure ? ' via Azure Artifact Signing' : ` · issuer ${cn(issuer)}`}`;
  if (!info.Timestamped) {
    return {
      signed: false,
      detail: `signed by ${who} but NOT timestamped — stops validating when the certificate expires`,
    };
  }
  return { signed: true, detail: `Authenticode valid · ${who} · timestamped` };
}

function windowsSignature(file) {
  const ps =
    `$s = Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}'; ` +
    '[pscustomobject]@{ Status = [string]$s.Status; ' +
    'Subject = $s.SignerCertificate.Subject; Issuer = $s.SignerCertificate.Issuer; ' +
    'Timestamped = [bool]$s.TimeStamperCertificate } | ConvertTo-Json -Compress';
  const out = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
  try {
    return describeAuthenticode(JSON.parse((out.stdout ?? '').trim()));
  } catch {
    return { signed: false, detail: 'could not read the signature' };
  }
}

/**
 * Signed is not the same as notarized, and on current macOS only the second
 * gets a downloaded app past Gatekeeper. Two things are asked: whether the app
 * inside carries a stapled notarization ticket and Gatekeeper accepts it to
 * run, and whether the disk image itself is accepted to open.
 */
function macSignature(dmg) {
  const cs = spawnSync('codesign', ['--verify', '--strict', dmg], { encoding: 'utf8' });
  if (cs.status !== 0) return { signed: false, detail: 'unsigned' };

  const app = walkApps(join(BUNDLE, 'macos'))[0];
  const appOk =
    app &&
    spawnSync('xcrun', ['stapler', 'validate', app], { encoding: 'utf8' }).status === 0 &&
    spawnSync('spctl', ['-a', '-t', 'exec', app], { encoding: 'utf8' }).status === 0;
  const dmgOk =
    spawnSync('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', dmg], {
      encoding: 'utf8',
    }).status === 0;

  if (appOk && dmgOk) return { signed: true, detail: 'signed and notarized · app and disk image stapled' };
  if (appOk) {
    // What Tauri produces on its own; Apple allows it and Gatekeeper accepts
    // the app. Reported as signed, with the gap named.
    return { signed: true, detail: 'app notarized and stapled · disk image signed, not notarized' };
  }
  return { signed: false, detail: 'signed but NOT notarized — macOS will refuse it' };
}

/** The .app bundles directly under a directory (not walked into: an .app is a folder of thousands of files). */
function walkApps(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.endsWith('.app'))
    .map((e) => join(dir, e.name));
}

function main() {
  const files = walk(BUNDLE);
  const installers = files.filter((f) => INSTALLERS.has(extname(f).toLowerCase()));
  const updates = files.filter((f) => f.endsWith('.sig'));

  console.log(`\n  ${c.bold('Release artifacts')}`);

  if (installers.length === 0) {
    console.error(`  ${c.red('nothing was produced')} — looked in ${BUNDLE}\n`);
    process.exit(1);
  }

  let unsigned = 0;
  for (const file of installers) {
    const { signed, detail } = signature(file);
    const mark = signed === true ? c.green('✓') : signed === false ? c.amber('!') : c.dim('?');
    if (signed === false) unsigned += 1;
    console.log(`  ${mark} ${file.replace(`${BUNDLE}/`, '')}  ${c.dim(`${mb(statSync(file).size)} · ${detail}`)}`);
  }

  console.log(
    updates.length > 0
      ? `\n  ${c.green('✓')} ${updates.length} update payload${updates.length === 1 ? '' : 's'} signed`
      : `\n  ${c.amber('!')} no update payloads — this build cannot be offered as an update`,
  );

  /*
   * The other half of the same question, and the half nobody checks.
   *
   * Signed payloads say this build can BE an update. The channel says whether
   * this build will ever ASK for one — and it is written into the config by
   * `configure-updater.mjs` seconds before the build, from two secrets that are
   * allowed to be absent. Absent, the app installs perfectly and its Settings
   * screen has an explanation where a working button should be. That is a
   * decision worth seeing in the log rather than discovering on a user's machine.
   */
  const channel = (() => {
    try {
      return JSON.parse(readFileSync(CONF, 'utf8')).plugins?.updater ?? null;
    } catch {
      return null;
    }
  })();
  const endpoint = Array.isArray(channel?.endpoints) ? channel.endpoints[0] : null;

  console.log(
    endpoint
      ? `  ${c.green('✓')} update channel: ${c.dim(endpoint)}`
      : `  ${c.amber('!')} no update channel — this build will never ask for an update.\n` +
          `    ${c.dim('Set TAURI_UPDATER_PUBKEY and HARNESS_UPDATE_ENDPOINT; see docs/RELEASING.md.')}`,
  );

  /*
   * THE PAYLOAD THIS PLATFORM NEEDS, WHICH IS NOT THE SAME ON EACH.
   *
   * "N payloads signed" was true on every release so far and still hid the
   * defect it exists to catch. macOS updates from a `.app.tar.gz` and from
   * nothing else; Windows from the `-setup.exe`, Linux from the `.AppImage`.
   * A macOS leg that produces a `.dmg` and no tarball is a leg that built
   * installers, signed nothing, reported success, and left every Mac unable to
   * be offered an update — which is exactly what v0.3.0 and v0.3.1 did.
   *
   * A count cannot see that, because on the macOS runner the count is simply
   * zero and zero was an allowed answer. So the shape is checked per platform,
   * against the payload that platform actually installs.
   */
  const NEEDS = {
    darwin: { ext: '.app.tar.gz', why: 'macOS updates from a .app.tar.gz and nothing else' },
    win32: { ext: '-setup.exe', why: 'Windows updates from the NSIS installer' },
    linux: { ext: '.AppImage', why: 'Linux updates from the AppImage' },
  };
  const need = NEEDS[process.platform];
  if (endpoint && need) {
    const payload = files.find((f) => f.endsWith(need.ext));
    const signed = payload && files.includes(`${payload}.sig`);
    if (!payload) {
      console.log(
        `  ${c.red('✗')} no ${need.ext} — ${need.why}, so no installed copy on this\n` +
          `    platform can ever be offered this version. ${c.dim('Check bundle.targets.')}`,
      );
      if (REQUIRE_SIGNED) process.exit(1);
    } else if (!signed) {
      console.log(
        `  ${c.red('✗')} ${need.ext} has no .sig beside it — the updater refuses an\n` +
          `    unsigned payload, so this version can be offered and never installed.`,
      );
      if (REQUIRE_SIGNED) process.exit(1);
    } else {
      console.log(`  ${c.green('✓')} ${need.ext} + .sig — this platform can be offered this version`);
    }
  }

  if (unsigned > 0) {
    console.log(
      `\n  ${c.amber(`${unsigned} unsigned installer${unsigned === 1 ? '' : 's'}.`)} ` +
        'Users will be warned, and on macOS refused outright.',
    );
    if (REQUIRE_SIGNED) {
      console.error(`  ${c.red('refusing to publish unsigned artifacts')}\n`);
      process.exit(1);
    }
  }
  console.log('');
}

// Importable (verify.mjs tests describeAuthenticode) without running a check.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
