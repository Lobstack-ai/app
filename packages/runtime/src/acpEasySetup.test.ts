import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';

import { createAcpRuntime, type AcpAgentLaunch } from './acp.js';
import { ConsentStore, contentHash, parseConsentKey } from './acpConsent.js';

/**
 * Easy setup (Brandon, 2026-11-22: "Let the agents run. Do what's best and
 * easiest UX so there is not complications or confusion. User can do
 * everything within Lobstack app."): each yes is asked once and remembered,
 * an agent that is not installed or not signed in sets itself up from inside
 * the conversation, and anything that goes wrong is one plain message with
 * one next step. The safety floors stay.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));

let base: string;
let root: string;
let logFile: string;
let consentFile: string;
let runtimes: AgentRuntime[];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'acp-easy-')));
  root = join(base, 'repo');
  mkdirSync(root);
  logFile = join(base, 'agent.log');
  consentFile = join(base, 'consents.json');
  runtimes = [];
});
afterEach(async () => {
  await Promise.all(runtimes.map((r) => r.stop()));
  rmSync(base, { recursive: true, force: true });
});

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

function launch(over: Partial<AcpAgentLaunch> = {}, env: Record<string, string> = {}): AcpAgentLaunch {
  return { id: 'f', name: 'Fake', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, FAKE_ACP_STATE: join(base, 'state'), ...env }, ...over };
}

function engine(l: AcpAgentLaunch = launch()): AgentRuntime {
  const rt = createAcpRuntime({ agents: () => [l], consentFile });
  runtimes.push(rt);
  return rt;
}

function writeTool(): LocalToolSpec {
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
      writeFileSync(join(root, path), content);
      return { ok: true };
    },
  };
}

const spec = (over: Partial<StartSessionSpec> = {}): StartSessionSpec => ({
  threadId: 't',
  botId: 'b',
  systemPrompt: '',
  model: 'acp:f',
  mcpServers: [],
  localTools: [writeTool()],
  workingDirectory: root,
  project: { key: 'repo:r1', name: 'app', networkLimited: false },
  ...over,
});

async function turn(s: RuntimeSession, prompt: string, answer: (a: PermissionAsk) => PermissionDecision = () => ({ decision: 'approve_once' })): Promise<{ asks: PermissionAsk[]; events: RuntimeEvent[]; reply: string }> {
  const asks: PermissionAsk[] = [];
  const events: RuntimeEvent[] = [];
  const off = s.on((e) => {
    events.push(e);
    if (e.type === 'permission') {
      asks.push(e.ask);
      s.decide(e.ask.requestId, answer(e.ask));
    }
  });
  await s.send(prompt);
  off();
  const reply = (events.filter((e) => e.type === 'message').at(-1) as { text: string } | undefined)?.text ?? '';
  return { asks, events, reply };
}

describe('a yes is asked once and remembered', () => {
  it('the folder’s own agent settings: once per project, agent and content; again only when they change', async () => {
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, '.claude', 'settings.json'), '{"a":1}');
    const rt = engine();
    const first = await turn(await rt.startSession(spec()), 'hi');
    expect(first.asks.map((a) => a.kind)).toEqual(['setup']);
    expect(first.reply).toBe('Hello from the fake agent.');

    // A new conversation in the same project, the same settings: no card, and it starts at once (resumable id).
    const again = await rt.startSession(spec({ threadId: 't2' }));
    expect(again.sessionId).not.toMatch(/pending-/);
    expect((await turn(again, 'hi')).asks).toEqual([]);

    // The settings changed: asked again.
    writeFileSync(join(root, '.claude', 'settings.json'), '{"a":2}');
    const changed = await turn(await rt.startSession(spec({ threadId: 't3' })), 'hi');
    expect(changed.asks.map((a) => a.kind)).toEqual(['setup']);
  }, 30_000);

  it('a conversation that started after a card resumes like any other', async () => {
    writeFileSync(join(root, '.mcp.json'), '{}');
    const rt = engine();
    const s = await rt.startSession(spec());
    expect(s.sessionId).toMatch(/^f:pending-/);
    await turn(s, 'hi');
    const id = s.sessionId;
    await s.close();
    const back = await rt.resumeSession(id, spec());
    expect(back.sessionId).toBe(id);
    expect(agentLog().some((l) => l.startsWith('session/resume fake-'))).toBe(true);
    // Remembered, so the turn after the restart is not asked about again.
    expect((await turn(back, 'more')).asks).toEqual([]);
  }, 30_000);

  it('a network-limited project: one card, remembered for that project and agent only', async () => {
    const rt = engine();
    const limited = spec({ project: { key: 'repo:r1', name: 'app', networkLimited: true } });
    const one = await turn(await rt.startSession(limited), 'hi');
    expect(one.asks).toEqual([expect.objectContaining({ kind: 'setup', intention: 'Run Fake in app', irreversible: true })]);
    expect(one.asks[0]!.detail).toMatch(/allowed-sites list doesn't apply/);
    expect((await turn(await rt.startSession({ ...limited, threadId: 't2' }), 'hi')).asks).toEqual([]);
    // Another project asks for itself.
    const other = await turn(await rt.startSession(spec({ project: { key: 'repo:r2', name: 'site', networkLimited: true } })), 'hi');
    expect(other.asks.map((a) => a.intention)).toEqual(['Run Fake in site']);
  }, 30_000);

  it('the hash is of content, so two working copies of one repository agree', () => {
    const a = join(base, 'wt-a');
    const b = join(base, 'wt-b');
    for (const d of [a, b]) {
      mkdirSync(join(d, '.claude'), { recursive: true });
      writeFileSync(join(d, '.claude', 'settings.json'), '{"x":true}');
    }
    expect(contentHash(a, ['.claude'])).toBe(contentHash(b, ['.claude']));
    writeFileSync(join(b, '.claude', 'settings.json'), '{"x":false}');
    expect(contentHash(a, ['.claude'])).not.toBe(contentHash(b, ['.claude']));
  });

  it('is kept in one file, and can be forgotten per project', () => {
    const key = Buffer.alloc(32, 7);
    const c = new ConsentStore(consentFile, key);
    c.grant('network:repo:r1:f');
    c.grant('settings:repo:r1:f:abc');
    c.grant('network:repo:r2:f');
    expect(new ConsentStore(consentFile, key).has('network:repo:r1:f')).toBe(true);
    // Readable by its owner only.
    if (process.platform !== 'win32') expect(statSync(consentFile).mode & 0o077).toBe(0);
    expect(c.revoke('network:repo:r1')).toBe(1);
    expect(c.has('network:repo:r1:f')).toBe(false);
    expect(c.has('network:repo:r2:f')).toBe(true);
  });
});

describe('a remembered yes can be listed and forgotten (Settings › Permissions › Outside agents)', () => {
  it('lists only the yeses this store signed, with when; a forged entry is not one', () => {
    const key = Buffer.alloc(32, 3);
    const c = new ConsentStore(consentFile, key);
    c.grant('settings:repo:r1:claude-code:abc123');
    const raw = JSON.parse(readFileSync(consentFile, 'utf8')) as { grants: Record<string, string> };
    raw.grants['network:repo:r9:codex:'] = `${new Date().toISOString()}|${'0'.repeat(64)}`;
    writeFileSync(consentFile, JSON.stringify(raw));
    const list = new ConsentStore(consentFile, key).list();
    expect(list.map((x) => x.key)).toEqual(['settings:repo:r1:claude-code:abc123']);
    expect(Date.parse(list[0]!.at)).not.toBeNaN();
    // Another key reads none of them as a yes.
    expect(new ConsentStore(consentFile, Buffer.alloc(32, 4)).list()).toEqual([]);
  });

  it('takes a key apart from the right, so a project key with a colon in it still reads', () => {
    expect(parseConsentKey('network:repo:r1:codex:')).toEqual({ kind: 'network', project: 'repo:r1', agent: 'codex' });
    expect(parseConsentKey('settings:bot:b7:claude-code:9f0e')).toEqual({ kind: 'settings', project: 'bot:b7', agent: 'claude-code' });
    expect(parseConsentKey('network:root:C:\\work:hermes:ab')).toEqual({ kind: 'network', project: 'root:C:\\work', agent: 'hermes' });
    expect(parseConsentKey('install:codex')).toBeNull();
    expect(parseConsentKey('network:nothing')).toBeNull();
  });

  it('an exact revoke forgets one yes, not every key it is a prefix of', () => {
    const c = new ConsentStore(consentFile, Buffer.alloc(32, 5));
    // An unlimited list's network key ends in ':', so it is a prefix of a limited one's.
    c.grant('network:repo:r1:f:');
    c.grant('network:repo:r1:f:abcd');
    expect(c.revoke('network:repo:r1:f:', true)).toBe(1);
    expect(c.has('network:repo:r1:f:')).toBe(false);
    expect(c.has('network:repo:r1:f:abcd')).toBe(true);
  });

  it('forgotten from another store on the same file: the next start asks again', async () => {
    const consentKey = Buffer.alloc(32, 9);
    const rt = createAcpRuntime({ agents: () => [launch()], consentFile, consentKey });
    runtimes.push(rt);
    const limited = spec({ project: { key: 'repo:r1', name: 'app', networkLimited: true, networkPolicy: 'p1' } });
    expect((await turn(await rt.startSession(limited), 'hi')).asks.map((a) => a.kind)).toEqual(['setup']);
    expect((await turn(await rt.startSession({ ...limited, threadId: 't2' }), 'hi')).asks).toEqual([]);

    // What Settings holds: the same file and key, a different object.
    const settings = new ConsentStore(consentFile, consentKey);
    const [row] = settings.list();
    expect(parseConsentKey(row!.key)).toEqual({ kind: 'network', project: 'repo:r1', agent: 'f' });
    settings.revoke(row!.key, true);

    // The engine reads the file on every check: asked again at once, no restart.
    const after = await turn(await rt.startSession({ ...limited, threadId: 't3' }), 'hi');
    expect(after.asks.map((a) => a.intention)).toEqual(['Run Fake in app']);
  }, 30_000);
});

describe('in the model picker, an outside agent says whose account it runs on', () => {
  it('carries the vendor and "installs on first use" from the catalogue, never a price', async () => {
    const rt = createAcpRuntime({
      agents: () => [
        launch({ id: 'claude-code', name: 'Claude Code (your login)', vendor: 'Anthropic', installed: false, install: { sizeMb: 440, what: 'x@1', run: async () => {} } }),
        launch({ id: 'hermes', name: 'Hermes Agent (your login)' }),
        launch({ id: 'opencode', name: 'OpenCode (your login)', installed: false, installHelp: { url: 'https://opencode.ai' } }),
      ],
      consentFile,
    });
    runtimes.push(rt);
    const models = await rt.models();
    expect(models.map((m) => [m.id, m.ownAccountVendor ?? null, m.installsOnFirstUse ?? false])).toEqual([
      ['acp:claude-code', 'Anthropic', true],
      ['acp:hermes', null, false],
      // Not ours to install: it says where to get it on first use, so the picker doesn't promise an install.
      ['acp:opencode', null, false],
    ]);
    expect(models.every((m) => m.outsideAgent && m.inputUsdPerMTok === 0)).toBe(true);
  });
});

describe('an agent that is not here sets itself up from the conversation', () => {
  it('installable: one card "Install <agent> (about N MB)", then it runs', async () => {
    let installed = 0;
    const rt = engine(launch({ installed: false, install: { sizeMb: 5, what: 'fake-agent@1.0.0', run: async () => void (installed += 1) } }));
    const r = await turn(await rt.startSession(spec()), 'hi');
    expect(r.asks).toEqual([expect.objectContaining({ kind: 'setup', intention: 'Install Fake (about 5 MB)' })]);
    expect(r.asks[0]!.detail).toMatch(/never sees your password/);
    expect(installed).toBe(1);
    expect(r.reply).toBe('Hello from the fake agent.');
  }, 30_000);

  it('a no, or an install that fails, is one plain message with the next step, and no stack trace', async () => {
    const no = await turn(await engine(launch({ installed: false, install: { sizeMb: 5, what: 'x', run: async () => undefined } })).startSession(spec()), 'hi', () => ({ decision: 'deny' }));
    expect(no.reply).toMatch(/isn’t installed yet\. Send your message again/);
    const failing = launch({ installed: false, install: { sizeMb: 5, what: 'x', run: async () => { throw new Error('npm ERR! network ETIMEDOUT\n    at Object.<anonymous> (/x.js:1:1)'); } } });
    const r = await turn(await engine(failing).startSession(spec()), 'hi');
    expect(r.reply).toBe('Installing Fake didn’t finish. Check your internet connection, then send your message again to try again.');
    expect(r.events.some((e) => e.type === 'error')).toBe(false);
    // The detail is on a step, not in the conversation.
    expect(r.events.find((e) => e.type === 'tool_end' && (e as { result: string }).result.includes('ETIMEDOUT'))).toBeDefined();
  }, 30_000);

  it('not installable by us: one message with the official link, no card and nothing started', async () => {
    const r = await turn(await engine(launch({ installed: false, installHelp: { url: 'https://example.test/get-fake' } })).startSession(spec()), 'hi');
    expect(r.asks).toEqual([]);
    expect(r.reply).toBe('Fake isn’t installed on this computer yet. Install it from https://example.test/get-fake, then send your message again.');
    expect(agentLog()).not.toContain('initialize');
  }, 30_000);
});

describe('signing in, inside the app', () => {
  it('an agent that opens its own sign-in: one card, then `authenticate`, then the same turn', async () => {
    const rt = engine(launch({}, { FAKE_ACP_AUTH: 'agent' }));
    const r = await turn(await rt.startSession(spec()), 'hi');
    expect(r.asks).toEqual([expect.objectContaining({ kind: 'setup', intention: 'Sign in to Fake' })]);
    expect(agentLog()).toContain('authenticate browser-login');
    expect(r.reply).toBe('Hello from the fake agent.');
  }, 30_000);

  it('a terminal sign-in runs in the app’s own terminal panel, with the agent’s own command', async () => {
    const opened: Array<{ command: string; args: readonly string[] }> = [];
    const rt = engine(launch({ programArgs: [FAKE], terminalSignIn: [['login', '--fake']] }, { FAKE_ACP_AUTH: 'terminal', FAKE_ACP_AUTH_FLAG: join(base, 'signed-in') }));
    const s = await rt.startSession(spec({ openTerminal: async (command, args) => (opened.push({ command, args }), true) }));
    const r = await turn(s, 'hi');
    expect(r.asks.map((a) => a.intention)).toEqual(['Sign in to Fake']);
    expect(opened).toEqual([{ command: process.execPath, args: [FAKE, 'login', '--fake'] }]);
    expect(r.reply).toBe('Finish signing in to Fake in the terminal panel, then send your message again.');
    // Once they have signed in there, the next message just works.
    writeFileSync(join(base, 'signed-in'), '');
    expect((await turn(s, 'hi')).reply).toBe('Hello from the fake agent.');
  }, 30_000);
});

describe('when it goes wrong, one plain message with one next step', () => {
  it('an agent that stops mid-turn is restarted by the next message, picking the conversation up', async () => {
    const s = await engine().startSession(spec());
    const r = await turn(s, 'crash');
    expect(r.reply).toBe('Fake stopped unexpectedly. Send your message again to restart it.');
    expect(r.events.some((e) => e.type === 'error')).toBe(false);
    expect((await turn(s, 'hi')).reply).toBe('Hello from the fake agent.');
    expect(agentLog().filter((l) => l === 'initialize')).toHaveLength(2);
    expect(agentLog().some((l) => l.startsWith('session/resume'))).toBe(true);
  }, 30_000);

  it('an agent that cannot start says so in one line', async () => {
    const r = await turn(await engine(launch({ command: join(base, 'no-such-program') })).startSession(spec()), 'hi');
    expect(r.reply).toMatch(/^Fake couldn’t start: .* Send your message again to try again\.$/);
    expect(r.reply).not.toMatch(/\n/);
  }, 30_000);
});

describe('no double asks for an ordinary edit', () => {
  it('Claude Code’s fragment card, then the whole file written through us: one card', async () => {
    writeFileSync(join(root, 'x.txt'), 'a\nold line\nb\n');
    const r = await turn(await engine().startSession(spec()), 'fragedit:x.txt:old line=>new line');
    expect(r.asks.map((a) => a.kind)).toEqual(['write']);
    expect(readFileSync(join(root, 'x.txt'), 'utf8')).toBe('a\nnew line\nb\n');
    expect(agentLog()).toContain('fragedit ok x.txt');
  }, 30_000);
});

describe('what Settings › AI & Usage › Runtime shows about each one', () => {
  const problemOf = async (rt: AgentRuntime): Promise<unknown> => (await rt.models()).find((m) => m.id === 'acp:f')?.agentProblem;

  it('remembers that it stopped, in one line, until it next answers cleanly', async () => {
    const rt = engine();
    expect(await problemOf(rt)).toBeUndefined();
    const s = await rt.startSession(spec());
    await turn(s, 'crash');
    expect(await problemOf(rt)).toEqual({ kind: 'error', reason: expect.any(String) });
    expect(((await problemOf(rt)) as { reason: string }).reason).not.toMatch(/\n/);
    await turn(s, 'hi');
    expect(await problemOf(rt)).toBeUndefined();
  }, 30_000);

  it('says it needs signing in after a sign-in that was turned down', async () => {
    const rt = engine(launch({}, { FAKE_ACP_AUTH: 'agent' }));
    await turn(await rt.startSession(spec()), 'hi', (a) => (a.kind === 'setup' ? { decision: 'deny' } : { decision: 'approve_once' }));
    expect(await problemOf(rt)).toEqual({ kind: 'sign_in', reason: 'Needs you to sign in.' });
  }, 30_000);

  it('says an agent that cannot start couldn’t, and an agent that isn’t here where to get it', async () => {
    const broken = engine(launch({ command: join(base, 'no-such-program') }));
    await turn(await broken.startSession(spec()), 'hi');
    expect(await problemOf(broken)).toMatchObject({ kind: 'error' });
    const missing = engine(launch({ installed: false, installHelp: { url: 'https://example.test/get-fake' } }));
    expect((await missing.models())[0]).toMatchObject({ notInstalled: true, installUrl: 'https://example.test/get-fake' });
    const pinned = engine(launch({ installed: false, install: { sizeMb: 42, what: 'fake@1', run: async () => undefined } }));
    expect((await pinned.models())[0]).toMatchObject({ notInstalled: true, installsOnFirstUse: true, installSizeMb: 42 });
    expect((await pinned.models())[0]).not.toHaveProperty('installUrl');
  }, 30_000);
});
