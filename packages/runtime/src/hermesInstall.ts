/**
 * Hermes Agent, installed by Lobstack from Settings › Runtime the way Claude
 * Code and Codex are: pinned, checked and into a folder of ours.
 *
 * Hermes is a Python program, so it goes into a virtual environment of its
 * own made with the person's Python (3.11 to 3.13; Hermes 0.19.0's range),
 * with the same discipline the npm adapters have (acpAdapters.ts):
 *
 *   - every package and version fixed by a lock in this repository, with a
 *     hash for every file it may install (`adapters/hermes/lock.json`, made
 *     with `uv pip compile --universal --generate-hashes`), and installed with
 *     `pip --require-hashes`, which refuses a file that does not match;
 *   - wheels only (`--only-binary=:all:`), so no package's own setup code runs;
 *     no dependency resolution (`--no-deps`): only what the lock lists;
 *   - from PyPI only, with pip's `--isolated` (no user or site config, no
 *     PIP_* variables), into `<adapterDir>/hermes-<version>`, checked
 *     afterwards with Hermes's own documented check (`hermes acp --version`).
 *
 * With no suitable Python on the computer, nothing is installed: Settings
 * says where to get Hermes, as before.
 *
 * To move to a new version: regenerate the lock with the command in it, and
 * update `HERMES_PIN.version`.
 */

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import hermesLock from './adapters/hermes/lock.json';
import { inRoom } from './room.js';

export const HERMES_PIN = {
  id: 'hermes',
  package: hermesLock.package,
  version: hermesLock.version,
  /** Measured on Linux x64: the virtual environment after install. */
  sizeMb: 165,
} as const;

/** Where Lobstack's own Hermes lives, and its programs. */
export function hermesPaths(dir: string, platform: NodeJS.Platform = process.platform): { root: string; python: string; hermes: string; done: string } {
  const root = join(dir, `hermes-${HERMES_PIN.version}`);
  const bin = platform === 'win32' ? join(root, 'Scripts') : join(root, 'bin');
  const exe = platform === 'win32' ? '.exe' : '';
  return { root, python: join(bin, `python${exe}`), hermes: join(bin, `hermes${exe}`), done: join(root, '.lobstack-installed') };
}

/** Installed by us, and finished: the marker is written only after the check passed. */
export function hermesInstalled(dir: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = hermesPaths(dir, platform);
  return existsSync(p.hermes) && existsSync(p.done);
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const start = inRoom(command, args);
    execFile(start.file, start.args, { env, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${String(stdout)}\n${String(stderr)}`.trim() });
    });
  });
}

/** A Python's `major.minor`, from what `--version` printed. */
export function pythonVersion(said: string): [number, number] | null {
  const m = /Python\s+(\d+)\.(\d+)/.exec(said);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Hermes 0.19.0 runs on 3.11 to 3.13. */
export function pythonFits(v: [number, number] | null): boolean {
  return v !== null && v[0] === 3 && v[1] >= 11 && v[1] <= 13;
}

/**
 * The person's Python that Hermes can run on, as a command and the arguments
 * before the script's: `py -3.12` (the Windows launcher), `python3.12`,
 * `python3`, `python`. Null when there is none. Only `--version` is run.
 */
export async function findPython(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): Promise<{ command: string; args: string[] } | null> {
  const tries: Array<{ command: string; args: string[] }> =
    platform === 'win32'
      ? [
          { command: 'py', args: ['-3.13'] },
          { command: 'py', args: ['-3.12'] },
          { command: 'py', args: ['-3.11'] },
          { command: 'python', args: [] },
          { command: 'python3', args: [] },
        ]
      : [
          { command: 'python3.13', args: [] },
          { command: 'python3.12', args: [] },
          { command: 'python3.11', args: [] },
          { command: 'python3', args: [] },
          { command: 'python', args: [] },
        ];
  for (const t of tries) {
    const r = await run(t.command, [...t.args, '--version'], env, 10_000);
    if (r.ok && pythonFits(pythonVersion(r.out))) return t;
  }
  return null;
}

/** The environment pip and venv run with: the person's PATH and home, and nothing that steers Python. */
function pythonEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(PYTHON|PIP_|VIRTUAL_ENV$|CONDA)/i.test(k)) continue;
    out[k] = v;
  }
  out.PIP_DISABLE_PIP_VERSION_CHECK = '1';
  return out;
}

/**
 * In ACP mode Hermes's stdin is the protocol's channel, read by a blocking
 * read on a thread of its own (acp/stdio.py). On Windows every program
 * Hermes starts without saying what its stdin is gets that same pipe -- and
 * any operation on it waits for the pending read, which waits for
 * Lobstack, which waits for Hermes. Git Bash queries its stdin as it
 * starts, so Hermes's first file write never ended (found on the Windows
 * runner; reproduced there with a Hermes-shaped Python). Nothing Hermes
 * starts should read the protocol's channel anyway, so in `hermes acp`
 * (not its interactive `--setup`) a child started without a stdin gets
 * none. Python runs every `.pth` line that imports at start-up; this one
 * is in Lobstack's own install of Hermes only, never one the person has.
 * Hermes 0.19.0's `_bash_starts` is the call that needs it.
 */
export const ACP_STDIN_GUARD = [
  '# Lobstack: in `hermes acp`, a child Hermes starts without a stdin gets none, not the ACP channel (see hermesInstall.ts).',
  'import subprocess, sys',
  '',
  "def _lobstack_guard():",
  "    args = [a.lower() for a in sys.argv[1:]]",
  "    if 'acp' not in args or '--setup' in args:",
  '        return',
  '    _init = subprocess.Popen.__init__',
  '    def __init__(self, args, *rest, **kw):',
  '        # stdin is the third positional after args (bufsize, executable, stdin): left alone when given that way.',
  "        if len(rest) < 3 and kw.get('stdin') is None:",
  "            kw['stdin'] = subprocess.DEVNULL",
  '        _init(self, args, *rest, **kw)',
  '    subprocess.Popen.__init__ = __init__',
  '',
  '_lobstack_guard()',
  '',
].join('\n');

/** The guard is in a `lib/pythonX.Y/site-packages` of this install (not Windows' `Lib`). */
export function hasGuardElsewhere(root: string): boolean {
  const lib = join(root, 'lib');
  return existsSync(lib) && readdirSync(lib).some((py) => existsSync(join(lib, py, 'site-packages', 'lobstack_acp_stdin.pth')));
}

/** Write the guard into the install's site-packages (Windows `Lib`, elsewhere `lib/pythonX.Y`). */
export function writeAcpStdinGuard(root: string): string | null {
  const candidates = [join(root, 'Lib', 'site-packages')];
  const lib = join(root, 'lib');
  if (existsSync(lib)) for (const py of readdirSync(lib)) candidates.push(join(lib, py, 'site-packages'));
  const sp = candidates.find((c) => existsSync(c));
  if (!sp) return null;
  writeFileSync(join(sp, 'lobstack_acp_stdin.py'), ACP_STDIN_GUARD);
  writeFileSync(join(sp, 'lobstack_acp_stdin.pth'), 'import lobstack_acp_stdin\n');
  return sp;
}

/**
 * Install Hermes into our folder. Throws with the reason it could not, in a
 * line a person can read; a half-made folder is taken away first.
 */
export async function installHermes(dir: string, python: { command: string; args: string[] }, env: NodeJS.ProcessEnv): Promise<void> {
  const p = hermesPaths(dir);
  const penv = pythonEnv(env);
  mkdirSync(dir, { recursive: true });
  rmSync(p.root, { recursive: true, force: true });
  const venv = await run(python.command, [...python.args, '-I', '-m', 'venv', p.root], penv, 120_000);
  if (!venv.ok || !existsSync(p.python)) {
    rmSync(p.root, { recursive: true, force: true });
    throw new Error(`Python couldn’t make a folder for Hermes: ${venv.out.split('\n').slice(-2).join(' ')}`);
  }
  const reqFile = join(p.root, 'lobstack-requirements.txt');
  writeFileSync(reqFile, hermesLock.requirements);
  const pip = await run(
    p.python,
    [
      '-I', '-m', 'pip', 'install',
      '--isolated', '--no-input', '--no-cache-dir', '--disable-pip-version-check',
      '--require-hashes', '--no-deps', '--only-binary=:all:',
      '--index-url', 'https://pypi.org/simple',
      '-r', reqFile,
    ],
    penv,
    15 * 60_000,
  );
  if (!pip.ok) {
    rmSync(p.root, { recursive: true, force: true });
    throw new Error(`Hermes didn’t install: ${pip.out.split('\n').filter((l) => l.trim()).slice(-2).join(' ')}`);
  }
  writeAcpStdinGuard(p.root);
  const check = await run(p.hermes, ['acp', '--version'], penv, 60_000);
  if (!check.ok || !/\d+\.\d+/.test(check.out)) {
    rmSync(p.root, { recursive: true, force: true });
    throw new Error('Hermes installed but did not start, so it was taken away again.');
  }
  writeFileSync(p.done, `${HERMES_PIN.package}==${HERMES_PIN.version}\n`);
}
