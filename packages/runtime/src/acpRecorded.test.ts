import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';

import { agentEnv, askTitle, askingModeOf, createAcpRuntime, withoutTrailingSeparators, type AcpAgentLaunch } from './acp.js';
import { OUTSIDE_AGENTS } from './acpAgents.js';

/**
 * Every outside agent the menu offers, through the real engine, with the
 * turn each one's own program really took (recorded/*.json, recorded with
 * scripts/receipt-check.mjs against a stand-in model; Copilot's is written
 * by hand, said in its file). The replay agent asks only in the mode its
 * agent asks in, so these prove the engine puts each agent in that mode,
 * every change is a card, and each call is one step that ends.
 */

const REPLAY = fileURLToPath(new URL('./__fixtures__/replay-acp-agent.mjs', import.meta.url));
const RECORDED = (agent: string): string => fileURLToPath(new URL(`./__fixtures__/recorded/${agent}.json`, import.meta.url));

let dir: string;
let logFile: string;
let runtimes: AgentRuntime[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acp-recorded-'));
  logFile = join(dir, 'agent.log');
  runtimes = [];
});

afterEach(async () => {
  await Promise.all(runtimes.map((r) => r.stop()));
  rmSync(dir, { recursive: true, force: true });
});

/** The agent as the catalogue launches it (its asking modes and working-folder variable), run as the replay. */
function launchFor(agent: string, over: Partial<AcpAgentLaunch> = {}): AcpAgentLaunch {
  const entry = OUTSIDE_AGENTS.find((e) => e.id === agent)!;
  return {
    id: agent,
    name: entry.name,
    command: process.execPath,
    args: [REPLAY],
    env: { REPLAY_ACP_FILE: RECORDED(agent), REPLAY_ACP_LOG: logFile },
    ...(entry.askingModes ? { askingModes: entry.askingModes } : {}),
    ...(entry.workDirEnv ? { workDirEnv: entry.workDirEnv } : {}),
    ...over,
  };
}

function spec(agent: string): StartSessionSpec {
  return { threadId: 't', botId: 'b', systemPrompt: 'You are Builder.', model: `acp:${agent}`, mcpServers: [], localTools: [], workingDirectory: dir };
}

async function turn(session: RuntimeSession, answer: (ask: PermissionAsk) => PermissionDecision = () => ({ decision: 'approve_once' })): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  const off = session.on((e) => {
    events.push(e);
    if (e.type === 'permission') session.decide(e.ask.requestId, answer(e.ask));
  });
  await session.send('Create the file hello.txt containing exactly: hello from the agent');
  off();
  return events;
}

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);
const starts = (events: RuntimeEvent[]) => events.filter((e): e is Extract<RuntimeEvent, { type: 'tool_start' }> => e.type === 'tool_start');
const ends = (events: RuntimeEvent[]) => events.filter((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end');
const asks = (events: RuntimeEvent[]) => events.flatMap((e) => (e.type === 'permission' ? [e.ask] : []));

describe.each(['claude-code', 'codex', 'copilot', 'hermes'])('%s, as it really runs', (agent) => {
  it('is put in its mode that asks, asks before the change, and the call is one step that ends with it done', async () => {
    const r = createAcpRuntime({ agents: () => [launchFor(agent)] });
    runtimes.push(r);
    const s = await r.startSession(spec(agent));
    const events = await turn(s);

    const recording = JSON.parse(readFileSync(RECORDED(agent), 'utf8')) as { modes: { currentModeId: string; availableModes: Array<{ id: string }> } | null };
    const want = askingModeOf(recording.modes, launchFor(agent).askingModes);
    if (recording.modes && recording.modes.currentModeId !== want) expect(agentLog()).toContain(`mode ${want}`);
    else expect(agentLog().some((l) => l.startsWith('mode '))).toBe(false);

    // The change was a card of the write kind, about the file, before it was made.
    const edit = asks(events).find((a) => a.kind === 'write');
    expect(edit).toBeDefined();
    expect(edit!.target).toBe('hello.txt');
    expect(edit!.origin).toBe('outside_agent');
    // The card names the file by its place in the working copy, and has no "Approve" of its own.
    expect(edit!.intention).not.toContain(dir);
    expect(edit!.intention).not.toMatch(/^approve/i);
    if (agent === 'hermes') expect(edit!.intention).toBe('Edit: hello.txt');
    expect(readFileSync(join(dir, 'hello.txt'), 'utf8')).toBe('hello from the agent\n');

    // Each call is one step, under the agent's own name, tied to its card, and it ended well.
    const opened = starts(events);
    expect(opened.every((e) => e.server === `acp:${agent}`)).toBe(true);
    expect(new Set(opened.map((e) => e.toolCallId)).size).toBe(opened.length);
    expect(opened.map((e) => e.toolCallId)).toContain(edit!.toolCallId);
    const closed = ends(events);
    expect(closed.map((e) => e.toolCallId).sort()).toEqual(opened.map((e) => e.toolCallId).sort());
    expect(closed.find((e) => e.toolCallId === edit!.toolCallId)).toMatchObject({ ok: true });
    // Nothing on the record says it ran without asking.
    expect(closed.some((e) => String(e.result).includes('Ran without asking'))).toBe(false);
    // The step opened with something to say about it: the file, not "Preparing file…".
    const editStart = opened.find((e) => e.toolCallId === edit!.toolCallId)!;
    expect(JSON.stringify(editStart.args)).toContain('hello.txt');
  }, 30_000);

  it('a no is a step that did not happen, and nothing is written', async () => {
    const r = createAcpRuntime({ agents: () => [launchFor(agent)] });
    runtimes.push(r);
    const s = await r.startSession(spec(agent));
    const events = await turn(s, () => ({ decision: 'deny' }));
    expect(existsSync(join(dir, 'hello.txt'))).toBe(false);
    const edit = asks(events).find((a) => a.kind === 'write')!;
    expect(ends(events).find((e) => e.toolCallId === edit.toolCallId)).toMatchObject({ ok: false });
    expect(new Set(starts(events).map((e) => e.toolCallId)).size).toBe(starts(events).length);
  }, 30_000);
});

describe('without the mode that asks', () => {
  it('the same Claude Code turn makes the change with no card, and its step says so: what the mode is for', async () => {
    const r = createAcpRuntime({ agents: () => [launchFor('claude-code', { askingModes: ['no-such-mode'] })] });
    runtimes.push(r);
    const s = await r.startSession(spec('claude-code'));
    const events = await turn(s);
    expect(asks(events)).toEqual([]);
    expect(readFileSync(join(dir, 'hello.txt'), 'utf8')).toBe('hello from the agent\n');
    expect(ends(events).some((e) => String(e.result).startsWith('Ran without asking first'))).toBe(true);
  }, 30_000);
});

describe('Hermes works in the working copy, not the folder it was started in', () => {
  it('is started with TERMINAL_CWD set to the session’s folder', async () => {
    expect(OUTSIDE_AGENTS.find((e) => e.id === 'hermes')!.workDirEnv).toBe('TERMINAL_CWD');
  });
});

describe('the mode that asks', () => {
  it('is the first wanted one the agent offers, and none when it offers none of them', () => {
    const modes = { currentModeId: 'auto', availableModes: [{ id: 'auto' }, { id: 'default' }, { id: 'read-only' }] };
    expect(askingModeOf(modes, ['read-only', 'default'])).toBe('read-only');
    expect(askingModeOf(modes)).toBe('default');
    expect(askingModeOf({ availableModes: [{ id: 'yolo' }] })).toBeNull();
    expect(askingModeOf(null)).toBeNull();
  });

  it('is listed for each agent the menu offers that has modes', () => {
    const byId = new Map(OUTSIDE_AGENTS.map((e) => [e.id, e]));
    expect(byId.get('claude-code')!.askingModes).toEqual(['default']);
    expect(byId.get('codex')!.askingModes).toEqual(['read-only']);
    expect(byId.get('hermes')!.askingModes).toEqual(['default']);
  });
});

describe('a card’s title from the agent’s', () => {
  it('names files by their place in the working copy and drops an "Approve" of its own', () => {
    expect(askTitle('Approve edit: /work/app/notes/plan.md', '/work/app/')).toBe('Edit: notes/plan.md');
    expect(askTitle('Write hello.txt', '/work/app')).toBe('Write hello.txt');
  });

  it('trims trailing separators in linear time, whatever the path (CodeQL: no regex that backtracks)', () => {
    expect(withoutTrailingSeparators('/work/app///')).toBe('/work/app');
    expect(withoutTrailingSeparators('C:\\work\\app\\')).toBe('C:\\work\\app');
    const hostile = `/a${'/'.repeat(200_000)}x`;
    const t0 = Date.now();
    expect(withoutTrailingSeparators(hostile)).toBe(hostile);
    expect(withoutTrailingSeparators('/'.repeat(200_000))).toBe('');
    expect(askTitle(`Approve ${'/'.repeat(100_000)}x`, '/'.repeat(100_000))).toBeTypeOf('string');
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('where Codex and Hermes keep their own settings', () => {
  it('reaches them: CODEX_HOME and HERMES_HOME are let in, and secrets still are not', () => {
    const codex = OUTSIDE_AGENTS.find((e) => e.id === 'codex')!;
    const hermes = OUTSIDE_AGENTS.find((e) => e.id === 'hermes')!;
    const base = { PATH: '/bin', CODEX_HOME: 'C:\\me\\.codex', HERMES_HOME: '/me/.hermes', GITHUB_TOKEN: 'secret', AWS_SECRET_ACCESS_KEY: 'secret' };
    // On Windows Codex otherwise finds its home through the profile folder Windows names (the Windows runner showed it).
    expect(agentEnv(base, undefined, codex.envKeys)).toMatchObject({ CODEX_HOME: 'C:\\me\\.codex' });
    expect(agentEnv(base, undefined, hermes.envKeys)).toMatchObject({ HERMES_HOME: '/me/.hermes' });
    for (const keys of [codex.envKeys, hermes.envKeys]) {
      const env = agentEnv(base, undefined, keys);
      expect(env.GITHUB_TOKEN).toBeUndefined();
      expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    }
  });
});

describe('the Windows basics an agent starts with', () => {
  it('keeps what Windows sets for every program (Git Bash reads them), and still no secret', () => {
    const base = { Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', NUMBER_OF_PROCESSORS: '4', PROCESSOR_ARCHITECTURE: 'AMD64', ProgramW6432: 'C:\\Program Files', CommonProgramFiles: 'C:\\Program Files\\Common Files', ALLUSERSPROFILE: 'C:\\ProgramData', OS: 'Windows_NT', GITHUB_TOKEN: 'secret' };
    const env = agentEnv(base);
    expect(env).toMatchObject({ NUMBER_OF_PROCESSORS: '4', PROCESSOR_ARCHITECTURE: 'AMD64', ProgramW6432: 'C:\\Program Files', CommonProgramFiles: 'C:\\Program Files\\Common Files', ALLUSERSPROFILE: 'C:\\ProgramData', OS: 'Windows_NT' });
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });
});
