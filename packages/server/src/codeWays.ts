/**
 * How to run what is in a project: the file in front, and what the project
 * itself says it does (package.json scripts, cargo, go, its tests).
 *
 * The programs are the person's own, found the way their terminal finds them.
 * JavaScript and TypeScript run even on a computer without Node: Lobstack
 * comes with one.
 */

import { inRoom } from '@harness/runtime';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { delimiter, extname, join, posix } from 'node:path';
import type { CodeWay } from '@harness/core';
import { insideOf } from './codeService.js';
import { terminalEnv } from './terminal.js';

export interface Launch {
  way: CodeWay;
  /** Absent when something is missing. On Windows `args` can be a whole command line, for cmd. */
  exec: { file: string; args: string[] | string; cwd: string } | null;
  /** How it can be debugged, if it can: what runs it, and the file. */
  debug: { kind: 'node' | 'python'; file: string; before: string[]; program: string; cwd: string } | null;
}

/* ------------------------- this computer's programs ------------------------- */

const WINDOWS = process.platform === 'win32';
const answer = (file: string, args: string[], env: NodeJS.ProcessEnv): Promise<string | null> =>
  new Promise((done) => {
    const start = inRoom(file, args);
    execFile(start.file, start.args, { env, timeout: 6_000, windowsHide: true }, (err, stdout, stderr) => done(err ? null : `${stdout}${stderr}`.trim()));
  });

/**
 * An app opened from the Dock doesn't have the PATH a terminal has: Homebrew
 * and nvm add themselves in the shell's profile. So the shell is asked, once.
 */
let shellPath: Promise<string | null> | null = null;
export async function runEnv(): Promise<NodeJS.ProcessEnv> {
  const env = terminalEnv();
  if (process.platform !== 'darwin') return env;
  shellPath ??= answer(env.SHELL && existsSync(env.SHELL) ? env.SHELL : '/bin/zsh', ['-lc', 'printf "\\n%s" "$PATH"'], env).then((out) => out?.split('\n').at(-1) || null);
  const path = await shellPath;
  return path ? { ...env, PATH: path } : env;
}

const pathOf = (env: NodeJS.ProcessEnv): string => Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
/** A program by name, as the person's shell would find it. */
export function onPath(name: string, env: NodeJS.ProcessEnv): string | null {
  const ends = WINDOWS ? ['.exe', '.cmd', '.bat'] : [''];
  for (const dir of pathOf(env).split(delimiter)) {
    if (!dir) continue;
    for (const end of ends) {
      const at = join(dir.replace(/^"|"$/g, ''), `${name}${end}`);
      try {
        const s = statSync(at);
        if (s.isFile() && (WINDOWS || s.mode & 0o111)) return at;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/** What each program says its version is. Null when it doesn't run, as Windows' own stand-in for Python doesn't. */
const said = new Map<string, Promise<string | null>>();
function versionOf(file: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const had = said.get(file);
  if (had) return had;
  const now = answer(file, ['--version'], env);
  said.set(file, now);
  // One that isn't there yet may be installed in a minute.
  void now.then((v) => v ?? said.delete(file));
  return now;
}
const numbers = (v: string | null): [number, number] => {
  const m = /(\d+)\.(\d+)/.exec(v ?? '');
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
};

interface NodeFound {
  file: string;
  at: [number, number];
  own: boolean;
}
async function findNode(env: NodeJS.ProcessEnv): Promise<NodeFound> {
  const file = onPath('node', env);
  const at = file ? numbers(await versionOf(file, env)) : ([0, 0] as [number, number]);
  // Older than 18 can't be debugged the way this does it, and few projects still run on it.
  return file && at[0] >= 18 ? { file, at, own: false } : { file: process.execPath, at: numbers(process.version), own: true };
}
/** What it takes for this Node to read TypeScript itself, or null when it can't. */
const types = ([a, b]: [number, number]): string[] | null => (a > 23 || (a === 23 && b >= 6) || (a === 22 && b >= 18) ? [] : (a === 22 && b >= 6) || a === 23 ? ['--experimental-strip-types'] : null);

async function findPython(root: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  for (const dir of ['.venv', 'venv']) {
    const at = join(root, dir, ...(WINDOWS ? ['Scripts', 'python.exe'] : ['bin', 'python']));
    if (existsSync(at)) return at;
  }
  for (const name of WINDOWS ? ['py', 'python', 'python3'] : ['python3', 'python']) {
    const at = onPath(name, env);
    if (at && numbers(await versionOf(at, env))[0] >= 3) return at;
  }
  return null;
}

/* ------------------------------ one file ------------------------------ */

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
/** Languages with one program that takes the file. */
const PLAIN: Readonly<Record<string, readonly [tool: string, before: readonly string[], name: string, get: string]>> = {
  '.rb': ['ruby', [], 'Ruby', 'ruby-lang.org'],
  '.php': ['php', [], 'PHP', 'php.net'],
  '.lua': ['lua', [], 'Lua', 'lua.org'],
  '.pl': ['perl', [], 'Perl', 'perl.org'],
  '.java': ['java', [], 'Java', 'adoptium.net'],
  '.go': ['go', ['run'], 'Go', 'go.dev'],
  '.sh': ['bash', [], 'Bash', 'gitforwindows.org'],
  '.ps1': [WINDOWS ? 'powershell' : 'pwsh', ['-NoLogo', '-ExecutionPolicy', 'Bypass', '-File'], 'PowerShell', 'aka.ms/powershell'],
};

async function fileWay(root: string, path: string, env: NodeJS.ProcessEnv): Promise<Launch | null> {
  const ext = extname(path).toLowerCase();
  const full = insideOf(root, path).full;
  if (!existsSync(full)) return null;
  const way = (note: string, missing: string | null = null, debug = false): CodeWay => ({ id: 'file', label: `Run ${nameOf(path)}`, note, kind: 'file', debug: debug && !missing, missing });
  const js = /^\.[cm]?js$/.test(ext);
  const ts = /^\.[cm]?ts$/.test(ext) && !/\.d\.[cm]?ts$/.test(path);
  if (js || ts) {
    let node = await findNode(env);
    const tsx = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    if (ts && !types(node.at) && !node.own) {
      const own = { file: process.execPath, at: numbers(process.version), own: true };
      if (types(own.at)) node = own;
    }
    const read = ts ? types(node.at) : [];
    const name = node.own ? 'Node, the one in Lobstack' : `Node ${node.at.join('.')}`;
    if (!read && !existsSync(tsx)) return { way: way(name, 'TypeScript needs Node 22.6 or newer. Get it at nodejs.org'), exec: null, debug: null };
    return {
      way: way(ts && existsSync(tsx) ? 'tsx' : name, null, read !== null),
      exec: { file: node.file, args: ts && existsSync(tsx) ? [tsx, full] : [...read!, full], cwd: root },
      debug: read ? { kind: 'node', file: node.file, before: read, program: full, cwd: root } : null,
    };
  }
  if (ext === '.py') {
    const python = await findPython(root, env);
    if (!python) return { way: way('Python', 'Python isn’t on this computer. Get it at python.org'), exec: null, debug: null };
    const [a, b] = numbers(await versionOf(python, env));
    return { way: way(`Python ${a}.${b}`, null, true), exec: { file: python, args: [full], cwd: root }, debug: { kind: 'python', file: python, before: [], program: full, cwd: root } };
  }
  if (WINDOWS && (ext === '.bat' || ext === '.cmd')) return { way: way('Windows'), exec: { file: process.env.ComSpec ?? 'cmd.exe', args: `/d /s /c ""${full}""`, cwd: root }, debug: null };
  const plain = PLAIN[ext];
  if (!plain) return null;
  const [tool, before, name, get] = plain;
  const file = onPath(tool, env);
  return file ? { way: way(name), exec: { file, args: [...before, full], cwd: root }, debug: null } : { way: way(name, `${name} isn’t on this computer. Get it at ${get}`), exec: null, debug: null };
}

/* ------------------------- what the project does ------------------------- */

const read = (file: string): string | null => {
  try {
    return statSync(file).size < 1_000_000 ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
};
/** A program that on Windows may be a .cmd, which only cmd can start. */
function start(file: string, args: string[], cwd: string): NonNullable<Launch['exec']> {
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args, cwd };
  return { file: process.env.ComSpec ?? 'cmd.exe', args: `/d /s /c ""${file}" ${args.join(' ')}"`, cwd };
}

/** The package.json nearest the file in front, then the project's own. */
function packages(root: string, path: string | undefined): string[] {
  const out: string[] = [];
  let at = path ? posix.dirname(path) : '.';
  for (let i = 0; i < 12 && at !== '.' && at !== '/'; i += 1) {
    if (existsSync(join(insideOf(root, at).full, 'package.json'))) {
      out.push(at);
      break;
    }
    at = posix.dirname(at);
  }
  if (existsSync(join(root, 'package.json'))) out.push('');
  return out;
}

/** The order people look for them in. Scripts npm runs by itself are left out. */
const FIRST = ['dev', 'start', 'serve', 'build', 'test'];
const QUIET = /^(?:prepare|install|publish|version)$/;

function scripts(root: string, path: string | undefined, env: NodeJS.ProcessEnv): Launch[] {
  const out: Launch[] = [];
  for (const dir of packages(root, path)) {
    const folder = dir ? insideOf(root, dir).full : root;
    let all: Record<string, unknown>;
    try {
      const j = JSON.parse(read(join(folder, 'package.json')) ?? '{}') as { scripts?: unknown };
      all = j.scripts && typeof j.scripts === 'object' ? (j.scripts as Record<string, unknown>) : {};
    } catch {
      continue;
    }
    const has = (f: string): boolean => existsSync(join(folder, f)) || existsSync(join(root, f));
    const tool = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : 'npm';
    const file = onPath(tool, env);
    const rank = (n: string): number => (FIRST.includes(n) ? FIRST.indexOf(n) : FIRST.length);
    const before = (n: string): boolean => /^(?:pre|post)./.test(n) && all[n.replace(/^(?:pre|post)/, '')] !== undefined;
    // A name goes on a command line, so only plain ones.
    const names = Object.keys(all).filter((n) => typeof all[n] === 'string' && /^\w[\w:.@/-]*$/.test(n) && !QUIET.test(n) && !before(n));
    for (const name of names.sort((a, b) => rank(a) - rank(b)).slice(0, 40)) {
      out.push({
        way: {
          id: `npm:${dir}:${name}`, label: `${tool} run ${name}`, note: `${dir ? `${dir} · ` : ''}${String(all[name])}`, kind: /^test(?:$|[:.-])/.test(name) ? 'test' : 'script', debug: false,
          missing: file ? null : tool === 'npm' ? 'Node.js isn’t on this computer. Get it at nodejs.org' : `${tool} isn’t on this computer`,
        },
        exec: file ? start(file, ['run', name], folder) : null,
        debug: null,
      });
    }
  }
  return out;
}

const holds = (root: string, name: RegExp): boolean => {
  try {
    return readdirSync(root).some((f) => name.test(f));
  } catch {
    return false;
  }
};

async function others(root: string, env: NodeJS.ProcessEnv): Promise<Launch[]> {
  const out: Launch[] = [];
  const add = (id: string, tool: string, args: string[], kind: CodeWay['kind'], note: string, name: string, get: string): void => {
    const file = onPath(tool, env);
    out.push({ way: { id, label: `${tool} ${args.join(' ')}`, note, kind, debug: false, missing: file ? null : `${name} isn’t on this computer. Get it at ${get}` }, exec: file ? start(file, args, root) : null, debug: null });
  };
  if (existsSync(join(root, 'Cargo.toml'))) {
    add('cargo:run', 'cargo', ['run'], 'script', 'Builds and runs it', 'Rust', 'rustup.rs');
    add('cargo:test', 'cargo', ['test'], 'test', 'Runs its tests', 'Rust', 'rustup.rs');
  }
  if (existsSync(join(root, 'go.mod'))) {
    add('go:run', 'go', ['run', '.'], 'script', 'Builds and runs it', 'Go', 'go.dev');
    add('go:test', 'go', ['test', './...'], 'test', 'Runs its tests', 'Go', 'go.dev');
  }
  const tests = [root, join(root, 'tests'), join(root, 'test')].some((d) => holds(d, /^test_\w+\.py$|_test\.py$/));
  if (tests) {
    const python = await findPython(root, env);
    const pytest = python !== null && (await answer(python, ['-c', 'import pytest'], env)) !== null;
    const args = pytest ? ['-m', 'pytest'] : ['-m', 'unittest', 'discover', ...(holds(join(root, 'tests'), /^test_/) ? ['-s', 'tests'] : [])];
    out.push({ way: { id: 'py:test', label: pytest ? 'pytest' : 'unittest', note: 'Runs its Python tests', kind: 'test', debug: false, missing: python ? null : 'Python isn’t on this computer. Get it at python.org' }, exec: python ? { file: python, args, cwd: root } : null, debug: null });
  }
  return out;
}

/** Every way to run something here, the file in front first. */
export async function waysIn(root: string, path?: string): Promise<{ launches: Launch[]; env: NodeJS.ProcessEnv }> {
  const env = await runEnv();
  const file = path ? await fileWay(root, path, env) : null;
  return { launches: [...(file ? [file] : []), ...scripts(root, path, env), ...(await others(root, env))], env };
}
