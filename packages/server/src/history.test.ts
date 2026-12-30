import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CLEARED_BODY, parseHistoryLink, type Message, type Thread } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { buildLocalTools } from './localTools.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup() {
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const events: string[] = [];
  bus.onAny((e) => events.push(e));
  const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
  const dm = store.channels.dmFor(ada.id, ada.name);
  const swept: number[] = [];
  const deps = { store, bus, orchestrator: { sweepPastRuns: () => swept.push(1) } } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;
  return { store, bus, events, ada, dm, call, swept };
}

function say(store: Store, threadId: string, body: string, kind: 'human' | 'bot' = 'human', id = 'user'): Message {
  return store.messages.create({ threadId, authorKind: kind, authorId: id, bodyMd: body });
}

describe('every bot keeps its own session in a conversation', () => {
  it('resumes a channel bot’s session after a restart, not just the thread owner’s', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hist-'));
    dirs.push(dir);
    const store = openStore({ file: ':memory:' });
    const bus = new EventBus();
    const vault = memoryVault();
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const ben = store.bots.create({ name: 'Ben', role: '', systemPrompt: '' });
    const ch = store.channels.create({ kind: 'channel', name: 'eng', memberBotIds: [ada.id, ben.id] });
    const thread = store.threads.create({ channelId: ch.id, botId: ada.id });

    const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
    await runtime.start();
    const first = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir });
    const a = await first.startRun({ threadId: thread.id, botId: ada.id, prompt: 'hello' });
    await first.waitFor(a.runId);
    const b = await first.startRun({ threadId: thread.id, botId: ben.id, prompt: 'and you?' });
    await first.waitFor(b.runId);
    const adaSession = store.history.sessionFor(thread.id, ada.id);
    const benSession = store.history.sessionFor(thread.id, ben.id);
    expect(adaSession).toBeTruthy();
    expect(benSession).toBeTruthy();
    expect(benSession).not.toBe(adaSession);
    await first.shutdown();

    // A new daemon, same database: Ben picks up where he was.
    const resumed: string[] = [];
    const resume = runtime.resumeSession.bind(runtime);
    runtime.resumeSession = async (id, spec) => {
      resumed.push(`${spec.botId}:${id}`);
      return resume(id, spec);
    };
    const second = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir });
    const c = await second.startRun({ threadId: thread.id, botId: ben.id, prompt: 'still there?' });
    await second.waitFor(c.runId);
    expect(resumed).toEqual([`${ben.id}:${benSession}`]);
    await second.shutdown();
    await runtime.stop();
  });
});

describe('history.* protocol', () => {
  it('searches, renames, marks decisions and exports', async () => {
    const { store, ada, dm, call, events } = setup();
    const th = store.threads.create({ channelId: dm.id, botId: ada.id, title: 'Pricing' });
    say(store, th.id, 'What should Pro cost?');
    const decided = say(store, th.id, 'We decided Pro is $49 a month.', 'bot', ada.id);

    const marked = await call<Message>('message.markDecision', { messageId: decided.id, decided: true });
    expect(marked.decidedAt).not.toBeNull();
    expect(events).toContain('message.updated');

    const { hits } = await call<{ hits: Array<{ messageId: string; decided: boolean }> }>('history.search', { query: 'pro cost' });
    expect(hits[0]).toMatchObject({ messageId: decided.id, decided: true });

    const renamed = await call<Thread>('thread.rename', { threadId: th.id, title: '  Pro plan   pricing ' });
    expect(renamed.title).toBe('Pro plan pricing');
    await expect(call('thread.rename', { threadId: th.id, title: ' ' })).rejects.toThrow(/needs a name/);

    const md = await call<{ name: string; content: string }>('thread.export', { threadId: th.id });
    expect(md.name).toBe('Pro-plan-pricing.md');
    expect(md.content).toContain('# Pro plan pricing');
    expect(md.content).toContain('**Ada** ·');
    expect(md.content).toContain('· Decision');

    // One conversation as JSON is the same file as all of them, with one in it.
    const one = await call<{ name: string; mediaType: string; content: string }>('thread.export', { threadId: th.id, format: 'json' });
    expect(one.name).toBe('Pro-plan-pricing.json');
    expect(one.mediaType).toBe('application/json');
    const oneFile = JSON.parse(one.content);
    expect(oneFile).toMatchObject({ format: 'lobstack-conversations', version: 1 });
    expect(oneFile.conversations).toHaveLength(1);
    expect(oneFile.conversations[0].messages.map((m: { role: string }) => m.role)).toEqual(['person', 'bot']);
    expect(oneFile.conversations[0].messages[1]).toMatchObject({ from: 'Ada', decision: true });

    const all = await call<{ name: string; content: string; count: number }>('history.export', {});
    expect(all.count).toBe(1);
    expect(all.name).toMatch(/-conversations\.json$/);
    expect(JSON.parse(all.content).conversations[0].messages).toHaveLength(2);

    const allMd = await call<{ name: string; mediaType: string; content: string; count: number }>('history.export', { format: 'markdown' });
    expect(allMd.name).toMatch(/-conversations\.md$/);
    expect(allMd.mediaType).toBe('text/markdown');
    expect(allMd.content).toMatch(/^# .+: every conversation/);
    expect(allMd.content).toContain('## Pro plan pricing');
    expect(allMd.content).toContain('· Decision');

    const adasMd = await call<{ content: string }>('history.export', { botId: ada.id, format: 'markdown' });
    expect(adasMd.content).toMatch(/^# Conversations with Ada/);
  });

  it('takes how long to keep past runs of Astac agents, and clears at once', async () => {
    const { store, call, swept } = setup();
    await expect(call('workspace.update', { patch: { astacRunsDays: 7 } })).rejects.toThrow(/until you clear them, or not at all/);
    expect(swept).toHaveLength(0);
    for (const days of [0, 90, 365, null]) {
      await call('workspace.update', { patch: { astacRunsDays: days } });
      expect(store.workspace.get().astacRunsDays).toBe(days);
    }
    // Conversations kept for less means runs are too.
    await call('workspace.update', { patch: { historyRetentionDays: 30 } });
    expect(swept).toHaveLength(5);
  });

  it('accepts only the retention choices Settings offers, and clears at once', async () => {
    const { store, ada, dm, call } = setup();
    await expect(call('workspace.update', { patch: { historyRetentionDays: 7 } })).rejects.toThrow(/forever/);
    const th = store.threads.create({ channelId: dm.id, botId: ada.id });
    const m = say(store, th.id, 'old words');
    const ws = await call<{ historyRetentionDays: number | null }>('workspace.update', { patch: { historyRetentionDays: 30 } });
    expect(ws.historyRetentionDays).toBe(30);
    expect(store.messages.get(m.id)!.bodyMd).toBe('old words'); // not old yet
    expect((await call<{ historyRetentionDays: number | null }>('workspace.update', { patch: { historyRetentionDays: null } })).historyRetentionDays).toBeNull();
    expect(CLEARED_BODY).toMatch(/Cleared/);
  });
});

/**
 * The eval the spec asks for: twenty "what did we decide about X" questions,
 * each answered somewhere in a workspace full of other talk about the same
 * topics. The right conversation has to be in the top three results.
 */
describe('search_history finds the decision', () => {
  const TOPICS = [
    ['pricing', 'the Pro plan is $49 a month'],
    ['launch date', 'we launch on November 18'],
    ['logo', 'the ink mark on white, no gradient'],
    ['database', 'Postgres, not Mongo'],
    ['hiring', 'one senior engineer before a designer'],
    ['refund policy', 'full refunds within 30 days'],
    ['office', 'stay remote through next year'],
    ['support hours', 'nine to six Central, weekdays'],
    ['analytics', 'Plausible instead of Google Analytics'],
    ['newsletter', 'monthly, first Tuesday'],
    ['onboarding', 'a three-step checklist with a sample bot'],
    ['trial length', 'fourteen days, no card'],
    ['mobile app', 'phone approvals first, full app later'],
    ['conference', 'skip the spring one and sponsor the fall one'],
    ['pricing page', 'two plans, not three'],
    ['code review', 'every PR needs one approval and green CI'],
    ['release cadence', 'ship every two weeks on Thursday'],
    ['docs site', 'move it under lobstack.ai/docs'],
    ['travel budget', 'two thousand dollars per person per quarter'],
    ['vendor', 'sign with the cheaper of the two quotes'],
  ] as const;

  it('puts the right conversation in the top three for at least 18 of 20 questions', async () => {
    const { store, ada, dm, bus } = setup();
    const ben = store.bots.create({ name: 'Ben', role: '', systemPrompt: '' });
    const benDm = store.channels.dmFor(ben.id, ben.name);
    const answerThread = new Map<string, string>();
    TOPICS.forEach(([topic, decision], i) => {
      // Noise: the same topic argued about elsewhere, without a decision.
      const noise = store.threads.create({ channelId: (i % 2 ? dm : benDm).id, botId: i % 2 ? ada.id : ben.id, title: `Thoughts on ${topic}` });
      say(store, noise.id, `Some ideas about the ${topic}, nothing settled yet.`);
      say(store, noise.id, `We should keep talking about ${topic} next week.`, 'bot', ada.id);
      // The decision, in its own conversation.
      const th = store.threads.create({ channelId: dm.id, botId: ada.id, title: `Meeting ${i + 1}` });
      say(store, th.id, `Can we close out the ${topic} question?`);
      say(store, th.id, `Agreed. We decided ${decision}.`, 'bot', ada.id);
      answerThread.set(topic, th.id);
    });
    const here = store.threads.create({ channelId: dm.id, botId: ada.id });
    const tool = buildLocalTools({
      store,
      bus,
      bot: ada,
      threadId: here.id,
      runId: 'run_1',
      runMessageId: 'msg_1',
      messageDepth: 0,
      startHandoffRun: async () => ({ threadId: 'th', runId: 'run' }),
    } as Parameters<typeof buildLocalTools>[0]).find((t) => t.name === 'search_history')!;

    let right = 0;
    for (const [topic] of TOPICS) {
      const res = (await tool.handler({ query: `what did we decide about the ${topic}?` })) as { found: Array<{ link: string }> };
      const top = res.found.slice(0, 3).map((f) => parseHistoryLink(f.link)?.threadId);
      if (top.includes(answerThread.get(topic))) right += 1;
    }
    expect(right).toBeGreaterThanOrEqual(18);
  });
});
