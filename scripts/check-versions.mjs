/**
 * One version, everywhere.
 *
 *   node scripts/check-versions.mjs            # all sites agree
 *   node scripts/check-versions.mjs --tag v0.2.0   # ...and agree with the tag
 *
 * `apps/desktop/src-tauri/tauri.conf.json` names the installer files and is the
 * version the updater compares, so it is the authority. Every other site has to
 * match it.
 *
 * WHY THIS EXISTS
 *
 * Nothing checked. The v0.1.0 release shipped with the daemon's HTTP surface
 * reporting `version: '0.1.0'` from a hardcoded string that would have kept
 * saying 0.1.0 forever. Worse, tagging `v0.2.0` without editing
 * `tauri.conf.json` produces installers called `Lob-Bot-0.1.0-x64-setup.exe`
 * and an updater manifest that never offers them — a release that looks fine in
 * CI, uploads real files, and cannot be installed as an upgrade by anyone.
 *
 * The tag check runs in the release workflow, so that failure is impossible
 * rather than merely unlikely.
 */
import { AUTHORITY, SITES, currentVersion } from './version-sites.mjs';

/*
 * The list of sites used to live here. It now lives in `version-sites.mjs`,
 * because `set-version.mjs` needs the same list to WRITE them and a checker
 * whose list has drifted from the setter's is worse than no checker: it passes.
 */
const expected = currentVersion();

let failures = 0;
console.log(`version authority: ${AUTHORITY} -> ${expected}\n`);
for (const site of SITES) {
  let got;
  try {
    got = site.read();
  } catch (e) {
    got = `<unreadable: ${e.message}>`;
  }
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${site.label.padEnd(48)} ${got ?? '<not found>'}`);
}

// --tag v0.2.0 : the git tag must match, or the installers are misnamed.
const tagIdx = process.argv.indexOf('--tag');
if (tagIdx > -1) {
  const raw = process.argv[tagIdx + 1] ?? '';
  const tag = raw.replace(/^refs\/tags\//, '');
  const stripped = tag.replace(/^v/, '');
  /*
   * A PRERELEASE TAG IS THE SAME BUILD, REHEARSED.
   *
   * `release.yml` treats any tag containing a hyphen as a prerelease —
   * installable, invisible to /releases/latest, never offered to an installed
   * copy as an update — and both it and docs/RELEASING.md name `v0.3.0-rc.1`
   * as THE way to rehearse a release before committing to it.
   *
   * That rehearsal could never run. This compared the whole tag, so
   * `0.4.0-rc.1 !== 0.4.0` failed "Versions agree" on all three platforms
   * about ninety seconds in, producing nothing — the same step, and the same
   * shape of failure, that stopped the first v0.3.1 attempt for a real reason.
   * A rehearsal that cannot be rehearsed is worse than none: it is documented,
   * so somebody reaches for it exactly when they are being careful.
   *
   * So the suffix is dropped before comparing. `v0.4.0-rc.1` builds 0.4.0 and
   * is published as a prerelease; `v0.5.0-rc.1` against 0.4.0 still fails,
   * because the part before the hyphen is what has to agree.
   */
  const core = stripped.replace(/[-+].*$/, '');
  const ok = core === expected;
  if (!ok) failures++;
  console.log(
    `\n${ok ? '✓' : '✗'} git tag ${tag} matches ${AUTHORITY} (${expected})` +
      (ok
        ? ''
        : `\n  Tagging ${tag} without bumping ${AUTHORITY} produces installers named ` +
          `Lob-Bot-${expected}-*, and an updater manifest that never offers them.`),
  );
}

console.log(
  failures === 0
    ? '\nall version sites agree.\n'
    : `\n${failures} disagreement(s). Run \`node scripts/set-version.mjs ${expected}\` to fix them all.\n`,
);
process.exit(failures === 0 ? 0 : 1);
