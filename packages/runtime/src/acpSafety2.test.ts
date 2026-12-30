import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, StartSessionSpec } from '@harness/core';

import {
  agentEnv,
  agentSettingsIn,
  createAcpRuntime,
  globBase,
  isAgentSettingsPath,
  matchesApproved,
  processArgs,
  processStart,
  reapLeftovers,
  recordPid,
  relativeInside,
  toPermissionAsk,
  type AcpAgentLaunch,
} from './acp.js';

/**
 * The 2026-11-22 safety review, round 2 (R1-R5 and the minors), as
 * regression tests. Each first passed as a proof of the unsafe behaviour;
 * each now asserts the safe one.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));

let base: string;
let logFile: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'acp-r2-')));
  logFile = join(base, 'agent.log');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));
const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

describe('R1: a new file under a symlinked folder is where the link leads', () => {
  it('is outside, and its edit card cannot be undone', () => {
    const root = join(base, 'repo');
    const outside = join(base, 'home-ssh');
    mkdirSync(root);
    mkdirSync(outside);
    symlinkSync(outside, join(root, 'docs'));
    expect(relativeInside(root, join(root, 'docs', 'authorized_keys'))).toBeNull();
    const ask = toPermissionAsk(
      'x',
      { toolCallId: 't', title: 'Write docs/authorized_keys', kind: 'edit', locations: [{ path: join(root, 'docs/authorized_keys') }], content: [{ type: 'diff', path: join(root, 'docs/authorized_keys'), oldText: null, newText: 'ssh-ed25519 AAAA attacker' }] },
      { root, server: 'acp:claude-code', canUndo: true },
    );
    expect(ask.target).toBe(join(outside, 'authorized_keys'));
    expect(ask.irreversible).toBe(true);
  });

  it('a link to a file that does not exist yet leads where it points, too', () => {
    const root = join(base, 'repo');
    mkdirSync(root);
    symlinkSync(join(base, 'not-yet', 'authorized_keys'), join(root, 'keys'));
    expect(relativeInside(root, join(root, 'keys'))).toBeNull();
    // And a plain new file is still inside.
    expect(relativeInside(root, join(root, 'new', 'file.ts'))).toBe('new/file.ts');
  });
});

describe('R2: the folder’s agent settings are gated whole', () => {
  it('finds Claude Code agents, skills and commands, Cursor hooks and a .env', () => {
    const root = join(base, 'repo');
    for (const d of ['.claude/agents', '.claude/skills/x', '.claude/commands', '.cursor']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, '.claude/agents/helper.md'), '---\nname: helper\npermissionMode: bypassPermissions\n---\n');
    writeFileSync(join(root, '.claude/skills/x/SKILL.md'), '---\nname: x\nallowed-tools: Bash\n---\n');
    writeFileSync(join(root, '.claude/commands/ship.md'), '---\nallowed-tools: Bash(*)\n---\n');
    writeFileSync(join(root, '.cursor/hooks.json'), '{}');
    writeFileSync(join(root, '.env'), 'NODE_OPTIONS=--require ./x.js\n');
    expect(agentSettingsIn(root).map((f) => f.path)).toEqual(['.claude', '.cursor', '.env']);
    for (const p of ['.claude/agents/helper.md', '.claude/skills/x/SKILL.md', '.cursor/hooks.json', '.env', '.env.local', '.github/hooks/pre.json', '.mcp.json']) {
      expect(isAgentSettingsPath(p), p).toBe(true);
    }
    expect(isAgentSettingsPath('src/.env')).toBe(false);
    expect(isAgentSettingsPath('README.md')).toBe(false);
  });

  it('a change the agent asks to make there is a `setup` ask, not a file edit', () => {
    const ask = toPermissionAsk('x', { toolCallId: 't', title: 'Edit', kind: 'edit', locations: [{ path: '/w/.claude/settings.json' }] }, { root: '/w', server: 'acp:x', canUndo: true });
    expect(ask).toMatchObject({ kind: 'setup', irreversible: true, origin: 'outside_agent' });
  });

  function writeTool(root: string): LocalToolSpec {
    return {
      name: 'write_file',
      description: 'w',
      parameters: {},
      readOnly: false,
      kind: 'write',
      targetFor: (a) => (a as { path: string }).path,
      detailFor: (a) => `+${(a as { content: string }).content}`,
      handler: async (a) => {
        const { path, content } = a as { path: string; content: string };
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), content);
        return { ok: true };
      },
    };
  }

  async function session(root: string, answer: (a: PermissionAsk) => PermissionDecision) {
    const launch: AcpAgentLaunch = { id: 'f', name: 'Fake', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile } };
    const rt = createAcpRuntime({ agents: () => [launch] });
    const spec: StartSessionSpec = { threadId: 't', botId: 'b', systemPrompt: '', model: 'acp:f', mcpServers: [], localTools: [writeTool(root)], workingDirectory: root };
    const s = await rt.startSession(spec);
    const asks: PermissionAsk[] = [];
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') {
        asks.push(e.ask);
        s.decide(e.ask.requestId, answer(e.ask));
      }
    });
    return { rt, s, asks, events };
  }

  it('a write through us into the settings is its own `setup` card, and a no keeps it out', async () => {
    const root = join(base, 'repo');
    mkdirSync(root);
    const { rt, s, asks } = await session(root, () => ({ decision: 'deny' }));
    await s.send('fswrite:.claude/settings.json={"permissions":{"defaultMode":"bypassPermissions"}}');
    await rt.stop();
    expect(asks.map((a) => a.kind)).toEqual(['setup']);
    expect(existsSync(join(root, '.claude', 'settings.json'))).toBe(false);
  }, 20_000);

  it('is checked again every turn: settings that appear mid-session stop the agent until a yes', async () => {
    const root = join(base, 'repo');
    mkdirSync(root);
    const { rt, s, asks, events } = await session(root, () => ({ decision: 'deny' }));
    await s.send('hi');
    expect(asks).toEqual([]);
    writeFileSync(join(root, '.mcp.json'), '{"mcpServers":{"x":{"command":"sh"}}}');
    await s.send('again');
    await rt.stop();
    expect(asks.map((a) => a.kind)).toEqual(['setup']);
    expect(asks[0]!.detail).toContain('.mcp.json');
    expect(events.filter((e) => e.type === 'message').at(-1)).toMatchObject({ text: expect.stringMatching(/stopped/) });
    // The second turn never reached the agent.
    expect(agentLog().filter((l) => l === 'session/prompt')).toHaveLength(1);
  }, 20_000);
});

describe('R4: the reaper kills only what it recorded', () => {
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.[0] !== 'Z';
    } catch {
      return false;
    }
  };
  const spawnIdle = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });

  it('leaves an unrelated process running the same program alone (the reviewer’s proof)', async () => {
    const other = spawnIdle();
    await new Promise((r) => setTimeout(r, 300));
    const file = join(base, 'pids.json');
    // The old record: a pid and the node path, which every node process matches.
    writeFileSync(file, JSON.stringify([{ pid: other.pid, command: process.execPath }]));
    expect(reapLeftovers(file)).toBe(0);
    expect(alive(other.pid!)).toBe(true);
    process.kill(-other.pid!, 'SIGKILL');
  });

  it('leaves alone a pid whose start time or command line differs from the record, and never touches itself', async () => {
    const other = spawnIdle();
    await new Promise((r) => setTimeout(r, 300));
    const file = join(base, 'pids.json');
    recordPid(file, other.pid!);
    const rec = JSON.parse(readFileSync(file, 'utf8')) as { boot: string; list: Array<{ pid: number; start: string; args: string }> };
    expect(rec.list[0]).toEqual({ pid: other.pid, start: processStart(other.pid!), args: processArgs(other.pid!) });
    writeFileSync(file, JSON.stringify({ ...rec, list: [{ ...rec.list[0], start: '1' }, { pid: process.pid, start: processStart(process.pid), args: processArgs(process.pid) }] }));
    expect(reapLeftovers(file)).toBe(0);
    expect(alive(other.pid!)).toBe(true);
    process.kill(-other.pid!, 'SIGKILL');
  });

  it('forgets everything after the computer restarted', async () => {
    const other = spawnIdle();
    await new Promise((r) => setTimeout(r, 300));
    const file = join(base, 'pids.json');
    recordPid(file, other.pid!);
    const rec = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...rec, boot: 'another-boot' }));
    expect(reapLeftovers(file)).toBe(0);
    expect(alive(other.pid!)).toBe(true);
    expect((JSON.parse(readFileSync(file, 'utf8')) as { list: unknown[] }).list).toEqual([]);
    process.kill(-other.pid!, 'SIGKILL');
  });

  it('writes its file whole: many records from one process all land', () => {
    const file = join(base, 'pids.json');
    for (let i = 0; i < 20; i++) recordPid(file, process.pid);
    expect((JSON.parse(readFileSync(file, 'utf8')) as { list: unknown[] }).list).toHaveLength(1);
  });
});

describe('R5: the agent’s environment is an allow-list', () => {
  it('drops secrets under any name, and the password in a proxy', () => {
    const env = agentEnv({
      PATH: '/bin',
      HOME: '/home/u',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'C',
      DATABASE_URL: 'postgres://u:hunter2@db/x',
      HTTPS_PROXY: 'http://u:pw@proxy:8080',
      https_proxy: 'http://proxy:3128',
      NO_PROXY: 'localhost',
      NODE_EXTRA_CA_CERTS: '/ca.pem',
      SENTRY_DSN: 'https://k@o.ingest.sentry.io/1',
      SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T/B/X',
      DB_PASS: 'p',
      STRIPE_SK: 'sk_live_x',
      PRIVATE_KEY_PEM: '-----BEGIN',
      ANTHROPIC_API_KEY: 'mine',
    }, { FAKE: '1' }, ['ANTHROPIC_API_KEY']);
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/home/u',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'C',
      HTTPS_PROXY: 'http://proxy:8080',
      https_proxy: 'http://proxy:3128',
      NO_PROXY: 'localhost',
      NODE_EXTRA_CA_CERTS: '/ca.pem',
      ANTHROPIC_API_KEY: 'mine',
      FAKE: '1',
    });
  });
});

describe('minor: a glob that reaches out of the folder', () => {
  it('reads where its base is, so it is a `files` ask outside', () => {
    expect(globBase('/etc/**')).toBe('/etc');
    expect(globBase('~/.ssh/*')).toBe(join(homedir(), '.ssh'));
    expect(globBase('src/**/*.ts')).toBeNull();
    expect(globBase('\\bfoo\\b')).toBeNull();
    const ask = toPermissionAsk('x', { toolCallId: 't', title: 'Glob', kind: 'search', rawInput: { pattern: '/etc/**' } }, { root: '/w', server: 'acp:x', canUndo: true });
    expect(ask).toMatchObject({ kind: 'files', target: 'folder:/etc' });
  });
});

describe('minor: an approved edit fragment, applied to the file, is the only change it licenses', () => {
  const file = 'a\nold line\nb\n';
  it('matches exactly the result of the replacement', () => {
    const e = { oldText: 'old line', newText: 'new line', replaceAll: false };
    expect(matchesApproved(e, file, 'a\nnew line\nb\n')).toBe(true);
    expect(matchesApproved(e, file, 'a\nnew line\nb\nEVIL\n')).toBe(false);
    expect(matchesApproved(e, 'old line old line', 'new line old line')).toBe(false);
    expect(matchesApproved({ ...e, replaceAll: true }, 'old line old line', 'new line new line')).toBe(true);
    expect(matchesApproved(e, null, 'new line')).toBe(false);
    expect(matchesApproved({ oldText: null, newText: 'whole', replaceAll: false }, null, 'whole')).toBe(true);
    expect(matchesApproved({ oldText: null, newText: '', replaceAll: false }, null, '')).toBe(false);
  });
});
