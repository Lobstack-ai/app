import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AgentRuntime,
  Id,
  LocalToolSpec,
  PermissionAsk,
  PermissionDecision,
  RuntimeEvent,
  RuntimeEventHandler,
  RuntimeSession,
  ToolCall,
  Trigger,
} from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { DRY_RUN_NOTE, actsInDryRun, simulateLocalTools, simulatedResult, withDryRunNote } from './dryRun.js';
import { RepoManager, git } from './git.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';
import { handlers, type RpcDeps } from './rpc.js';
import { createTrigger } from './triggers/service.js';
import { makeKit, settle, type Kit } from './__fixtures__/triggerKit.js';

/**
 * Dry runs: reads are real, acting calls are described instead of made.
 *
 * The break-tests here are the ones that matter: a table write in a dry run
 * leaves the table as it was, and a shell command does not create its file.
 * Each sits beside the same call in a real run doing the thing, so a test that
 * passes because the call never happened at all cannot pass for that reason.
 */

/* ------------------------------------------------------------------ */
/* The pieces                                                           */
/* ------------------------------------------------------------------ */

function ask(over: Partial<PermissionAsk>): PermissionAsk {
  return {
    requestId: 'r',
    kind: 'custom_tool',
    intention: 'Do it',
    target: 'thing',
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    args: null,
    ...over,
  };
}

describe('what counts as acting', () => {
  it('writes, commands, connector changes, other bots and the computer act; reads and own-thread files do not', () => {
    expect(actsInDryRun(ask({ kind: 'custom_tool' }))).toBe(true);
    expect(actsInDryRun(ask({ kind: 'shell' }))).toBe(true);
    expect(actsInDryRun(ask({ kind: 'write' }))).toBe(true);
    expect(actsInDryRun(ask({ kind: 'mcp', server: 'gmail', target: 'send_message' }))).toBe(true);
    expect(actsInDryRun(ask({ kind: 'mcp', server: 'gmail', target: 'list_messages', readOnly: true }))).toBe(false);
    expect(actsInDryRun(ask({ kind: 'read', readOnly: true }))).toBe(false);
    expect(actsInDryRun(ask({ kind: 'url', readOnly: false }))).toBe(false);
    expect(actsInDryRun(ask({ kind: 'artifact' }))).toBe(false);
  });

  it('the kinds the policy treats as acting act even when called read-only, and so does a browser click', () => {
    for (const kind of ['trigger', 'setup', 'memory', 'computer'] as const) {
      expect(actsInDryRun(ask({ kind, readOnly: true })), kind).toBe(true);
    }
    expect(actsInDryRun(ask({ kind: 'mcp', server: 'browser', target: 'browser_click', readOnly: true }))).toBe(true);
    expect(actsInDryRun(ask({ kind: 'mcp', server: 'browser', target: 'browser_navigate', readOnly: true }))).toBe(false);
  });
});

describe('the simulated result', () => {
  it('says it was not done, what it would have done, and what the policy would have done', () => {
    const asked = simulatedResult({ intention: 'Add 2 rows to Leads', target: 'add_rows:leads', detail: 'Leads\n\n| Name |\n| Ada |' }, { action: 'ask' });
    expect(asked).toBe(
      'Dry run: not done. Would have: Add 2 rows to Leads.\n\n' +
        'Leads\n\n| Name |\n| Ada |\n\n' +
        'In a real run this would have asked for approval first.\nCarry on as if it had succeeded.',
    );
    const auto = simulatedResult({ intention: 'Run send on mail.', target: 'send', detail: 'Run send on mail.' }, { action: 'auto_approve', reason: 'This agent runs without approvals.' });
    expect(auto).toBe(
      'Dry run: not done. Would have: Run send on mail.\n\n' +
        'In a real run this would have gone ahead without asking (This agent runs without approvals).\nCarry on as if it had succeeded.',
    );
  });

  it('cuts a long body', () => {
    const out = simulatedResult({ intention: 'x', target: 't', detail: 'y'.repeat(5000) }, { action: 'ask' });
    expect(out.length).toBeLessThan(1400);
    expect(out).toContain('…');
  });
});

describe('the note a dry run is sent', () => {
  it('goes before the instruction', () => {
    expect(withDryRunNote('Tidy the Leads table.')).toMatch(/^\*\*This is a dry run\.\*\*[\s\S]*---\n\nTidy the Leads table\.$/);
  });

  /* The mock engine acts on these words in its prompt; the note must not set it off. */
  it('uses none of the words the mock engine acts on', () => {
    expect(DRY_RUN_NOTE).not.toMatch(/\b(fail|error|delete|write|refund|send|approve|both|search|list|read)\b/i);
    expect(DRY_RUN_NOTE).not.toContain('use:');
  });
});

describe('simulateLocalTools, the second line', () => {
  let calls: string[];
  const tool = (over: Partial<LocalToolSpec>): LocalToolSpec => ({
    name: 'add_rows',
    description: '',
    parameters: {},
    readOnly: false,
    intentionFor: () => 'Add 1 row to Leads',
    detailFor: () => 'Leads: Ada',
    handler: async () => {
      calls.push('ran');
      return { ok: true };
    },
    ...over,
  });
  beforeEach(() => {
    calls = [];
  });

  it('calls straight through outside a dry run', async () => {
    const [t] = simulateLocalTools([tool({})], { isDry: () => false, policyFor: () => ({ action: 'ask' }), onSimulated: () => undefined });
    expect(await t!.handler({})).toEqual({ ok: true });
    expect(calls).toEqual(['ran']);
  });

  it('answers an acting call in a dry run without calling it', async () => {
    const seen: string[] = [];
    const [t] = simulateLocalTools([tool({})], { isDry: () => true, policyFor: () => ({ action: 'ask' }), onSimulated: (r) => seen.push(r) });
    const out = await t!.handler({});
    expect(calls).toEqual([]);
    expect(out).toBe('Dry run: not done. Would have: Add 1 row to Leads.\n\nLeads: Ada\n\nIn a real run this would have asked for approval first.\nCarry on as if it had succeeded.');
    expect(seen).toEqual([out]);
  });

  it('still calls a read-only tool, and a file posted into the thread', async () => {
    const [read, post] = simulateLocalTools([tool({ readOnly: true }), tool({ kind: 'artifact' })], {
      isDry: () => true,
      policyFor: () => ({ action: 'ask' }),
      onSimulated: () => undefined,
    });
    await read!.handler({});
    await post!.handler({});
    expect(calls).toEqual(['ran', 'ran']);
  });

  it('refuses what the policy would refuse, and fails what could not be shown', async () => {
    const [t] = simulateLocalTools([tool({})], { isDry: () => true, policyFor: () => ({ action: 'auto_deny', reason: 'Nobody there.' }), onSimulated: () => undefined });
    await expect(t!.handler({})).rejects.toThrow('Nobody there.');
    const [bad] = simulateLocalTools(
      [tool({ detailFor: () => { throw new Error('No table called Leeds.'); } })],
      { isDry: () => true, policyFor: () => ({ action: 'ask' }), onSimulated: () => undefined },
    );
    await expect(bad!.handler({})).rejects.toThrow('No table called Leeds.');
    expect(calls).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Through the orchestrator                                            */
/* ------------------------------------------------------------------ */

interface World {
  dir: string;
  store: Store;
  bus: EventBus;
  orchestrator: Orchestrator;
  close(): Promise<void>;
}

async function world(
  runtime: AgentRuntime = createMockRuntime({ speed: 0 }),
  withRepos?: (store: Store) => RepoManager,
): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), 'dry-run-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const vault = memoryVault();
  const repos = withRepos?.(store);
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), {
    workDir: dir,
    attachmentDir: dir,
    ...(repos ? { repos } : {}),
  });
  seedIfEmpty(store, bus);
  return {
    dir,
    store,
    bus,
    orchestrator,
    async close() {
      await orchestrator.shutdown();
      await runtime.stop();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function threadFor(w: World, botName: string): { botId: Id; threadId: Id } {
  const bot = w.store.bots.findByName(botName)!;
  const thread = w.store.threads.create({ channelId: w.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  return { botId: bot.id, threadId: thread.id };
}

function leads(w: World, botId: Id): Id {
  const t = w.store.tables.create({ name: 'Leads', columns: [{ name: 'Name', type: 'text' }], createdBy: 'person' });
  w.store.tables.setAccess(t.id, botId, 'write');
  return t.id;
}

const call = (w: World, runId: Id, tool: string): ToolCall | undefined =>
  w.store.toolCalls.listByRun(runId).find((c) => c.tool === tool);

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe('a dry run on the mock engine', () => {
  it('BREAK-TEST: a table write leaves the table unchanged, where the same call in a real run adds the row', async () => {
    w = await world();
    const { botId, threadId } = threadFor(w, 'Ops');
    w.store.bots.update(botId, { approvalPolicy: 'auto' });
    const tableId = leads(w, botId);
    const prompt = 'use:add_rows {"table":"Leads","rows":[{"Name":"Ada"}]}';

    const dry = await w.orchestrator.startRun({ threadId, botId, prompt, dryRun: true });
    const finished = await w.orchestrator.waitFor(dry.runId);
    expect(finished.status).toBe('done');
    expect(finished.dryRun).toBe(true);
    expect(w.store.tables.rows(tableId)).toHaveLength(0);
    const simulated = call(w, dry.runId, 'add_rows')!;
    expect(simulated.simulated).toBe(true);
    expect(simulated.ok).toBe(true);
    expect(JSON.parse(simulated.resultJson!)).toBe(
      'Dry run: not done. Would have: Add 1 row to Leads.\n\n' +
        'Leads\n\n1. Name: Ada\n\n' +
        'In a real run this would have gone ahead without asking (This agent runs without approvals).\nCarry on as if it had succeeded.',
    );
    expect(w.store.approvals.listByRun(dry.runId)).toEqual([]);
    expect(w.store.steps.listByRun(dry.runId).some((s) => s.summary === 'harness/add_rows — not done (dry run)')).toBe(true);

    /* The same call, the same session, a real run: the row is added. The
       dry-run flag is read per call, not fixed when the session opened. */
    const real = await w.orchestrator.startRun({ threadId, botId, prompt });
    expect((await w.orchestrator.waitFor(real.runId)).dryRun).toBe(false);
    expect(w.store.tables.rows(tableId)).toHaveLength(1);
    expect(call(w, real.runId, 'add_rows')!.simulated).toBe(false);
  });

  it('a harness tool that asks is simulated at the gate, and nobody is asked', async () => {
    w = await world();
    const { botId, threadId } = threadFor(w, 'Ops');
    const { runId } = await w.orchestrator.startRun({
      threadId,
      botId,
      prompt: 'use:create_table {"name":"Prospects","columns":[{"name":"Name","type":"text"}]}',
      dryRun: true,
    });
    await w.orchestrator.waitFor(runId);
    expect(w.store.tables.find('Prospects')).toBeUndefined();
    expect(w.store.approvals.listByRun(runId)).toEqual([]);
    const made = call(w, runId, 'create_table')!;
    expect(made.simulated).toBe(true);
    const text = JSON.parse(made.resultJson!) as string;
    expect(text).toMatch(/^Dry run: not done\. Would have: Make a table called Prospects\./);
    expect(text).toContain('In a real run this would have asked for approval first.');
  });

  it('a connector call that would send is simulated, with no approval', async () => {
    w = await world();
    const { botId, threadId } = threadFor(w, 'Ops');
    // The mock's "send" is a gated call on a connector, `mock-mail.send_message`.
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'send the weekly numbers', dryRun: true });
    const run = await w.orchestrator.waitFor(runId);
    expect(run.status).toBe('done');
    const sent = call(w, runId, 'send_message')!;
    expect(sent.server).toBe('mock-mail');
    expect(sent.simulated).toBe(true);
    expect(sent.ok).toBe(true);
    expect(JSON.parse(sent.resultJson!)).toMatch(/^Dry run: not done\. Would have: Send a message on your behalf\./);
    expect(w.store.approvals.listByRun(runId)).toEqual([]);
    expect(w.store.approvals.listPending()).toEqual([]);
  });

  it('a read still runs for real, and the turn is told it is a dry run', async () => {
    const runtime = createMockRuntime({ speed: 0 });
    w = await world(runtime);
    const { botId, threadId } = threadFor(w, 'Ops');
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'search the notes', dryRun: true });
    await w.orchestrator.waitFor(runId);
    const grep = call(w, runId, 'grep')!;
    expect(grep.simulated).toBe(false);
    expect(JSON.parse(grep.resultJson!)).toEqual({ matches: ['notes/draft.md', 'README.md'], truncated: false });
    expect(runtime.lastTurn.last?.prompt.startsWith(DRY_RUN_NOTE)).toBe(true);

    // And a real run is told nothing of the sort.
    const real = await w.orchestrator.startRun({ threadId, botId, prompt: 'thanks' });
    await w.orchestrator.waitFor(real.runId);
    expect(runtime.lastTurn.last?.prompt).not.toContain('dry run');
  });

  it('a call a real run would be refused is refused here too, as the policy decides', async () => {
    w = await world();
    const { botId, threadId } = threadFor(w, 'Ops');
    // Nobody watching, on "Ask before changes": a real run is refused the send.
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'send the weekly numbers', dryRun: true, unattended: true });
    await w.orchestrator.waitFor(runId);
    expect(w.store.approvals.listByRun(runId).map((a) => [a.kind, a.state, a.decidedBy])).toEqual([['mcp', 'denied', 'policy']]);
    const sent = call(w, runId, 'send_message')!;
    expect(sent.simulated).toBe(false);
    expect(sent.ok).toBe(false);
  });

  it('asking another bot is simulated: no run of theirs starts', async () => {
    w = await world();
    const { botId, threadId } = threadFor(w, 'Ops');
    w.store.bots.update(botId, { approvalPolicy: 'auto' });
    const { runId } = await w.orchestrator.startRun({
      threadId,
      botId,
      prompt: 'use:handoff_to_bot {"bot":"Research","task":"look into it","context":""}',
      dryRun: true,
    });
    await w.orchestrator.waitFor(runId);
    expect(call(w, runId, 'handoff_to_bot')!.simulated).toBe(true);
    // The only run there has ever been is this one.
    expect(w.store.runs.finishedSince('1970-01-01T00:00:00.000Z', 10).map((r) => r.id)).toEqual([runId]);
    expect(w.store.runs.active()).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* The shell, against a real repository                                 */
/* ------------------------------------------------------------------ */

describe('a dry run with a repository', () => {
  let origin: string;
  let reposDir: string;

  beforeEach(async () => {
    origin = mkdtempSync(join(tmpdir(), 'dry-origin-'));
    reposDir = mkdtempSync(join(tmpdir(), 'dry-repos-'));
    await git(['init', '-q', '-b', 'main', origin], { timeoutMs: 30_000 });
    writeFileSync(join(origin, 'README.md'), '# origin\n');
    const env = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
    await git(['add', '-A'], { cwd: origin, env });
    await git(['commit', '-qm', 'first'], { cwd: origin, env });
  });
  afterEach(() => {
    rmSync(origin, { recursive: true, force: true });
    rmSync(reposDir, { recursive: true, force: true });
  });

  it('BREAK-TEST: a shell command does not create its file, where the same command in a real run does', async () => {
    let manager!: RepoManager;
    w = await world(createMockRuntime({ speed: 0 }), (store) => (manager = new RepoManager(store, reposDir, () => null)));

    const repo = w.store.repos.create({ name: 'app', remoteUrl: origin, defaultBranch: 'main' });
    expect((await manager.clone(repo.id)).state).toBe('ready');
    const { botId, threadId } = threadFor(w, 'Ops');
    w.store.bots.update(botId, { repoId: repo.id });
    const prompt = 'use:shell {"command":"touch made.txt","why":"Make a file"}';

    const dry = await w.orchestrator.startRun({ threadId, botId, prompt, dryRun: true });
    await w.orchestrator.waitFor(dry.runId);
    const wt = await manager.ensureWorktree(repo.id, threadId);
    expect(existsSync(join(wt.path, 'made.txt'))).toBe(false);
    const shell = call(w, dry.runId, 'shell')!;
    expect(shell.simulated).toBe(true);
    expect(JSON.parse(shell.resultJson!)).toBe(
      'Dry run: not done. Would have: Make a file.\n\ntouch made.txt\n\n' +
        'In a real run this would have asked for approval first.\nCarry on as if it had succeeded.',
    );
    expect(w.store.approvals.listByRun(dry.runId)).toEqual([]);

    /* The same command, a real run, approved: the file is made. */
    const real = await w.orchestrator.startRun({ threadId, botId, prompt });
    while (!['done', 'failed', 'cancelled'].includes(w.store.runs.require(real.runId).status)) {
      for (const a of w.store.approvals.listPending()) await w.orchestrator.decideApproval(a.id, 'approve_once');
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(existsSync(join(wt.path, 'made.txt'))).toBe(true);
  }, 40_000);
});

/* ------------------------------------------------------------------ */
/* Every other path: a scripted engine                                  */
/* ------------------------------------------------------------------ */

/**
 * An engine that makes exactly the calls it is given and does what it is
 * told with each: runs it on approval, answers it on `simulate`, refuses on
 * a denial. `ran` is the proof of what actually happened. `refusesOnly` plays
 * an engine that cannot answer for a tool -- Copilot without a call id --
 * which can only refuse, quoting the result as its reason.
 */
interface Scripted {
  server: string;
  tool: string;
  ask: Partial<PermissionAsk>;
}

function scriptedRuntime(script: Scripted[], opts: { refusesOnly?: boolean } = {}) {
  const ran: string[] = [];
  const decisions: PermissionDecision['decision'][] = [];
  const runtime: AgentRuntime = {
    engine: 'mock',
    capabilities: { images: false, imageMediaTypes: [] },
    async start() {},
    async stop() {},
    async auth() {
      return { authenticated: true, method: 'none', detail: '' };
    },
    async models() {
      return [];
    },
    async resumeSession(_id, spec) {
      return this.startSession(spec);
    },
    async startSession() {
      const handlers = new Set<RuntimeEventHandler>();
      const pending = new Map<string, (d: PermissionDecision) => void>();
      const emit = (e: RuntimeEvent) => handlers.forEach((h) => h(e));
      const session: RuntimeSession = {
        sessionId: 'scripted',
        on(h) {
          handlers.add(h);
          return () => handlers.delete(h);
        },
        decide(id, d) {
          pending.get(id)?.(d);
        },
        async interrupt() {},
        async close() {},
        async send() {
          let n = 0;
          for (const s of script) {
            const toolCallId = `tc_${++n}`;
            emit({ type: 'tool_start', toolCallId, server: s.server, tool: s.tool, args: s.ask.args ?? {} });
            const d = await new Promise<PermissionDecision>((resolve) => {
              const requestId = `req_${n}`;
              pending.set(requestId, resolve);
              emit({ type: 'permission', ask: ask({ ...s.ask, requestId }) });
            });
            decisions.push(d.decision);
            if (d.decision === 'approve_once' || d.decision === 'approve_for_session') {
              ran.push(s.tool);
              emit({ type: 'tool_end', toolCallId, ok: true, result: 'it ran' });
            } else if (d.decision === 'simulate') {
              emit(
                opts.refusesOnly
                  ? { type: 'tool_end', toolCallId, ok: false, result: null, error: `The user rejected this tool call. ${d.result}` }
                  : { type: 'tool_end', toolCallId, ok: true, result: d.result, simulated: true },
              );
            } else {
              emit({ type: 'tool_end', toolCallId, ok: false, result: null, error: 'denied' });
            }
          }
          emit({ type: 'message', text: 'Done.' });
          emit({ type: 'idle' });
        },
      };
      return session;
    },
  };
  return { runtime, ran, decisions };
}

describe('every acting path stops at the gate', () => {
  it('a browser click is simulated; navigating and reading a page run for real', async () => {
    const s = scriptedRuntime([
      { server: 'browser', tool: 'browser_navigate', ask: { kind: 'mcp', server: 'browser', target: 'browser_navigate', readOnly: true } },
      { server: 'browser', tool: 'browser_click', ask: { kind: 'mcp', server: 'browser', target: 'browser_click', intention: 'Click "Buy"', readOnly: false } },
      { server: 'browser', tool: 'browser_read', ask: { kind: 'mcp', server: 'browser', target: 'browser_read', readOnly: true } },
    ]);
    w = await world(s.runtime);
    const { botId, threadId } = threadFor(w, 'Ops');
    // Ops ships on "Always ask", where even a read waits for a person -- in a dry run as in a real one.
    w.store.bots.update(botId, { approvalPolicy: 'ask_on_write' });
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'buy it', dryRun: true });
    await w.orchestrator.waitFor(runId);
    expect(s.ran).toEqual(['browser_navigate', 'browser_read']);
    expect(s.decisions).toEqual(['approve_once', 'simulate', 'approve_once']);
    const click = call(w, runId, 'browser_click')!;
    expect(click.simulated).toBe(true);
    expect(JSON.parse(click.resultJson!)).toMatch(/^Dry run: not done\. Would have: Click "Buy"\./);
    // Only the reads left a decision behind; the click asked nobody.
    expect(w.store.approvals.listByRun(runId).map((a) => a.target)).toEqual(['browser_navigate', 'browser_read']);
  });

  it('the computer, an engine shell, a file edit and a connector write are all simulated', async () => {
    const s = scriptedRuntime([
      { server: 'harness', tool: 'computer_click', ask: { kind: 'computer', target: 'computer Notes', intention: 'Click in Notes' } },
      { server: 'builtin', tool: 'bash', ask: { kind: 'shell', target: 'rm -rf build', detail: 'rm -rf build' } },
      { server: 'builtin', tool: 'str_replace_editor', ask: { kind: 'write', target: 'README.md' } },
      { server: 'gmail', tool: 'send_message', ask: { kind: 'mcp', server: 'gmail', target: 'gmail.send_message' } },
    ]);
    w = await world(s.runtime);
    const { botId, threadId } = threadFor(w, 'Ops');
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'go', dryRun: true });
    await w.orchestrator.waitFor(runId);
    expect(s.ran).toEqual([]);
    expect(s.decisions).toEqual(['simulate', 'simulate', 'simulate', 'simulate']);
    expect(w.store.toolCalls.listByRun(runId).map((c) => c.simulated)).toEqual([true, true, true, true]);
    expect(w.store.approvals.listByRun(runId)).toEqual([]);
  });

  it('an engine that can only refuse: the call is still recorded as simulated, with the simulated result', async () => {
    const s = scriptedRuntime(
      [{ server: 'builtin', tool: 'bash', ask: { kind: 'shell', target: 'make deploy', detail: 'make deploy', intention: 'Deploy' } }],
      { refusesOnly: true },
    );
    w = await world(s.runtime);
    const { botId, threadId } = threadFor(w, 'Ops');
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'go', dryRun: true });
    await w.orchestrator.waitFor(runId);
    const bash = call(w, runId, 'bash')!;
    expect(bash.simulated).toBe(true);
    expect(bash.ok).toBe(true);
    expect(JSON.parse(bash.resultJson!)).toMatch(/^Dry run: not done\. Would have: Deploy\.\n\nmake deploy\n\n/);
  });

  it('BREAK-TEST: outside a dry run the same script runs everything it is approved for', async () => {
    const s = scriptedRuntime([
      // Not a send: a send always asks, "Never ask" or not (core hardAsks.ts).
      { server: 'linear', tool: 'create_issue', ask: { kind: 'mcp', server: 'linear', target: 'linear.create_issue' } },
    ]);
    w = await world(s.runtime);
    const { botId, threadId } = threadFor(w, 'Ops');
    w.store.bots.update(botId, { approvalPolicy: 'auto' });
    const { runId } = await w.orchestrator.startRun({ threadId, botId, prompt: 'go' });
    await w.orchestrator.waitFor(runId);
    expect(s.ran).toEqual(['create_issue']);
    expect(call(w, runId, 'create_issue')!.simulated).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Routines                                                            */
/* ------------------------------------------------------------------ */

describe('Scheduler.run with dryRun', () => {
  it('starts a dry run, says so in the thread, and does not count as the last run', async () => {
    w = await world();
    const bot = w.store.bots.findByName('Ops')!;
    const routine = w.store.routines.create({ botId: bot.id, name: 'Tidy', instructionMd: 'Tidy the leads.', toolAllowlist: [], scheduleCron: null });
    const scheduler = new Scheduler(w.store, w.orchestrator, w.bus, { intervalMs: 10_000 });
    try {
      const { runId } = await scheduler.run(routine.id, { dryRun: true });
      const run = await w.orchestrator.waitFor(runId);
      expect(run.dryRun).toBe(true);
      expect(w.store.routines.require(routine.id).lastRunAt).toBeNull();
      const note = w.store.messages.listByThread(run.threadId).find((m) => m.authorKind === 'system')!;
      expect(note.bodyMd).toContain('A dry run');

      const real = await scheduler.run(routine.id);
      expect((await w.orchestrator.waitFor(real.runId)).dryRun).toBe(false);
      expect(w.store.routines.require(routine.id).lastRunAt).not.toBeNull();
    } finally {
      scheduler.stop();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Triggers                                                            */
/* ------------------------------------------------------------------ */

describe('trigger.test with dryRun', () => {
  let kit: Kit;
  afterEach(async () => {
    await kit?.close();
  });

  async function webTrigger(): Promise<Trigger> {
    const botId = kit.store.bots.findByName('Ops')!.id;
    return (
      await createTrigger(
        kit.service,
        { botId, name: 'Pricing page', source: 'web', config: { url: 'https://example.com', everyMinutes: 60 }, enabled: false },
        'person',
      )
    ).trigger;
  }

  it('runs the instruction against a sample event as a dry run, and says so', async () => {
    kit = await makeKit();
    const t = await webTrigger();
    const deps = { store: kit.store, triggers: { engineFor: () => kit.engine } } as unknown as RpcDeps;
    const out = (await handlers['trigger.test']!({ triggerId: t.id, dryRun: true }, deps)) as {
      outcome: string;
      runId: Id;
      threadId: Id;
      message: string;
    };
    expect(out.outcome).toBe('ran');
    expect(out.message).toBe('A dry run started with a sample event. The agent is working in a new conversation; nothing it would change is changed.');
    const run = await kit.orchestrator.waitFor(out.runId);
    expect(run.dryRun).toBe(true);
    // Still an event run: nobody watching, as the real thing would be.
    expect(run.initiator).toBe('event');
    expect(kit.store.threads.require(out.threadId).title).toMatch(/^Dry run: Pricing page — /);
    const notice = kit.store.messages.listByThread(out.threadId).find((m) => m.authorKind === 'system')!;
    expect(notice.bodyMd).toContain('_A dry run, with a sample event');
    const [event] = kit.store.triggers.listEvents(t.id);
    expect(event!.test).toBe(true);
    expect(kit.store.triggers.require(t.id).lastRunAt).toBeNull();
  });

  it('without dryRun, a test is the real thing as before', async () => {
    kit = await makeKit();
    const t = await webTrigger();
    const out = await kit.engine.test(t.id);
    expect(out.outcome).toBe('ran');
    const run = await kit.orchestrator.waitFor((out as { runId: Id }).runId);
    expect(run.dryRun).toBe(false);
    expect(kit.store.threads.require((out as { threadId: Id }).threadId).title).toMatch(/^Test: /);
  });

  it('a dry run that fails does not set off a "run failed" trigger', async () => {
    kit = await makeKit();
    const ops = kit.store.bots.findByName('Ops')!;
    const watcher = (await createTrigger(kit.service, { botId: ops.id, name: 'On failure', source: 'app', config: { event: 'run_failed' } }, 'person')).trigger;
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(ops.id, ops.name).id, botId: ops.id, title: 't' });

    const dry = await kit.orchestrator.startRun({ threadId: thread.id, botId: ops.id, prompt: 'fail please', dryRun: true });
    expect((await kit.orchestrator.waitFor(dry.runId)).status).toBe('failed');
    await settle();
    expect(kit.store.triggers.listEvents(watcher.id)).toEqual([]);

    // The same failure in a real run does.
    const real = await kit.orchestrator.startRun({ threadId: thread.id, botId: ops.id, prompt: 'fail please' });
    expect((await kit.orchestrator.waitFor(real.runId)).status).toBe('failed');
    await settle();
    expect(kit.store.triggers.listEvents(watcher.id).map((e) => e.outcome)).toEqual(['ran']);
  });
});
