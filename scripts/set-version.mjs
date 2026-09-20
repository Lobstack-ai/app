/**
 * Set the version in every place that declares one.
 *
 *   node scripts/set-version.mjs 0.3.1
 *   node scripts/set-version.mjs 0.3.1 --check   # write nothing, just report
 *
 * The companion to `check-versions.mjs`, sharing its list of sites so the two
 * can never disagree about what "everywhere" means. See `version-sites.mjs` for
 * why that list lives apart from both.
 *
 * Run `pnpm check:versions` afterwards — this script writes, that one is still
 * the thing that says it worked. `pnpm release:version` does both.
 *
 * WHAT THIS DOES NOT DO
 *
 * It does not commit, and it does not tag. A version bump is a decision with a
 * changelog attached, and a script that tags on your behalf is one keystroke
 * away from publishing a release nobody reviewed.
 */

import { SITES } from './version-sites.mjs';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const next = args.find((a) => !a.startsWith('--'));

if (!next) {
  console.error('usage: node scripts/set-version.mjs <version> [--check]\n');
  process.exit(2);
}

/*
 * Semver, loosely, and deliberately loosely: pre-release and build suffixes are
 * legitimate here (0.4.0-rc.1 is a thing we will want), but a bare "0.4" or a
 * stray "v" is not. The tag check in `check-versions.mjs` strips a leading `v`
 * from the TAG, never from this — so accepting one here would write `v0.3.1`
 * into `tauri.conf.json` and produce installers named `Lob-Bot-v0.3.1-*`.
 */
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(next)) {
  console.error(`"${next}" is not a version. Expected e.g. 0.3.1 or 0.4.0-rc.1, with no leading v.\n`);
  process.exit(2);
}

let changed = 0;
let failed = 0;

for (const site of SITES) {
  let before;
  try {
    before = site.read();
  } catch (e) {
    console.log(`✗ ${site.label.padEnd(48)} unreadable: ${e.message}`);
    failed++;
    continue;
  }

  if (before === next) {
    console.log(`· ${site.label.padEnd(48)} ${next} (already)`);
    continue;
  }
  if (checkOnly) {
    console.log(`→ ${site.label.padEnd(48)} ${before} → ${next}`);
    changed++;
    continue;
  }

  try {
    site.write(next);
    console.log(`✓ ${site.label.padEnd(48)} ${before} → ${next}`);
    changed++;
  } catch (e) {
    // Loud, and non-zero at the end. A site that silently refused to be written
    // is the exact failure this script exists to prevent — it would be found
    // three platforms deep into a release run, or not at all.
    console.log(`✗ ${site.label.padEnd(48)} ${e.message}`);
    failed++;
  }
}

console.log(
  failed > 0
    ? `\n${failed} site(s) could not be written. Fix them before tagging.\n`
    : checkOnly
      ? `\n${changed} site(s) would change.\n`
      : `\n${changed} site(s) updated to ${next}. Run \`pnpm check:versions\` to confirm.\n`,
);

process.exit(failed === 0 ? 0 : 1);
