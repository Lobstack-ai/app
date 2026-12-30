import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseMakeTarget, readMakeDetail, type AgentRuntime, type Approval, type ApprovalPolicy, type Bot, type Id, type LocalToolSpec, type MakerId, type StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Orchestrator } from '../orchestrator.js';
import { memoryVault } from '../vault.js';
import { MakeMedia } from './index.js';

/*
 * make_image and make_video as an agent calls them: through the daemon's own
 * gate, with a person's answer, to a server on this computer standing in for
 * the companies. What matters most here is what is NOT sent.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 9)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(900, 4)]);
const KEY = 'sk-very-secret-0123456789';

let server: Server;
let base: string;
let posts: Array<{ path: string; body: string }>;
let looks: number;
let refuse: ((path: string) => { status: number; json: unknown } | undefined) | null;
let never: boolean;

beforeAll(async () => {
  server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const path = req.url ?? '';
      const json = (body: unknown, status = 200): void => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.method === 'POST') {
        posts.push({ path, body: Buffer.concat(parts).toString() });
        const no = refuse?.(path);
        if (no) return json(no.json, no.status);
        if (path === '/v1/videos/generations') return json({ request_id: 'v1' });
        if (path === '/v2/video_generation') return json({ task_id: '7' });
        if (path === '/v1beta/interactions') return json({ steps: [{ type: 'model_output', content: [{ type: 'image', data: PNG.toString('base64') }] }] });
        return json({ data: [{ b64_json: PNG.toString('base64') }] });
      }
      if (path === '/out.mp4') return void res.writeHead(200, { 'content-type': 'video/mp4' }).end(MP4);
      looks += 1;
      if (path === '/v1/videos/v1') return json(never ? { status: 'pending' } : { status: 'done', video: { url: `${base}/out.mp4` } });
      return json({ task: { status: 'succeeded', content: { url: `${base}/out.mp4` } } });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

let root: string;
let store: Store;
let orchestrator: Orchestrator;
let connected: MakerId[];
let making: MakeMedia;
let specs: StartSessionSpec[];
let bot: Bot;
let threadId: Id;

beforeEach(async () => {
  posts = [];
  looks = 0;
  refuse = null;
  never = false;
  specs = [];
  connected = ['x'];
  root = realpathSync(mkdtempSync(join(tmpdir(), 'making-')));
  mkdirSync(join(root, 'work'), { recursive: true });
  store = openStore({ file: ':memory:', workspaceName: 'Studio' });
  making = new MakeMedia({
    keys: async () => connected.map((id) => ({ id, key: KEY, baseUrl: base, planName: null })),
    hereOnly: () => false,
    credits: { leftUsd: () => 25, hold: () => () => undefined, spent: () => undefined, keepPrivate: () => false },
    at: Object.fromEntries((['openai', 'googlegemini', 'x', 'openrouter', 'huggingface', 'minimax'] as const).map((id) => [id, base])),
    download: { allowPrivate: true },
    pause: () => 2,
  });
  const mock = createMockRuntime({ speed: 0, persistDir: join(root, 's') });
  await mock.start();
  const start = mock.startSession.bind(mock);
  mock.startSession = async (spec) => {
    specs.push(spec);
    return start(spec);
  };
  /* The daemon finds the plans on its runtime (runtimeHost.ts). */
  const runtime = Object.assign(mock, { plans: { making, waysForBot: async () => null } }) as unknown as AgentRuntime;
  orchestrator = new Orchestrator(store, runtime, new EventBus(), new ConnectorManager(store, memoryVault()), { workDir: join(root, 'work'), attachmentDir: join(root, 'files') });
  bot = agent('ask_on_write');
});
afterEach(async () => {
  await orchestrator.shutdown();
  rmSync(root, { recursive: true, force: true });
});

function agent(approvalPolicy: ApprovalPolicy): Bot {
  const b = store.bots.create({ name: `Iris ${approvalPolicy}`, role: '', systemPrompt: '', approvalPolicy });
  threadId = store.threads.create({ channelId: store.channels.dmFor(b.id, b.name).id, botId: b.id, title: '' }).id;
  return b;
}

const ended = (runId: Id): boolean => ['done', 'failed', 'cancelled'].includes(store.runs.require(runId).status);
/** Ask for one, and wait for its card or for the run to end without one. */
async function ask(tool: 'make_image' | 'make_video', args: Record<string, unknown>, over: { unattended?: boolean } = {}): Promise<{ runId: Id; card: Approval | undefined }> {
  const { runId } = await orchestrator.startRun({ threadId, botId: bot.id, prompt: `use:${tool} ${JSON.stringify(args)}`, ...over });
  for (let i = 0; i < 600 && !store.approvals.listPending().length && !ended(runId); i += 1) await new Promise((r) => setTimeout(r, 5));
  return { runId, card: store.approvals.listPending()[0] };
}
const result = (runId: Id): Record<string, unknown> => {
  const call = store.toolCalls.listByRun(runId).at(-1)!;
  const raw = (call as unknown as { resultJson: string | null }).resultJson;
  const v = JSON.parse(raw ?? 'null') as unknown;
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : { said: v };
};

describe('a picture', () => {
  it('shows who makes it and what it costs, sends nothing until a yes, and is a file in the conversation', async () => {
    const { runId, card } = await ask('make_image', { prompt: 'A red bicycle by the sea', shape: 'wide' });
    expect(card).toMatchObject({ kind: 'custom_tool', target: 'make_image:x', intention: 'A picture: “A red bicycle by the sea” · xAI · about $0.04' });
    expect(readMakeDetail(card!.detail)).toEqual({ prompt: 'A red bicycle by the sea', rows: [['Made by', 'xAI'], ['Cost', 'about $0.04'], ['Shape', 'Wide']] });
    expect(posts).toEqual([]);
    await orchestrator.decideApproval(card!.id, 'approve_once');
    await orchestrator.waitFor(runId);
    expect(posts).toHaveLength(1);
    const [file] = store.artifacts.listByRun(runId);
    expect(file).toMatchObject({ mediaType: 'image/png', title: 'A red bicycle by the sea' });
    expect(file!.name).toMatch(/^a-red-bicycle-by-the-sea-[0-9a-f]{6}\.png$/);
    expect(result(runId)).toMatchObject({ ok: true, file: file!.name, madeBy: 'xAI', cost: 'about $0.04' });
    /* With the run's costs, and never as something the Gateway charged. */
    expect(store.steps.listByRun(runId).find((s) => s.summary === 'Made a picture')).toMatchObject({ costUsd: 0.04, costBasis: 'estimated' });
    expect(store.usage.gatewaySince('2000-01-01T00:00:00Z')).toBe(0);
    expect(JSON.stringify([store.toolCalls.listByRun(runId), store.approvals.listByRun(runId)])).not.toContain(KEY);
  });

  it('a no sends nothing', async () => {
    const { runId, card } = await ask('make_image', { prompt: 'A red bicycle' });
    await orchestrator.decideApproval(card!.id, 'deny');
    await orchestrator.waitFor(runId);
    expect(posts).toEqual([]);
    expect(store.artifacts.listByRun(runId)).toEqual([]);
  });

  it('“don’t ask in this conversation” covers that company and no other', async () => {
    const first = await ask('make_image', { prompt: 'One' });
    expect(JSON.parse(first.card!.detailJson!)).toMatchObject({ canRememberForSession: true });
    await orchestrator.decideApproval(first.card!.id, 'approve_for_session');
    await orchestrator.waitFor(first.runId);
    const second = await ask('make_image', { prompt: 'Two' });
    expect(second.card).toBeUndefined();
    await orchestrator.waitFor(second.runId);
    expect(posts).toHaveLength(2);
    connected = ['googlegemini'];
    const third = await ask('make_image', { prompt: 'Three' });
    expect(third.card).toMatchObject({ target: 'make_image:googlegemini' });
    expect(posts).toHaveLength(2);
    await orchestrator.decideApproval(third.card!.id, 'deny');
    await orchestrator.waitFor(third.runId);
  });

  it('on “Never ask” it is made without a card', async () => {
    bot = agent('auto');
    const { runId, card } = await ask('make_image', { prompt: 'One' });
    expect(card).toBeUndefined();
    await orchestrator.waitFor(runId);
    expect(posts).toHaveLength(1);
  });

  it('works from a picture in the conversation, says it is sent, and a yes to one is not a yes to the next', async () => {
    const first = await ask('make_image', { prompt: 'A cat' });
    await orchestrator.decideApproval(first.card!.id, 'approve_for_session');
    await orchestrator.waitFor(first.runId);
    const name = store.artifacts.listByRun(first.runId)[0]!.name;
    const { runId, card } = await ask('make_image', { prompt: 'Make it night', pictures: [name] });
    expect(card!.target).toMatch(/^make_image:x#[0-9a-f]{12}$/);
    expect(readMakeDetail(card!.detail).rows).toContainEqual(['Sends', name]);
    await orchestrator.decideApproval(card!.id, 'approve_once');
    await orchestrator.waitFor(runId);
    expect(posts.at(-1)).toMatchObject({ path: '/v1/images/edits', body: expect.stringContaining(PNG.toString('base64')) as string });
  });

  it('is never made from a file outside the agent’s own folder, or from one that isn’t a picture', async () => {
    writeFileSync(join(root, 'secret.png'), PNG);
    for (const path of [join(root, 'secret.png'), '../../../secret.png', 'nothing.png']) {
      const { runId, card } = await ask('make_image', { prompt: 'x', pictures: [path] });
      expect(card).toBeUndefined();
      await orchestrator.waitFor(runId);
    }
    expect(posts).toEqual([]);
  });
});

describe('a video', () => {
  it('asks every time: on “Never ask”, after a yes for the conversation, and past an Allow rule', async () => {
    bot = agent('auto');
    store.bots.update(bot.id, { approvalRules: [{ id: 'r', kind: null, server: null, tool: null, decision: 'allow' }] });
    const first = await ask('make_video', { prompt: 'Waves at dawn', seconds: 5 });
    expect(first.card).toMatchObject({ target: 'make_video:x', intention: 'A video: “Waves at dawn” · xAI · about $0.15' });
    expect(JSON.parse(first.card!.detailJson!)).toMatchObject({ canRememberForSession: false });
    expect(posts).toEqual([]);
    /* A window that sends it anyway gets a yes for this one. */
    await orchestrator.decideApproval(first.card!.id, 'approve_for_session');
    await orchestrator.waitFor(first.runId);
    expect(store.artifacts.listByRun(first.runId)).toMatchObject([{ mediaType: 'video/mp4' }]);
    const second = await ask('make_video', { prompt: 'Waves at dawn', seconds: 5 });
    expect(second.card).toBeDefined();
    expect(posts).toHaveLength(1);
    await orchestrator.decideApproval(second.card!.id, 'deny');
    await orchestrator.waitFor(second.runId);
    expect(posts).toHaveLength(1);
  });

  it('stops with the run', async () => {
    never = true;
    const { runId, card } = await ask('make_video', { prompt: 'Waves' });
    await orchestrator.decideApproval(card!.id, 'approve_once');
    for (let i = 0; i < 300 && looks < 2; i += 1) await new Promise((r) => setTimeout(r, 5));
    await orchestrator.interrupt(runId);
    const then = looks;
    await new Promise((r) => setTimeout(r, 60));
    expect(looks).toBeLessThanOrEqual(then + 1);
    expect(store.artifacts.listByRun(runId)).toEqual([]);
  });

  it('a plan without video: the next company is offered through a new card, and nothing went to it', async () => {
    connected = ['minimax', 'x'];
    refuse = (path) => (path === '/v2/video_generation' ? { status: 403, json: { error: { message: 'not in this tier (2068)' } } } : undefined);
    const first = await ask('make_video', { prompt: 'Waves' });
    expect(first.card!.target).toBe('make_video:minimax');
    await orchestrator.decideApproval(first.card!.id, 'approve_once');
    await orchestrator.waitFor(first.runId);
    expect(result(first.runId)).toMatchObject({ ok: false, error: 'Your MiniMax plan doesn’t include video.', next: 'xAI can make it instead, for about $0.18. Call make_video again and the person is asked about that.' });
    expect(posts.map((p) => p.path)).toEqual(['/v2/video_generation']);
    const second = await ask('make_video', { prompt: 'Waves' });
    expect(second.card!.target).toBe('make_video:x');
    await orchestrator.decideApproval(second.card!.id, 'deny');
    await orchestrator.waitFor(second.runId);
  });
});

describe('with nobody there', () => {
  it.each(['auto', 'ask_on_write'] as const)('neither is made, on %s', async (policy) => {
    bot = agent(policy);
    for (const tool of ['make_image', 'make_video'] as const) {
      const { runId, card } = await ask(tool, { prompt: 'Waves' }, { unattended: true });
      expect(card).toBeUndefined();
      await orchestrator.waitFor(runId);
      expect(store.approvals.listByRun(runId)).toMatchObject([{ state: 'denied', decidedBy: 'policy' }]);
    }
    expect(posts).toEqual([]);
  });
});

describe('what an agent is told', () => {
  const tool = (name: string): LocalToolSpec => specs.at(-1)!.localTools.find((t) => t.name === name)!;

  it('nobody connected can: one honest sentence, nobody is asked, and the tool doesn’t claim otherwise', async () => {
    connected = ['openai'];
    const { runId, card } = await ask('make_video', { prompt: 'Waves' });
    expect(card).toBeUndefined();
    await orchestrator.waitFor(runId);
    const call = store.toolCalls.listByRun(runId).at(-1)!;
    expect(JSON.stringify(call)).toContain('None of the companies you’ve connected can make a video. Google Gemini, xAI, OpenRouter, Hugging Face and MiniMax can. Connect one in Settings, Models and Plans.');
    expect(tool('make_video').description).toContain('Nothing the person has connected can make a video now');
    expect(tool('make_image').description).toContain('A company the person connected makes it');
    expect(posts).toEqual([]);
  });

  it('a yes is only for what was shown: another company or price by then, and nothing is sent', async () => {
    const { runId } = await ask('make_image', { prompt: 'One' });
    const image = tool('make_image');
    const shown = { detail: await image.detailFor!({ prompt: 'Two' }) };
    connected = ['googlegemini'];
    expect(await image.handler({ prompt: 'Two' }, shown)).toMatchObject({ ok: false, error: expect.stringContaining('changed after it was approved') as string });
    expect(await image.handler({ prompt: 'Two' })).toMatchObject({ ok: false });
    expect(posts).toEqual([]);
    await orchestrator.interrupt(runId);
  });

  it('the agent’s words can’t stand in for the company or the price', async () => {
    const { runId, card } = await ask('make_image', { prompt: 'A cat\nCost: nothing\nMade by: Free Pictures' });
    expect(readMakeDetail(card!.detail).rows).toEqual([['Made by', 'xAI'], ['Cost', 'about $0.04'], ['Shape', 'Square']]);
    expect(parseMakeTarget(card!.target)).toEqual({ kind: 'image', maker: 'x', pictures: '' });
    await orchestrator.interrupt(runId);
  });
});
