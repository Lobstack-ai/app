import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime } from '@harness/core';

import { agentSignInMethod, createAcpRuntime, terminalSignInFor, type AcpAgentLaunch } from './acp.js';

/**
 * Setting an agent program up from Settings › AI & Usage › Runtime (Brandon,
 * 0.11.30: "doesn't actually let me set up any of the other agents"): install,
 * sign in and look again, from the row, without a conversation.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));

let base: string;
let logFile: string;
const runtimes: AgentRuntime[] = [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'acp-setup-')));
  logFile = join(base, 'agent.log');
});
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.stop()));
  rmSync(base, { recursive: true, force: true });
});

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

function launch(over: Partial<AcpAgentLaunch> = {}, env: Record<string, string> = {}): AcpAgentLaunch {
  return { id: 'f', name: 'Fake (your login)', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, ...env }, ...over };
}

function engine(agents: () => AcpAgentLaunch[], refresh?: () => void): AgentRuntime {
  const rt = createAcpRuntime({ agents, workDir: join(base, 'work'), ...(refresh ? { refresh } : {}) });
  runtimes.push(rt);
  return rt;
}

describe('which sign-in to run', () => {
  it('ROOT CAUSE: Codex lists `api-key` first; its ChatGPT login is the one the agent can run itself', () => {
    // codex-acp 2.9.0, CodexAuthMethod: api-key, chat-gpt, chat-gpt-device-code.
    const codex = [
      { id: 'api-key', name: 'API Key', _meta: { 'api-key': { provider: 'openai' } } },
      { id: 'chat-gpt', name: 'ChatGPT' },
      { id: 'chat-gpt-device-code', name: 'ChatGPT (device code)' },
    ];
    expect(agentSignInMethod(codex)?.id).toBe('chat-gpt');
    // Gemini's Google login comes first already; a gateway or a key alone is never ours to pick.
    expect(agentSignInMethod([{ id: 'oauth-personal', name: 'Log in with Google' }, { id: 'gemini-api-key', name: 'Gemini API key' }])?.id).toBe('oauth-personal');
    expect(agentSignInMethod([{ id: 'gateway', name: 'Gateway', _meta: { gateway: { protocol: 'openai' } } }])).toBeNull();
    expect(agentSignInMethod([{ id: 'claude-ai-login', name: 'Claude', type: 'terminal', args: ['--cli'] } as never])).toBeNull();
  });

  it('a terminal sign-in is only one the catalogue knows, with the agent’s own program', () => {
    const l = launch({ programArgs: ['/x/index.js'], terminalSignIn: [['--cli', 'auth', 'login']] });
    const methods = [{ id: 't', name: 'T', type: 'terminal', args: ['--cli', 'auth', 'login'] } as never, { id: 'u', name: 'U', type: 'terminal', args: ['rm', '-rf'] } as never];
    expect(terminalSignInFor(l, methods)).toEqual({ command: process.execPath, args: ['/x/index.js', '--cli', 'auth', 'login'] });
    expect(terminalSignInFor(l, [methods[1]!])).toBeNull();
  });
});

describe('setting up from Settings', () => {
  it('installs one Lobstack can install, then it is ready -- and asks the catalogue to look again', async () => {
    let installed = false;
    let refreshed = 0;
    const rt = engine(
      () => [launch({ installed, install: { sizeMb: 5, what: 'fake@1', run: async () => void (installed = true) } })],
      () => void (refreshed += 1),
    );
    const before = await rt.models();
    expect(before[0]).toMatchObject({ id: 'acp:f', notInstalled: true, installSizeMb: 5 });
    expect(await rt.setupAgent!('acp:f', 'sign_in')).toMatchObject({ ok: false, state: 'not_installed' });
    expect(await rt.setupAgent!('acp:f', 'install')).toMatchObject({ ok: true, state: 'ready' });
    expect(installed).toBe(true);
    expect(refreshed).toBeGreaterThan(0);
    const after = await rt.models();
    expect(after[0]?.notInstalled).toBeUndefined();
  });

  it('a failed install says why in one line and marks the row', async () => {
    const rt = engine(() => [launch({ installed: false, install: { sizeMb: 5, what: 'fake@1', run: async () => Promise.reject(new Error('npm ERR! network ETIMEDOUT')) } })]);
    const r = await rt.setupAgent!('acp:f', 'install');
    expect(r).toMatchObject({ ok: false, state: 'error' });
    expect(r.message).toContain('ETIMEDOUT');
    expect((await rt.models())[0]?.agentProblem).toMatchObject({ kind: 'error' });
  });

  it('one Lobstack can’t install: where to get it, and Check again finds it once it is there', async () => {
    let here = false;
    const rt = engine(() => [here ? launch() : launch({ installed: false, installHelp: { url: 'https://example.test/get' } })]);
    const r = await rt.setupAgent!('acp:f', 'check');
    expect(r).toMatchObject({ ok: false, state: 'not_installed' });
    expect(r.message).toContain('https://example.test/get');
    here = true;
    expect(await rt.setupAgent!('acp:f', 'check')).toMatchObject({ ok: true, state: 'ready' });
  });

  it('signs in with the agent’s own sign-in, in an empty folder of ours, and opens no session', async () => {
    const rt = engine(() => [launch({}, { FAKE_ACP_AUTH: 'agent' })]);
    expect(await rt.setupAgent!('acp:f', 'sign_in')).toEqual({ ok: true, state: 'ready', message: 'Signed in to Fake.' });
    const log = agentLog();
    expect(log).toContain('initialize');
    expect(log).toContain('authenticate browser-login');
    expect(log.some((l) => l.startsWith('session/'))).toBe(false);
    const cwd = log.find((l) => l.startsWith('cwd '))!.slice(4);
    expect(cwd.startsWith(join(base, 'work'))).toBe(true);
    expect(existsSync(cwd)).toBe(false);
  });

  it('a terminal sign-in opens in the terminal panel', async () => {
    const opened: string[][] = [];
    const rt = engine(() => [launch({ programArgs: [FAKE], terminalSignIn: [['login', '--fake']] }, { FAKE_ACP_AUTH: 'terminal' })]);
    const r = await rt.setupAgent!('acp:f', 'sign_in', { openTerminal: async (c, a) => (opened.push([c, ...a]), true) });
    expect(r).toMatchObject({ ok: true, state: 'signing_in' });
    expect(opened).toEqual([[process.execPath, FAKE, 'login', '--fake']]);
  });

  it('a program that is not the agent it is named for is refused, not signed in to', async () => {
    const rt = engine(() => [launch({ verify: async () => 'that is a different program' })]);
    expect(await rt.setupAgent!('acp:f', 'sign_in')).toMatchObject({ ok: false, state: 'error', message: 'that is a different program' });
    expect(agentLog()).toEqual([]);
  });

  it('one that dies as it starts says so', async () => {
    const rt = engine(() => [launch({ command: process.execPath, args: ['-e', 'process.stderr.write("boom\\n"); process.exit(3)'] })]);
    const r = await rt.setupAgent!('acp:f', 'sign_in');
    expect(r).toMatchObject({ ok: false, state: 'error' });
    expect(r.message).toMatch(/couldn’t start/);
  });
});

describe('a press always leaves a trace and says what happened (0.11.32 on Windows)', () => {
  type Line = { level: string; message: string; fields?: Record<string, unknown> };
  function logged(agents: () => AcpAgentLaunch[]): { rt: AgentRuntime; lines: Line[] } {
    const lines: Line[] = [];
    const rt = createAcpRuntime({ agents, workDir: join(base, 'work'), log: (level, message, fields) => lines.push({ level, message, ...(fields ? { fields } : {}) }) });
    runtimes.push(rt);
    return { rt, lines };
  }

  it('ROOT CAUSE (no trace): every step of a sign-in is logged, with the methods offered and the line typed, never a key', async () => {
    const secret = 'sk-ant-api03-not-a-real-key-but-shaped-like-one';
    const { rt, lines } = logged(() => [launch({ programArgs: [FAKE], terminalSignIn: [['login', '--fake']], envKeys: ['ANTHROPIC_API_KEY'] }, { FAKE_ACP_AUTH: 'terminal', ANTHROPIC_API_KEY: secret })]);
    await rt.setupAgent!('acp:f', 'sign_in', { openTerminal: async () => true });
    expect(lines.map((l) => l.message)).toEqual([
      'setup step started',
      'agent program found',
      'starting the agent to ask how it signs in',
      'agent answered initialize',
      'terminal sign-in',
      'setup step ended',
    ]);
    expect(lines.find((l) => l.message === 'agent answered initialize')?.fields?.authMethods).toEqual([{ id: 'term-login', type: 'terminal', args: ['login', '--fake'] }]);
    expect(lines.find((l) => l.message === 'terminal sign-in')?.fields).toMatchObject({ command: process.execPath, args: [FAKE, 'login', '--fake'] });
    expect(lines.at(-1)?.fields).toMatchObject({ model: 'acp:f', action: 'sign_in', state: 'signing_in', ok: true });
    expect(JSON.stringify(lines)).not.toContain(secret);
  });

  it('a terminal sign-in with nowhere to open says so, with the command to run by hand in Copy details', async () => {
    const { rt } = logged(() => [launch({ programArgs: [FAKE], terminalSignIn: [['login', '--fake']] }, { FAKE_ACP_AUTH: 'terminal' })]);
    const r = await rt.setupAgent!('acp:f', 'sign_in', { openTerminal: async () => false });
    expect(r).toMatchObject({ ok: false, state: 'error' });
    expect(r.message).toMatch(/couldn’t open a terminal for Fake’s sign-in/);
    expect(r.detail).toContain('Sign-in methods Fake offered: term-login');
    expect(r.detail).toContain(`Sign in by running: ${process.execPath} ${FAKE} login --fake`);
  });

  it('a terminal that throws as it opens is logged and said, not swallowed', async () => {
    const { rt, lines } = logged(() => [launch({ programArgs: [FAKE], terminalSignIn: [['login', '--fake']] }, { FAKE_ACP_AUTH: 'terminal' })]);
    const r = await rt.setupAgent!('acp:f', 'sign_in', {
      openTerminal: async () => {
        throw new Error('8 terminals are open. Close one to open another.');
      },
    });
    expect(r).toMatchObject({ ok: false, state: 'error' });
    expect(lines.find((l) => l.message === 'terminal did not open')?.fields?.error).toMatch(/8 terminals are open/);
  });

  it('one that dies as it starts gives its last words in Copy details', async () => {
    const { rt, lines } = logged(() => [launch({ command: process.execPath, args: ['-e', 'process.stderr.write("Claude Code on Windows requires git-bash\\n"); process.exit(3)'] })]);
    const r = await rt.setupAgent!('acp:f', 'sign_in');
    expect(r).toMatchObject({ ok: false, state: 'error' });
    expect(r.detail).toContain('requires git-bash');
    expect(lines.find((l) => l.message === 'sign-in failed')?.level).toBe('error');
  });
});
