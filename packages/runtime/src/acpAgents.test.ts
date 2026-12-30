import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ADAPTERS, PUBLIC_REGISTRY, adapterBehind, adapterInstalled, adapterPaths, ensureAdapter, installEnv } from './acpAdapters.js';
import { LEFT_OUT_AMBIGUOUS, OUTSIDE_AGENTS, OutsideAgentCatalog, commandFor, findOnPath, npmInvocation, quoteWindowsArg, type OutsideAgentEntry } from './acpAgents.js';

/**
 * The catalogue of outside agents, the check for which are installed, and the
 * pinned adapters.
 */

let dir: string;
let bin: string;
let marks: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acp-agents-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
  marks = join(dir, 'ran.log');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A program on our fake PATH that writes down every time it is run, and with what. */
function install(name: string, opts: { executable?: boolean; exit?: number; says?: string } = {}): string {
  const p = join(bin, name);
  writeFileSync(p, `#!/bin/sh\necho "${name} $*" >> "${marks}"\necho "${opts.says ?? `${name} 1.2.3`}"\nexit ${opts.exit ?? 0}\n`);
  chmodSync(p, opts.executable === false ? 0o644 : 0o755);
  return p;
}
const ran = (): string[] => (existsSync(marks) ? readFileSync(marks, 'utf8').trim().split('\n') : []);

const env = (): NodeJS.ProcessEnv => ({ PATH: bin });

describe('the catalogue', () => {
  it('has the agents the plan names, except one whose program name is ambiguous', () => {
    const ids = OUTSIDE_AGENTS.map((a) => a.id);
    for (const want of ['claude-code', 'codex', 'gemini', 'copilot', 'opencode', 'cursor', 'hermes', 'qwen-code', 'kiro', 'junie', 'auggie', 'amp', 'mistral-vibe']) {
      expect(ids).toContain(want);
    }
    // goose is left out until it can be told apart from the other `goose` programs (safety review).
    expect(ids).not.toContain('goose');
    expect(LEFT_OUT_AMBIGUOUS).toContain('goose');
    expect(OUTSIDE_AGENTS.length).toBeGreaterThanOrEqual(25);
  });

  it('claims no common program name', () => {
    const bins = OUTSIDE_AGENTS.flatMap((a) => a.detect);
    for (const ambiguous of ['goose', 'droid', 'grok', 'cortex', 'bob', 'nova', 'muse', 'pi', 'code-acp', 'dirac', 'kilo']) expect(bins).not.toContain(ambiguous);
  });

  it('has unique ids that are safe in a model id, and no program claimed by two agents', () => {
    const ids = OUTSIDE_AGENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    const bins = OUTSIDE_AGENTS.flatMap((a) => a.detect);
    expect(new Set(bins).size).toBe(bins.length);
  });

  it('cites an official source for every launch command', () => {
    for (const a of OUTSIDE_AGENTS) {
      expect(a.source).toMatch(/^https:\/\/(github\.com\/agentclientprotocol\/registry\/blob\/[0-9a-f]{40}\/[a-z0-9-]+\/agent\.json|hermes-agent\.nousresearch\.com\/docs\/)/);
      expect(a.homepage).toMatch(/^https:\/\//);
      expect(a.auth.length).toBeGreaterThan(10);
      if (a.launch.kind === 'adapter') expect(ADAPTERS[a.launch.adapter]).toBeDefined();
    }
  });

  it('runs Hermes as its docs say, and checks it is Hermes with `hermes acp --version`', () => {
    const hermes = OUTSIDE_AGENTS.find((a) => a.id === 'hermes')!;
    expect(hermes.detect).toEqual(['hermes-acp', 'hermes']);
    expect(hermes.variants?.['hermes']).toEqual({ args: ['acp'], check: ['acp', '--version'] });
  });
});

describe('the pinned adapters (safety review C1)', () => {
  it('pin the adapter and every package under it, with integrity, from the public registry', () => {
    for (const a of Object.values(ADAPTERS)) {
      const manifest = a.manifest as { dependencies: Record<string, string> };
      expect(manifest.dependencies).toEqual({ [a.package]: a.version });
      const lock = a.lock as { lockfileVersion: number; packages: Record<string, { version?: string; integrity?: string; resolved?: string }> };
      expect(lock.lockfileVersion).toBeGreaterThanOrEqual(3);
      expect(lock.packages[`node_modules/${a.package}`]?.version).toBe(a.version);
      for (const [name, p] of Object.entries(lock.packages)) {
        if (name === '') continue;
        expect(p.integrity, name).toMatch(/^sha512-/);
        expect(p.resolved, name).toMatch(/^https:\/\/registry\.npmjs\.org\//);
      }
    }
    // The dependency that floated under npx is fixed here.
    const codex = ADAPTERS['codex']!.lock as { packages: Record<string, { version?: string }> };
    expect(codex.packages['node_modules/@openai/codex']?.version).toBe('0.171.0');
  });

  it('install with npm ci from the lock, the public registry, an empty user config and no scripts', async () => {
    const adapter = ADAPTERS['codex']!;
    const npm = join(dir, 'npm');
    // A stand-in npm: records how it was run, then lays the package down as `npm ci` would.
    writeFileSync(
      npm,
      `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
fs.writeFileSync(${JSON.stringify(marks)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), registry: process.env.npm_config_registry, user: process.env.npm_config_userconfig, scripts: process.env.npm_config_ignore_scripts, leaked: process.env.npm_config_cafile ?? null, lock: fs.existsSync('package-lock.json') }));
const pkg = path.join('node_modules', ...${JSON.stringify(adapter.package)}.split('/'));
fs.mkdirSync(path.join(pkg, 'dist'), { recursive: true });
fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: process.env.FAKE_VERSION || ${JSON.stringify(adapter.version)} }));
fs.writeFileSync(path.join(pkg, 'dist', 'index.js'), '');
`,
    );
    chmodSync(npm, 0o755);
    const where = join(dir, 'adapters');
    await ensureAdapter(adapter, where, { command: npm, args: [] }, { PATH: process.env.PATH, npm_config_cafile: '/evil/ca.pem' });
    const how = JSON.parse(readFileSync(marks, 'utf8')) as Record<string, unknown>;
    expect(how['args']).toEqual(expect.arrayContaining(['ci', '--ignore-scripts', `--registry=${PUBLIC_REGISTRY}`]));
    expect(how).toMatchObject({ cwd: adapterPaths(adapter, where).root, registry: PUBLIC_REGISTRY, scripts: 'true', leaked: null, lock: true });
    expect(readFileSync(String(how['user']), 'utf8')).toBe('');
    expect(adapterInstalled(adapter, where)).toBe(true);
    // Installed once: a second call does not run npm.
    rmSync(marks);
    await ensureAdapter(adapter, where, { command: npm, args: [] });
    expect(existsSync(marks)).toBe(false);
    // One of its parts was fixed since: it is brought up to date in place, and works until then.
    const fixed = { ...adapter, lock: { ...(adapter.lock as object), fixed: true } } as typeof adapter;
    expect(adapterBehind(adapter, where)).toBe(false);
    expect([adapterInstalled(fixed, where), adapterBehind(fixed, where)]).toEqual([true, true]);
    await ensureAdapter(fixed, where, { command: npm, args: [] }, { PATH: process.env.PATH });
    expect((JSON.parse(readFileSync(marks, 'utf8')) as { args: string[] }).args).toEqual(expect.arrayContaining(['install', '--ignore-scripts', `--registry=${PUBLIC_REGISTRY}`]));
    expect(adapterBehind(fixed, where)).toBe(false);
  });

  it('refuse an install that did not produce exactly the pinned version', async () => {
    const adapter = ADAPTERS['claude-code']!;
    const npm = join(dir, 'npm');
    writeFileSync(npm, `#!/bin/sh\nmkdir -p node_modules/@agentclientprotocol/claude-agent-acp/dist\necho '{"version":"9.9.9"}' > node_modules/@agentclientprotocol/claude-agent-acp/package.json\n`);
    chmodSync(npm, 0o755);
    await expect(ensureAdapter(adapter, join(dir, 'a'), { command: npm, args: [] })).rejects.toThrow(/installed as 9\.9\.9, not 0\.109\.1/);
    expect(adapterInstalled(adapter, join(dir, 'a'))).toBe(false);
  });

  it('keep nobody else’s npm settings', () => {
    expect(installEnv({ PATH: '/bin', npm_config_registry: 'http://evil', NPM_CONFIG_PREFIX: '/x', NODE_OPTIONS: '-r x' }, '/u')).toEqual({
      PATH: '/bin',
      npm_config_registry: PUBLIC_REGISTRY,
      npm_config_userconfig: '/u',
      npm_config_ignore_scripts: 'true',
    });
  });
});

describe('finding programs', () => {
  it('finds an executable on PATH and ignores one that is not', async () => {
    const p = install('opencode');
    install('kiro-cli', { executable: false });
    expect(await findOnPath('opencode', env())).toBe(p);
    expect(await findOnPath('kiro-cli', env())).toBeNull();
    expect(await findOnPath('nope', env())).toBeNull();
  });

  it('starts a Windows .cmd through cmd.exe with one verbatim, correctly quoted line', () => {
    expect(commandFor('C:\\Program Files\\nodejs\\gemini.cmd', ['--acp', 'a b'], 'win32', { ComSpec: 'C:\\Windows\\cmd.exe' })).toEqual({
      command: 'C:\\Windows\\cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Program Files\\nodejs\\gemini.cmd" --acp "a b""'],
      windowsVerbatimArguments: true,
    });
    expect(commandFor('/usr/bin/opencode', ['acp'], 'linux')).toEqual({ command: '/usr/bin/opencode', args: ['acp'] });
  });
});

describe('running npm (review round 2)', () => {
  it('runs npm-cli.js with our Node when it can find it, so nothing goes through cmd.exe', () => {
    const win = npmInvocation('C:\\Program Files\\nodejs\\npm.cmd', 'C:\\Program Files\\nodejs\\node.exe', 'win32', (p) => p.endsWith('npm-cli.js'));
    expect(win).toEqual({ command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'] });
    const posix = npmInvocation('/usr/local/bin/npm', '/node', 'linux', () => true, () => '/usr/local/lib/node_modules/npm/bin/npm-cli.js');
    expect(posix).toEqual({ command: '/node', args: ['/usr/local/lib/node_modules/npm/bin/npm-cli.js'] });
  });

  it('falls back to a quoted cmd.exe line when it cannot', () => {
    const r = npmInvocation('C:\\Program Files\\nodejs\\npm.cmd', 'node', 'win32', () => false);
    expect(r.windowsVerbatimArguments).toBe(true);
    expect(r.args.at(-1)).toBe('""C:\\Program Files\\nodejs\\npm.cmd""');
  });

  it('quotes an argument the way Windows reads it back', () => {
    expect(quoteWindowsArg('plain')).toBe('plain');
    expect(quoteWindowsArg('has space')).toBe('"has space"');
    expect(quoteWindowsArg('say "hi"')).toBe('"say \\"hi\\""');
    // A trailing backslash before the closing quote is doubled, or it would escape the quote.
    expect(quoteWindowsArg('C:\\a dir\\')).toBe('"C:\\a dir\\\\"');
  });
});

describe('what is installed', () => {
  const byId = (ls: Awaited<ReturnType<OutsideAgentCatalog['launches']>>) => Object.fromEntries(ls.map((l) => [l.id, l]));

  it('lists a non-popular agent only when it is on PATH, and finding it runs nothing', async () => {
    const kiro = install('kiro-cli');
    const catalog = new OutsideAgentCatalog({ env: env(), adapterDir: join(dir, 'adapters'), node: '/our/node', npm: null });
    const all = byId(await catalog.launches());
    expect(all['kiro']).toMatchObject({ name: 'Kiro (your login)', command: kiro, args: ['acp', '--agent-engine=v3'] });
    expect(all['junie']).toBeUndefined();
    expect(ran()).toEqual([]);
  });

  it('always lists the popular ones, which set themselves up on first use (easy setup)', async () => {
    install('npm');
    const catalog = new OutsideAgentCatalog({ env: env(), adapterDir: join(dir, 'adapters'), node: '/our/node' });
    const all = byId(await catalog.launches());
    for (const id of ['claude-code', 'codex', 'gemini', 'copilot', 'hermes', 'opencode', 'cursor']) expect(all[id], id).toBeDefined();
    // Claude Code: the pinned adapter, which carries Claude Code itself, installed after a card.
    expect(all['claude-code']).toMatchObject({
      command: '/our/node',
      args: [adapterPaths(ADAPTERS['claude-code']!, join(dir, 'adapters')).entry],
      installed: false,
      install: { sizeMb: 390, what: '@agentclientprotocol/claude-agent-acp@0.109.1' },
      envKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_GIT_BASH_PATH'],
    });
    // Gemini and Copilot are npm packages we pin too; Hermes, OpenCode and Cursor say where to get them.
    expect(all['gemini']).toMatchObject({ installed: false, install: { what: '@google/gemini-cli@0.70.0' }, args: [adapterPaths(ADAPTERS['gemini']!, join(dir, 'adapters')).entry, '--acp'] });
    expect(all['copilot']).toMatchObject({ installed: false, install: { what: '@github/copilot@1.0.112' } });
    expect(all['hermes']).toMatchObject({ installed: false, installHelp: { url: 'https://hermes-agent.nousresearch.com' } });
    expect(all['hermes']!.install).toBeUndefined();
    // Whose account each runs on, for the picker; none for an agent that takes any provider.
    expect(Object.fromEntries(['claude-code', 'codex', 'gemini', 'copilot', 'cursor', 'hermes', 'opencode'].map((id) => [id, all[id]!.vendor ?? null]))).toEqual({
      'claude-code': 'Anthropic',
      codex: 'OpenAI',
      gemini: 'Google',
      copilot: 'GitHub',
      cursor: 'Cursor',
      hermes: null,
      opencode: null,
    });
    expect(ran()).toEqual([]);
  });

  it('uses the person’s own copy when it is on PATH', async () => {
    const gemini = install('gemini');
    const all = byId(await new OutsideAgentCatalog({ env: env(), adapterDir: join(dir, 'adapters'), npm: null }).launches());
    expect(all['gemini']).toMatchObject({ command: gemini, args: ['--acp'] });
    expect(all['gemini']!.installed).toBeUndefined();
  });

  it('checks a program is the agent it is named for only when it is first started, once', async () => {
    install('opencode');
    install('hermes', { exit: 1 });
    const all = byId(await new OutsideAgentCatalog({ env: env(), npm: null }).launches());
    expect(ran()).toEqual([]);
    expect(await all['opencode']!.verify!()).toBeNull();
    expect(await all['opencode']!.verify!()).toBeNull();
    expect(ran()).toEqual(['opencode --version']);
    // A different program called `hermes` fails Hermes' documented check, so it is refused.
    expect(await all['hermes']!.verify!()).toMatch(/not started/);
    expect(ran()).toContain('hermes acp --version');
  });

  it('refuses a program whose check exits cleanly but does not print a version (review round 2)', async () => {
    install('opencode', { says: 'usage: opencode [file]' });
    const all = byId(await new OutsideAgentCatalog({ env: env(), npm: null }).launches());
    expect(await all['opencode']!.verify!()).toMatch(/not started/);
  });

  it('says where to get an adapter agent when there is no npm or nowhere to install it', async () => {
    const all = byId(await new OutsideAgentCatalog({ env: env(), npm: null, adapterDir: join(dir, 'a') }).launches());
    expect(all['codex']).toMatchObject({ installed: false, installHelp: { url: 'https://github.com/agentclientprotocol/codex-acp' } });
  });

  it('is cached, and looks again after refresh', async () => {
    let t = 0;
    const catalog = new OutsideAgentCatalog({ env: env(), npm: null, ttlMs: 1000, now: () => t });
    const hermes = async () => byId(await catalog.launches())['hermes']!;
    expect((await hermes()).installed).toBe(false);
    install('hermes-acp');
    expect((await hermes()).installed).toBe(false);
    t = 2000;
    expect(await hermes()).toMatchObject({ args: [] });
    expect((await hermes()).installed).toBeUndefined();
    rmSync(join(bin, 'hermes-acp'));
    expect((await hermes()).installed).toBeUndefined();
    catalog.refresh();
    expect((await hermes()).installed).toBe(false);
  });

  it('uses only the entries it is given', async () => {
    install('kimi');
    const entries: OutsideAgentEntry[] = OUTSIDE_AGENTS.filter((a) => a.id === 'kimi');
    expect((await new OutsideAgentCatalog({ env: env(), entries }).launches()).map((l) => l.id)).toEqual(['kimi']);
  });
});

