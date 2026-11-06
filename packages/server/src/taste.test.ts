import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Approval, Artifact, Job, MethodResults, StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, openUserMemory } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { JobService } from './jobs.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { TasteService } from './taste.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'taste-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const userMemory = openUserMemory(join(dir, 'me.db'));
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const specs: StartSessionSpec[] = [];
  const start = runtime.startSession.bind(runtime);
  runtime.startSession = async (spec) => {
    specs.push(spec);
    return start(spec);
  };
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir, userMemory });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const jobs = new JobService(store, bus, orchestrator);
  orchestrator.attachJobs(jobs);
  const taste = new TasteService(store, bus, { runtime, userMemory });
  jobs.attachTaste(taste);
  orchestrator.attachFeedback(taste);
  const ada = store.bots.create({ name: 'Ada', role: 'writer', systemPrompt: '', approvalPolicy: 'auto' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(ada.id, ada.name).id, botId: ada.id, title: 'Writing' });
  const deps = { store, bus, orchestrator, dispatcher, jobs, taste, runtime, userMemory, workspaceDir: dir } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 100 && store.runs.active().length > 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  };
  const post = async (prompt: string, th = thread.id, bot = ada.id): Promise<Artifact[]> => {
    const { runId } = await orchestrator.startRun({ threadId: th, botId: bot, prompt });
    await orchestrator.waitFor(runId);
    return store.artifacts.listByRun(runId);
  };
  return { store, userMemory, specs, taste, orchestrator, ada, thread, call, settle, post, close: async () => { jobs.stop(); await orchestrator.shutdown(); await runtime.stop(); } };
}

describe('feedback: every source writes an event', () => {
  it('an edit in the canvas, with its before and after', async () => {
    const t = await setup();
    const [doc] = await t.post('use:post_document {"title":"Note","markdown":"# Note\\n\\nShip it!","formats":["md"]}');
    await t.call('artifact.saveVersion', { artifactId: doc!.id, text: '# Note\n\nShip it.' });
    const [e] = t.store.feedback.list();
    expect(e).toMatchObject({ kind: 'edit', botId: t.ada.id });
    expect(e!.before).toContain('Ship it!');
    expect(e!.after).toBe('# Note\n\nShip it.');
    await t.close();
  });

  it('thumbs on a reply and on a file', async () => {
    const t = await setup();
    const [doc] = await t.post('use:post_document {"title":"Note","markdown":"x","formats":["md"]}');
    const reply = t.store.messages.listByThread(t.thread.id).find((m) => m.authorKind === 'bot')!;
    await t.call('feedback.thumb', { messageId: reply.id, up: true });
    await t.call('feedback.thumb', { artifactId: doc!.id, up: false, note: 'too long' });
    expect(t.store.feedback.list().map((e) => [e.kind, e.botId, e.text])).toEqual([
      ['thumb_up', t.ada.id, ''],
      ['thumb_down', t.ada.id, 'too long'],
    ]);
    await expect(t.call('feedback.thumb', { messageId: 'msg_nope', up: true })).rejects.toThrow(/not there/);
    await t.close();
  });

  it('a correction in a reply, and a reroute with the chip', async () => {
    const t = await setup();
    await t.call<MethodResults['message.send']>('message.send', { threadId: t.thread.id, body: 'What did we ship this week?' });
    await t.settle();
    const fix = await t.call<MethodResults['message.send']>('message.send', { threadId: t.thread.id, body: 'No, I meant last week' });
    await t.settle();
    await t.call('message.reroute', { messageId: fix.message.id, intent: 'create', kind: 'document' });
    await t.settle();
    const kinds = t.store.feedback.list().map((e) => e.kind);
    expect(kinds).toEqual(['correction', 'reroute']);
    /* The correction is about the run it answers: the first one. */
    const [first] = t.store.runs.listByThread(t.thread.id);
    expect(t.store.feedback.list()[0]!.runId).toBe(first!.id);
    expect(t.store.feedback.list()[1]).toMatchObject({ before: 'chat', after: 'create:document' });
    await t.close();
  });

  it('a job accepted, discarded or sent back, and a reason given on a deny', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.thread.id, botId: t.ada.id, brief: 'Tidy the README use:submit_for_review {"summary":"Done."}' });
    await t.settle();
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve' });
    for (let i = 0; i < 100 && t.store.jobs.get(job.id)!.status !== 'in_review'; i += 1) await new Promise((r) => setTimeout(r, 20));
    await t.settle();
    await t.call('job.review', { jobId: job.id, action: 'changes', note: 'Shorter please' });
    await t.settle();
    expect(t.store.feedback.list().map((e) => [e.kind, e.text])).toContainEqual(['correction', 'Shorter please']);

    // A deny with a reason.
    const careful = t.store.bots.create({ name: 'Cal', role: '', systemPrompt: '' });
    const th = t.store.threads.create({ channelId: t.store.channels.dmFor(careful.id, careful.name).id, botId: careful.id });
    await t.call('message.send', { threadId: th.id, body: 'delete the stale records' });
    let approval: Approval | undefined;
    for (let i = 0; i < 100 && !approval; i += 1) {
      // Cal's: Ada's re-plan may be waiting on one of its own (a command after a command's output, core taint.ts).
      approval = t.store.approvals.listPending().find((a) => a.botId === careful.id);
      if (!approval) await new Promise((r) => setTimeout(r, 20));
    }
    await t.call('approval.decide', { approvalId: approval!.id, decision: 'deny', feedback: 'Never delete; archive instead' });
    await t.settle();
    expect(t.store.feedback.list().at(-1)).toMatchObject({ kind: 'deny_reason', botId: careful.id, runId: approval!.runId, text: 'Never delete; archive instead' });
    await t.close();
  });

  it('every answer to an approval: a no without a reason, and a yes sent as drafted -- from the window or a phone', async () => {
    const t = await setup();
    const careful = t.store.bots.create({ name: 'Cal', role: '', systemPrompt: '' });
    const th = t.store.threads.create({ channelId: t.store.channels.dmFor(careful.id, careful.name).id, botId: careful.id });
    const asked = async (): Promise<Approval> => {
      for (let i = 0; i < 100; i += 1) {
        const a = t.store.approvals.listPending()[0];
        if (a) return a;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('no approval was asked for');
    };

    await t.call('message.send', { threadId: th.id, body: 'delete the stale records' });
    const no = await asked();
    await t.call('approval.decide', { approvalId: no.id, decision: 'deny' });
    await t.settle();
    expect(t.store.feedback.list().at(-1)).toMatchObject({ kind: 'deny', botId: careful.id, runId: no.runId, text: '' });

    await t.call('message.send', { threadId: th.id, body: 'write the summary to notes.md' });
    const yes = await asked();
    /* The phone's path: straight to the orchestrator, not through approval.decide. */
    await t.orchestrator.decideApproval(yes.id, 'approve_once', undefined, undefined, { kind: 'phone', label: 'Pixel' });
    await t.settle();
    expect(t.store.feedback.list().at(-1)).toMatchObject({ kind: 'sent_unedited', botId: careful.id, runId: yes.runId });

    /* Neither says anything about style, so neither starts a taste pass or reaches the model. */
    expect(t.store.feedback.list({ kinds: ['deny', 'sent_unedited'] })).toHaveLength(2);
    await t.close();
  });
});

describe('taste: proposed, kept, applied', () => {
  it('proposes from edits, keeps only what the person accepts, and the kept taste is in the next run’s prompt', async () => {
    const t = await setup();
    const [doc] = await t.post('use:post_document {"title":"Note","markdown":"# Note\\n\\nShip it! Today!","formats":["md"]}');
    let base = doc!;
    for (let i = 0; i < 3; i += 1) {
      const loud = await t.call<Artifact>('artifact.saveVersion', { artifactId: base.id, text: `# Note\n\nShip it! Today! v${i}` });
      base = await t.call<Artifact>('artifact.saveVersion', { artifactId: loud.id, text: `# Note\n\nShip it. Today. v${i}` });
    }
    const proposed = await t.call<MethodResults['taste.learn']>('taste.learn', { botId: t.ada.id });
    const excl = proposed.find((p) => p.text === 'No exclamation marks.')!;
    expect(excl).toMatchObject({ scope: 'bot', botId: t.ada.id, status: 'proposed' });
    expect(excl.evidence.length).toBeGreaterThanOrEqual(3);
    // Not kept yet: not in memory.
    expect(t.store.memory.list({ scope: 'bot', scopeId: t.ada.id, kind: 'taste' })).toEqual([]);
    // Asking again proposes nothing new.
    expect(await t.call('taste.learn', { botId: t.ada.id })).toEqual([]);

    const listed = await t.call<MethodResults['taste.list']>('taste.list', { botId: t.ada.id });
    expect(listed.proposals.map((p) => p.id)).toContain(excl.id);
    expect(listed.events.length).toBeGreaterThanOrEqual(3);

    const kept = await t.call<MethodResults['taste.keep']>('taste.keep', { proposalId: excl.id, text: 'No exclamation marks, ever.' });
    expect(kept.item).toMatchObject({ kind: 'taste', pinned: true, scope: 'bot' });
    await expect(t.call('taste.keep', { proposalId: excl.id })).rejects.toThrow(/already decided/);

    // The next create run's system prompt carries it.
    const th = t.store.threads.create({ channelId: t.store.channels.dmFor(t.ada.id, t.ada.name).id, botId: t.ada.id });
    const [poster] = await t.post('use:post_document {"title":"Launch","markdown":"x","formats":["md"]}', th.id);
    expect(t.specs.at(-1)!.systemPrompt).toContain('No exclamation marks, ever.');

    // "Why this style?" names it for a file made after it was kept, not before.
    expect((await t.call<MethodResults['artifact.taste']>('artifact.taste', { artifactId: poster!.id })).map((i) => i.text)).toEqual([expect.stringContaining('No exclamation marks, ever.')]);
    expect(await t.call('artifact.taste', { artifactId: doc!.id })).toEqual([]);

    // Forget it, and it is gone from the panel.
    await t.call('memory.forget', { id: kept.item.id });
    expect((await t.call<MethodResults['taste.list']>('taste.list', { botId: t.ada.id })).kept).toEqual([]);
    await t.close();
  });

  it('a preference across bots is the person’s, kept in their own memory', async () => {
    const t = await setup();
    const ben = t.store.bots.create({ name: 'Ben', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    const benThread = t.store.threads.create({ channelId: t.store.channels.dmFor(ben.id, ben.name).id, botId: ben.id });
    const [a] = await t.post('use:post_document {"title":"A","markdown":"Hi! There!","formats":["md"]}');
    const [b] = await t.post('use:post_document {"title":"B","markdown":"Yes! Now!","formats":["md"]}', benThread.id, ben.id);
    await t.call('artifact.saveVersion', { artifactId: a!.id, text: 'Hi. There.' });
    await t.call('artifact.saveVersion', { artifactId: b!.id, text: 'Yes. Now.' });
    const a2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: a!.id, text: 'Hi! There! Again!' });
    await t.call('artifact.saveVersion', { artifactId: a2.id, text: 'Hi. There. Again.' });
    const [p] = await t.call<MethodResults['taste.learn']>('taste.learn', {});
    expect(p).toMatchObject({ scope: 'user', botId: null });
    const kept = await t.call<MethodResults['taste.keep']>('taste.keep', { proposalId: p!.id });
    expect(kept.item.scope).toBe('user');
    expect(t.userMemory.list({ scope: 'user', scopeId: 'me', kind: 'taste' })).toHaveLength(1);
    const mine = await t.call<MethodResults['taste.list']>('taste.list', {});
    expect(mine.kept).toHaveLength(1);
    await t.call('taste.dismiss', { proposalId: p!.id }).catch(() => undefined);
    await t.close();
  });
});
