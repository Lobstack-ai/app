import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * THIRD_PARTY_LICENSES.txt (scripts/third-party-licenses.mjs): the notices
 * that travel with the installer and the UI (READINESS.md, L4). Run as the
 * packager runs it, from the real workspace.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/third-party-licenses.mjs');
const PACKAGER = join(ROOT, 'scripts/package-daemon.mjs');
const AUDIT = join(ROOT, 'scripts/oss-audit.mjs');

let dir: string;
let text: string;

function generate(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 60_000,
  });
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'third-party-'));
  const out = join(dir, 'THIRD_PARTY_LICENSES.txt');
  const run = generate([`--out=${out}`]);
  expect(run.status, run.stderr).toBe(0);
  text = readFileSync(out, 'utf8');
}, 90_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('THIRD_PARTY_LICENSES.txt', () => {
  it('lists the npm packages the app ships, each with its own licence text', () => {
    expect(text).toMatch(/^react@18\.\d+\.\d+\nLicence: MIT\n/m);
    expect(text).toMatch(/^better-sqlite3@\d+\.\d+\.\d+\nLicence: MIT\n/m);
    expect(text).toMatch(/^playwright-core@[\d.]+\nLicence: Apache-2\.0\n/m);
    // The licence file's own words, not just the name of the licence.
    const react = text.slice(text.search(/^react@/m));
    expect(react.slice(0, 1200)).toMatch(/Copyright \(c\) (Facebook|Meta Platforms), Inc\. and (its )?affiliates\.[\s\S]*Permission is hereby granted, free of charge/);
  });

  it('carries the OFL text for both fonts, with each one’s copyright', () => {
    expect(text).toMatch(/^Geist\nLicence: OFL-1\.1\n/m);
    expect(text).toMatch(/^JetBrains Mono\nLicence: OFL-1\.1\n/m);
    expect(text).toContain('The Geist Project Authors');
    expect(text).toContain('The JetBrains Mono Project Authors');
    expect(text.match(/SIL OPEN FONT LICENSE Version 1\.1/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('includes Node’s licence and npm’s Artistic-2.0', () => {
    expect(text).toContain(`Node.js ${process.version}`);
    expect(text).toContain('Node.js is licensed for use as follows');
    expect(text).toMatch(/^npm@[\d.]+\nLicence: Artistic-2\.0\n/m);
    expect(text).toContain('The Artistic License 2.0');
  });

  it('lists the Rust crates, the MPL ones with where their source is', () => {
    expect(text).toMatch(/^tauri \d+\.\d+\.\d+ +(Apache-2\.0 OR MIT|MIT OR Apache-2\.0)$/m);
    expect(text).toMatch(/^cssparser [\d.]+ +MPL-2\.0\n +source: https:\/\/crates\.io\/crates\/cssparser\/[\d.]+$/m);
    expect(text).not.toContain('harness-desktop');
  });

  it('leaves the Copilot CLI out unless it is bundled, and puts its licence in when it is', () => {
    expect(text).not.toMatch(/^@github\/copilot@/m);
    expect(text).not.toContain('GitHub Copilot CLI License');
    expect(text).toMatch(/^@github\/copilot-sdk@[\d.]+\nLicence: MIT\n/m); // the SDK always ships

    const licence = join(dir, 'LICENSE.md');
    writeFileSync(licence, 'GitHub Copilot CLI License\n\nfixture text\n');
    const out = join(dir, 'with-copilot.txt');
    const run = generate([`--out=${out}`, `--copilot-license=${licence}`]);
    expect(run.status, run.stderr).toBe(0);
    const withCopilot = readFileSync(out, 'utf8');
    expect(withCopilot).toContain("GitHub Copilot CLI, (c) GitHub, under the GitHub Copilot CLI License, not covered by this project's");
    expect(withCopilot).toContain('fixture text');
  }, 90_000);

  it('is not made when the licence audit fails', () => {
    const failing = join(dir, 'failing-audit.mjs');
    writeFileSync(failing, "console.log(JSON.stringify({ failures: ['left-pad@1.0.0: copyleft: GPL-3.0'] })); process.exit(1);\n");
    const out = join(dir, 'never.txt');
    const run = generate([`--out=${out}`], { HARNESS_OSS_AUDIT: failing });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('left-pad@1.0.0: copyleft: GPL-3.0');
    expect(existsSync(out)).toBe(false);
  });

  /*
   * v0.11.28 shipped with no macOS build: on macOS a pipe is written
   * asynchronously, so the audit's process.exit() straight after printing its
   * ~600 kB report cut the JSON off (exit 0) and generation failed. Linux and
   * Windows write pipes synchronously, so CI never saw it. This preload makes
   * stdout asynchronous here too, the way it is on a Mac.
   */
  it('gets the whole audit report even when stdout is written asynchronously, as on macOS', () => {
    const preload = join(dir, 'async-stdout.mjs');
    writeFileSync(
      preload,
      'const write = process.stdout.write.bind(process.stdout);\n' +
        'process.stdout.write = (chunk, enc, cb) => { setImmediate(() => write(chunk, enc, cb)); return true; };\n',
    );
    const run = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, AUDIT, '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: 60_000,
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.length).toBeGreaterThan(64 * 1024);
    const report = JSON.parse(run.stdout);
    expect(report.failures).toEqual([]);
    expect(report.runtime.length).toBeGreaterThan(100);
  }, 90_000);

  it('stops packaging, before the last package is touched, when it cannot be made', () => {
    const failing = join(dir, 'failing-audit.mjs');
    writeFileSync(failing, 'process.exit(3);\n');
    const manifest = join(ROOT, 'apps/desktop/src-tauri/resources/daemon/manifest.json');
    const before = existsSync(manifest) ? statSync(manifest).mtimeMs : null;
    const run = spawnSync(process.execPath, [PACKAGER], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, HARNESS_OSS_AUDIT: failing },
      timeout: 60_000,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('could not generate THIRD_PARTY_LICENSES.txt');
    expect(existsSync(manifest) ? statSync(manifest).mtimeMs : null).toBe(before);
  });
});
