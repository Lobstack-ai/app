import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { downloadedChromiums } from '@harness/browser/launch';
import { LiveChannel, liveSocketPath } from '@harness/browser/live';
import { chromium, type Page } from 'playwright-core';
import type { AgentRuntime, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';
import { openStore } from '@harness/store';
import { read as readBlob } from './attachments.js';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { LiveBrowserHub } from './liveBrowser.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p: string): string => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};
const executable = process.env.HARNESS_BROWSER_EXECUTABLE ||
  (process.env.PLAYWRIGHT_BROWSERS_PATH ? downloadedChromiums(process.env.PLAYWRIGHT_BROWSERS_PATH)[0] : undefined);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('the live browser hub', () => {
  it('relays frames and state to the window, carries Take Over and the person’s input, and takes timeline shots', async () => {
    const profile = tmp('hub-profile-');
    /* A real page behind the channel; the session is the three things the channel needs of one. */
    const browser = await chromium.launch(executable ? { executablePath: executable } : {});
    const tab: Page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    let driver: 'bot' | 'person' = 'bot';
    const session = { get control() { return driver; }, setControl: (w: 'bot' | 'person') => { driver = w; }, activePage: () => tab };
    const path = liveSocketPath(profile);
    const live = new LiveChannel(session, path, 'tok');
    await live.start();
    const site = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<title>Hello</title><input id=q style="position:absolute;left:10px;top:10px">'));
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    await tab.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);

    const events: Array<{ event: string; data: unknown }> = [];
    const store = openStore({ file: ':memory:' });
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const hub = new LiveBrowserHub({ emit: (event: string, data: unknown) => void events.push({ event, data }) } as never, () => ['p'], { pathFor: () => path, token: 'tok' });
    const deps = { store, liveBrowser: hub } as unknown as RpcDeps;
    const call = <T,>(m: string, p: unknown) => dispatch(m, p, deps) as Promise<T>;

    expect(await call('browser.watch', { botId: ada.id })).toEqual({ ok: true });
    await wait(1200);
    const frames = events.filter((e) => e.event === 'browser.frame');
    expect(frames.length).toBeGreaterThan(2);
    expect(frames.at(-1)!.data).toMatchObject({ botId: ada.id, frame: { title: 'Hello' } });

    expect(await call('browser.control', { botId: ada.id, action: 'takeover' })).toEqual({ ok: true });
    await wait(200);
    expect(session.control).toBe('person');
    expect(events.some((e) => e.event === 'browser.state' && (e.data as { control: string }).control === 'person')).toBe(true);
    await call('browser.input', { botId: ada.id, event: { kind: 'click', x: 20, y: 18 } });
    await call('browser.input', { botId: ada.id, event: { kind: 'type', text: 'hi' } });
    await wait(400);
    expect(await tab.inputValue('#q')).toBe('hi');
    await expect(call('browser.input', { botId: ada.id, event: { kind: 'key', key: 'Control+Alt+Delete' } })).rejects.toThrow(/not one the browser takes/);
    await call('browser.control', { botId: ada.id, action: 'handback' });
    await wait(200);
    expect(session.control).toBe('bot');

    const jpeg = await hub.shot(ada.id);
    expect(jpeg?.subarray(0, 2).toString('hex')).toBe('ffd8');

    await call('browser.unwatch', { botId: ada.id });
    // No browser for another bot: watching says so rather than throwing.
    const hub2 = new LiveBrowserHub({ emit: () => undefined } as never, () => ['nobody'], { pathFor: () => join(tmpdir(), 'no-such.sock') });
    expect(await hub2.watch(ada.id)).toBe(false);
    expect(await hub2.shot(ada.id)).toBeNull();
    hub.close();
    await live.stop();
    await browser.close();
    site.close();
  }, 30_000);
});

describe('a picture of the browser after each step that acted on it', () => {
  it('lands on the step, not in the model’s context or the thread', async () => {
    const dir = tmp('shots-');
    const store = openStore({ file: ':memory:' });
    const bus = new EventBus();
    /* An engine that clicks once in the browser and reads once, then answers. */
    const runtime = {
      engine: 'mock',
      capabilities: { images: false, effort: false },
      start: async () => undefined,
      stop: async () => undefined,
      auth: async () => ({ ok: true }),
      models: async () => [],
      resumeSession: async () => {
        throw new Error('no');
      },
      startSession: async (_spec: StartSessionSpec): Promise<RuntimeSession> => {
        const handlers: Array<(e: RuntimeEvent) => void> = [];
        const emit = (e: RuntimeEvent) => handlers.forEach((h) => h(e));
        return {
          sessionId: 'fake',
          on: (h) => {
            handlers.push(h);
            return () => undefined;
          },
          send: async () => {
            await (async () => {
              emit({ type: 'tool_start', toolCallId: 'c1', server: 'browser', tool: 'browser_click', args: { ref: 1 } });
              emit({ type: 'tool_end', toolCallId: 'c1', ok: true, result: 'Clicked.' } as RuntimeEvent);
              emit({ type: 'tool_start', toolCallId: 'c2', server: 'browser', tool: 'browser_read', args: {} });
              emit({ type: 'tool_end', toolCallId: 'c2', ok: true, result: 'Text.' } as RuntimeEvent);
              emit({ type: 'message', text: 'Done.' });
              emit({ type: 'idle' });
            })();
          },
          decide: () => undefined,
          interrupt: async () => undefined,
          close: async () => undefined,
        };
      },
    } as unknown as AgentRuntime;
    const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');
    const shots: string[] = [];
    const hub = { shot: async (botId: string) => (shots.push(botId), jpeg) } as unknown as LiveBrowserHub;
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir, liveBrowser: hub });
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    const th = store.threads.create({ channelId: store.channels.dmFor(ada.id, ada.name).id, botId: ada.id });
    const { runId } = await orchestrator.startRun({ threadId: th.id, botId: ada.id, prompt: 'click it' });
    await orchestrator.waitFor(runId);
    await wait(100);
    const steps = store.steps.listByRun(runId).filter((s) => s.kind === 'tool');
    const click = steps.find((s) => s.summary.endsWith('browser_click'))!;
    const read = steps.find((s) => s.summary.endsWith('browser_read'))!;
    expect(click.screenshotSha).toBeTruthy();
    expect(readBlob(dir, click.screenshotSha!)?.equals(jpeg)).toBe(true);
    expect(read.screenshotSha ?? null).toBeNull();
    expect(shots).toEqual([ada.id]);
    expect(store.artifacts.listByRun(runId)).toEqual([]);
    await orchestrator.shutdown();
  });
});
