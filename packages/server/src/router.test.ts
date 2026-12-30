import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, Job, MethodResults, RuntimeEvent } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { JobService } from './jobs.js';
import { Orchestrator } from './orchestrator.js';
import { classifyWithModel, routeFor } from './router.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'router-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const jobs = new JobService(store, bus, orchestrator);
  orchestrator.attachJobs(jobs);
  const ada = store.bots.create({ name: 'Ada', role: 'research', systemPrompt: '', approvalPolicy: 'auto' });
  const ben = store.bots.create({ name: 'Ben', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(ada.id, ada.name);
  const thread = store.threads.create({ channelId: dm.id, botId: ada.id, title: 'Talking' });
  const deps = { store, bus, orchestrator, dispatcher, jobs, runtime, workspaceDir: dir } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;
  const send = (body: string) => call<MethodResults['message.send']>('message.send', { threadId: thread.id, body });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 100 && store.runs.active().length > 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  };
  return { store, runtime, jobs, ada, ben, thread, call, send, settle, close: async () => { jobs.stop(); await orchestrator.shutdown(); await runtime.stop(); } };
}

describe('the router, end to end', () => {
  it('answers a question here, with no chip', async () => {
    const t = await setup();
    const out = await t.send('What is the difference between a payout and a transfer?');
    expect(out.message.route ?? null).toBeNull();
    expect(out.botMessage?.threadId).toBe(t.thread.id);
    await t.settle();
    await t.close();
  });

  it('makes a deck when asked for one: the run is told which tool, and the chip says so', async () => {
    const t = await setup();
    const out = await t.send('Make a deck about our Q3 results for the board');
    expect(out.message.route).toMatchObject({ intent: 'create', kind: 'deck', source: 'rule', botId: t.ada.id, runId: out.runId });
    await t.settle();
    expect(t.runtime.lastTurn.last!.prompt).toContain('Make it with post_slides');
    // The person's words are what the conversation shows.
    expect(t.store.messages.get(out.message.id)!.bodyMd).toBe('Make a deck about our Q3 results for the board');
    await t.close();
  });

  it('hands off background work as a job, with its card as the reply', async () => {
    const t = await setup();
    const out = await t.send('Research our three main competitors’ pricing in the background and report back');
    const route = out.message.route!;
    expect(route).toMatchObject({ intent: 'delegate', source: 'rule' });
    const job = t.store.jobs.get(route.jobId!)!;
    expect(job.brief).toContain('three main competitors');
    expect(out.botMessage?.jobId).toBe(job.id);
    expect(job.originThreadId).toBe(t.thread.id);
    await t.settle();
    await t.close();
  });

  it('takes a slash command as the person choosing, and leaves it out of what the bot reads', async () => {
    const t = await setup();
    const out = await t.send('/doc the onboarding checklist for support hires');
    expect(out.message.route).toMatchObject({ intent: 'create', kind: 'document', source: 'person' });
    await t.settle();
    expect(t.runtime.lastTurn.last!.prompt.startsWith('the onboarding checklist')).toBe(true);
    await t.close();
  });

  it('never routes when several bots are addressed, or inside a job’s own thread', async () => {
    const t = await setup();
    const ch = t.store.channels.create({ kind: 'channel', name: 'eng', memberBotIds: [t.ada.id, t.ben.id] });
    const th = t.store.threads.create({ channelId: ch.id, botId: t.ada.id });
    const both = await t.call<MethodResults['message.send']>('message.send', { threadId: th.id, body: '@Ada @Ben make a deck about Q3' });
    expect(both.message.route ?? null).toBeNull();
    await t.settle();
    const job = await t.call<Job>('job.create', { threadId: t.thread.id, botId: t.ada.id, brief: 'Tidy the README' });
    await t.settle();
    const decision = await routeFor({ store: t.store, runtime: t.runtime, canDelegate: true }, { thread: t.store.threads.get(job.threadId)!, botIds: [t.ada.id], text: 'make a deck of this', attachments: 0 });
    expect(decision.intent).toBe('chat');
    await t.close();
  });

  it('the chip changes it: a job is cancelled and the bot answers here instead, and the change is kept', async () => {
    const t = await setup();
    const out = await t.send('Take your time: audit all our connectors for unused scopes and tell me what to remove');
    const jobId = out.message.route!.jobId!;
    await t.settle();
    const back = await t.call<MethodResults['message.reroute']>('message.reroute', { messageId: out.message.id, intent: 'chat' });
    expect(t.store.jobs.get(jobId)!.status).toBe('cancelled');
    expect(back.message.route).toMatchObject({ intent: 'chat', source: 'person', previous: { intent: 'delegate', source: 'rule' } });
    expect(back.botMessage?.threadId).toBe(t.thread.id);
    await t.settle();

    // And chat → create: make it a document after all.
    const again = await t.call<MethodResults['message.reroute']>('message.reroute', { messageId: out.message.id, intent: 'create', kind: 'document' });
    expect(again.message.route).toMatchObject({ intent: 'create', kind: 'document', previous: { intent: 'chat', source: 'person' } });
    await t.settle();
    expect(t.runtime.lastTurn.last!.prompt).toContain('post_document');
    await expect(t.call('message.reroute', { messageId: out.message.id, intent: 'create' })).rejects.toThrow(/Say what to make/);
    await t.close();
  });
});

describe('the light model, when the workspace turns it on', () => {
  /** A runtime whose one session answers with `answer`, after `delayMs`. */
  const fake = (answer: string, delayMs = 0): AgentRuntime =>
    ({
      startSession: async () => {
        const handlers: Array<(e: RuntimeEvent) => void> = [];
        let closed = false;
        return {
          sessionId: 's',
          on: (h: (e: RuntimeEvent) => void) => {
            handlers.push(h);
            return () => undefined;
          },
          send: async () => {
            setTimeout(() => {
              for (const h of handlers) {
                h({ type: 'message', text: answer });
                h({ type: 'idle' });
              }
            }, delayMs);
          },
          close: async () => {
            closed = true;
            void closed;
          },
          decide: () => undefined,
          interrupt: async () => undefined,
        };
      },
    }) as unknown as AgentRuntime;

  it('acts on a sure answer, ignores an unsure one, and gives up in time', async () => {
    const t = await setup();
    const bot = t.ada;
    const input = { thread: t.thread, bot, text: 'the vendor numbers', attachments: 0, recent: [] };
    expect(await classifyWithModel(fake('{"intent":"create","kind":"spreadsheet","confidence":0.86}'), input)).toMatchObject({ intent: 'create', kind: 'spreadsheet', source: 'model' });
    expect(await classifyWithModel(fake('not json'), input)).toBeNull();
    expect(await classifyWithModel(fake('{"intent":"delegate","confidence":0.9}', 200), input, 30)).toBeNull();

    t.store.workspace.update({ routeWithModel: true });
    const sure = await routeFor({ store: t.store, runtime: fake('{"intent":"create","kind":"spreadsheet","confidence":0.86}'), canDelegate: true }, { thread: t.thread, botIds: [bot.id], text: 'the vendor numbers', attachments: 0 });
    expect(sure).toMatchObject({ intent: 'create', kind: 'spreadsheet', source: 'model' });
    const unsure = await routeFor({ store: t.store, runtime: fake('{"intent":"delegate","confidence":0.5}'), canDelegate: true }, { thread: t.thread, botIds: [bot.id], text: 'the vendor numbers', attachments: 0 });
    expect(unsure.intent).toBe('chat');
    // Off (the default): never asked.
    t.store.workspace.update({ routeWithModel: false });
    const off = await routeFor({ store: t.store, runtime: fake('{"intent":"create","kind":"deck","confidence":1}'), canDelegate: true }, { thread: t.thread, botIds: [bot.id], text: 'the vendor numbers', attachments: 0 });
    expect(off.intent).toBe('chat');
    await t.close();
  });
});
