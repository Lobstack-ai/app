import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RuntimeEvent, RuntimeEventHandler, StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';

import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { memoryVault } from './vault.js';

/*
 * Media capture end to end through the orchestrator: a connector result that
 * points at a picture and a video on a (local) CDN becomes two files under the
 * bot's reply -- the chips the thread shows and the canvas opens -- and the
 * model is handed their names.
 *
 * The engine is the mock with one connector call spliced in front of its turn,
 * made the way every engine makes it: `tool_start`, then the spec's
 * `onConnectorResult` with the raw result, then `tool_end`.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 9)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(900, 4)]);

let cdn: Server;
let base: string;
const dirs: string[] = [];

beforeAll(async () => {
  cdn = createServer((req, res) => {
    /* A CDN path with no extension, typed only by its header -- the shape Higgsfield's `raw.url` has. */
    if (req.url === '/user/hf_abc') {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(PNG.length) });
      res.end(PNG);
    } else if (req.url === '/out/clip.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(MP4.length) });
      res.end(MP4);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => cdn.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(cdn.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => cdn.close(() => resolve()));
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});

interface Call {
  server: string;
  tool: string;
  args: unknown;
  result: unknown;
  /** What an outside agent's program made with a tool of its own (runtime acpMade.ts). */
  made?: Buffer;
}

async function runWith(calls: Call[]) {
  const dir = mkdtempSync(join(tmpdir(), 'media-capture-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Studio' });
  const bus = new EventBus();
  const created: string[] = [];
  bus.onAny((event, data) => {
    if (event === 'artifact.created') created.push((data as { artifact: { name: string } }).artifact.name);
  });
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const notes: (string | null)[] = [];
  const toolEnds: RuntimeEvent[] = [];

  const start = runtime.startSession.bind(runtime);
  runtime.startSession = async (spec: StartSessionSpec) => {
    const s = await start(spec);
    const handlers: RuntimeEventHandler[] = [];
    const on = s.on.bind(s);
    s.on = (h) => {
      handlers.push(h);
      return on(h);
    };
    const send = s.send.bind(s);
    s.send = async (prompt, images, opts) => {
      const emit = (e: RuntimeEvent): void => handlers.forEach((h) => h(e));
      let n = 0;
      for (const c of calls) {
        const toolCallId = `call_${(n += 1)}`;
        emit({ type: 'tool_start', toolCallId, server: c.server, tool: c.tool, args: c.args });
        if (c.made) emit({ type: 'tool_image', toolCallId, server: c.server, tool: c.tool, mediaType: 'image/png', data: c.made, made: { prompt: 'A cat at dusk. Soft light.' } });
        const note = (await spec.onConnectorResult?.({ toolCallId, server: c.server, tool: c.tool, args: c.args, ok: true, result: c.result })) ?? null;
        notes.push(note);
        const end: RuntimeEvent = { type: 'tool_end', toolCallId, ok: true, result: note ?? 'ok' };
        toolEnds.push(end);
        emit(end);
      }
      return send(prompt, images, opts);
    };
    return s;
  };

  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
    workDir: dir,
    attachmentDir: dir,
    mediaDownload: { allowPrivate: true, timeoutMs: 5000 },
  });
  const bot = store.bots.create({ name: 'Hailey', role: 'Creative director', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: '' });
  const { runId, messageId } = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Make me a unicorn coloring page' });
  await orchestrator.waitFor(runId);
  const artifacts = store.artifacts.listByMessage(messageId);
  await orchestrator.shutdown();
  await runtime.stop();
  return { artifacts, notes, created, dir };
}

describe('media a connector returns', () => {
  it('becomes files under the reply, named after the prompt, and the model is told their names', async () => {
    const { artifacts, notes, created } = await runWith([
      { server: 'higgsfield', tool: 'generate_image', args: { prompt: 'A unicorn coloring page, thick outlines' }, result: { content: [{ type: 'text', text: '{"job_id":"j1","status":"queued"}' }] } },
      {
        server: 'higgsfield',
        tool: 'show_generation_by_ids',
        args: { ids: ['j1', 'j2'] },
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                generations: [
                  { id: 'j1', status: 'completed', results: { raw: { url: `${base}/user/hf_abc` } }, thumbnail_url: `${base}/user/hf_abc_thumb.webp` },
                  { id: 'j2', status: 'completed', video_url: `${base}/out/clip.mp4` },
                ],
              }),
            },
          ],
        },
      },
    ]);

    expect(artifacts.map((a) => a.mediaType).sort()).toEqual(['image/png', 'video/mp4']);
    const image = artifacts.find((a) => a.mediaType === 'image/png')!;
    expect(image.name).toMatch(/^a-unicorn-coloring-page-thick-outlines-[0-9a-f]{6}\.png$/);
    expect(image.title).toBe('A unicorn coloring page, thick outlines');
    expect(image.author).toBe('bot');
    expect(JSON.parse(image.metaJson)).toMatchObject({ source: 'connector', connector: 'higgsfield', tool: 'show_generation_by_ids', sourceUrl: `${base}/user/hf_abc` });
    /* Posted the way post_file posts: an event per file, which is what the thread's chips and the canvas listen for. */
    expect(created.sort()).toEqual(artifacts.map((a) => a.name).sort());

    expect(notes[0]).toBeNull();
    for (const a of artifacts) expect(notes[1]).toContain(`"${a.name}"`);
    expect(notes[1]).toMatch(/Do not redraw/);
  });

  it('leaves the built-in browser and the bot’s own tools alone', async () => {
    const { artifacts, notes } = await runWith([
      { server: 'browser', tool: 'browser_navigate', args: {}, result: `${base}/out/clip.mp4` },
      { server: 'harness', tool: 'web_fetch', args: {}, result: `${base}/out/clip.mp4` },
    ]);
    expect(artifacts).toEqual([]);
    expect(notes).toEqual([null, null]);
  });
});

describe('a picture an outside agent’s own program made', () => {
  it('is a file under the reply, by what its bytes are; anything else is not', async () => {
    const call = { server: 'acp:codex', tool: 'Image generation', args: {}, result: 'ok' };
    const { artifacts } = await runWith([
      { ...call, made: PNG },
      { ...call, made: MP4 },
      { ...call, made: Buffer.from('{"token":"not a picture, whatever it is called"}') },
    ]);
    expect(artifacts.map((a) => [a.title, a.mediaType])).toEqual([
      ['A cat at dusk.', 'image/png'],
      ['A cat at dusk.', 'video/mp4'],
    ]);
    expect(artifacts[0]!.name).toMatch(/^a-cat-at-dusk-[0-9a-f]{6}\.png$/);
  });
});
