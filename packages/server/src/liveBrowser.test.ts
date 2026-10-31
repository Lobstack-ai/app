import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { downloadedChromiums } from '@harness/browser/launch';
import { LiveChannel, liveSocketPath, type LiveAction } from '@harness/browser/live';
import { chromium, type Page } from 'playwright-core';
import type { AgentRuntime, BrowserHelpRequest, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';
import { openStore } from '@harness/store';
import { read as readBlob } from './attachments.js';
import { buildRequestHelpTool } from './browserHelp.js';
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

function jpegWidth(base64: string): number {
  const b = Buffer.from(base64, 'base64');
  for (let i = 2; i < b.length; i += 2 + b.readUInt16BE(i + 2)) {
    const marker = b[i + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) return b.readUInt16BE(i + 7);
  }
  return 0;
}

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
    // A still page: its first picture, and the browser's once-a-second re-send of it.
    expect(frames.length).toBeGreaterThanOrEqual(1);
    expect(frames.at(-1)!.data).toMatchObject({ botId: ada.id, frame: { title: 'Hello' } });

    // The window says how big it shows the picture; frames are sized to it, and keep the page's CSS size as w/h.
    expect(await call('browser.view', { botId: ada.id, width: 400, height: 300 })).toEqual({ ok: true });
    await tab.evaluate("document.body.append('changed')");
    await wait(1300);
    const sized = (events.filter((e) => e.event === 'browser.frame').at(-1)!.data as { frame: { data: string; w: number; h: number } }).frame;
    expect({ w: sized.w, h: sized.h }).toEqual({ w: 800, h: 600 });
    // 400 x 300 asks for at least 480 x 320 (castSize); a 4:3 page fits that box at 427 x 320.
    expect(jpegWidth(sized.data)).toBe(427);
    await expect(call('browser.view', { botId: ada.id, width: 'big', height: 300 })).rejects.toThrow(/width and a height/);
    await expect(call('browser.view', { botId: ada.id, width: -1, height: 300 })).rejects.toThrow(/width and a height/);

    expect(await call('browser.control', { botId: ada.id, action: 'takeover' })).toEqual({ ok: true });
    await wait(200);
    expect(session.control).toBe('person');
    expect(events.some((e) => e.event === 'browser.state' && (e.data as { control: string }).control === 'person')).toBe(true);
    await call('browser.input', { botId: ada.id, event: { kind: 'click', x: 20, y: 18 } });
    await call('browser.input', { botId: ada.id, event: { kind: 'type', text: 'hi' } });
    await wait(400);
    expect(await tab.inputValue('#q')).toBe('hi');
    await expect(call('browser.input', { botId: ada.id, event: { kind: 'key', key: 'Control+Alt+Delete' } })).rejects.toThrow(/closes the browser or reaches the computer/);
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

describe('a window, at the person’s word', () => {
  it('relays Open in a window and Keep it in the canvas, and says in the state where the browser is', async () => {
    const profile = tmp('hub-window-');
    let windowed = false;
    const asked: boolean[] = [];
    const session = {
      control: 'bot' as const,
      setControl: () => undefined,
      activePage: () => null,
      get windowed() {
        return windowed;
      },
      canOpenWindow: () => !windowed,
      moveBrowser: async (on: boolean) => {
        asked.push(on);
        windowed = on;
        return { text: on ? 'It is open in a window on this computer too.' : 'It is back in the canvas.' };
      },
    };
    const path = liveSocketPath(profile);
    const live = new LiveChannel(session, path, 'tok');
    await live.start();
    const events: Array<{ event: string; data: unknown }> = [];
    const store = openStore({ file: ':memory:' });
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const hub = new LiveBrowserHub({ emit: (event: string, data: unknown) => void events.push({ event, data }) } as never, () => ['p'], { pathFor: () => path, token: 'tok' });
    const deps = { store, liveBrowser: hub } as unknown as RpcDeps;
    const call = <T,>(m: string, p: unknown) => dispatch(m, p, deps) as Promise<T>;
    try {
      expect(await call('browser.watch', { botId: ada.id })).toEqual({ ok: true });
      await wait(200);
      expect(events.find((e) => e.event === 'browser.state')?.data).toMatchObject({ window: false, canWindow: true });

      expect(await call('browser.window', { botId: ada.id, on: true })).toEqual({ ok: true, text: 'It is open in a window on this computer too.' });
      await wait(200);
      expect(events.filter((e) => e.event === 'browser.state').at(-1)?.data).toMatchObject({ window: true, canWindow: false });
      expect(await call('browser.window', { botId: ada.id, on: false })).toMatchObject({ ok: true });
      expect(asked).toEqual([true, false]);
      await expect(call('browser.window', { botId: ada.id, on: 'yes' })).rejects.toThrow(/keep it in the canvas/);

      const nobody = new LiveBrowserHub({ emit: () => undefined } as never, () => ['n'], { pathFor: () => join(tmpdir(), 'no-such-window.sock') });
      expect(await nobody.window(ada.id, true)).toEqual({ ok: false, text: 'The agent’s browser is not open right now.' });
    } finally {
      hub.close();
      await live.stop();
    }
  }, 20_000);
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

describe('what the bot did, and asking the person to drive (canvas update)', () => {
  it('relays the bot’s actions, and a request for help ends when the person hands back or says no', async () => {
    const profile = tmp('hub-help-');
    const browser = await chromium.launch(executable ? { executablePath: executable } : {});
    const tab: Page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    let driver: 'bot' | 'person' = 'bot';
    let listener: ((a: LiveAction) => void) | null = null;
    const session = {
      get control() {
        return driver;
      },
      setControl: (w: 'bot' | 'person') => {
        driver = w;
      },
      activePage: () => tab,
      setActionListener: (l: ((a: LiveAction) => void) | null) => {
        listener = l;
      },
    };
    const path = liveSocketPath(profile);
    const live = new LiveChannel(session, path, 'tok');
    await live.start();
    const site = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<title>Signed in</title><p>Welcome back</p>'));
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    await tab.goto(url);

    const events: Array<{ event: string; data: unknown }> = [];
    const store = openStore({ file: ':memory:' });
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const hub = new LiveBrowserHub({ emit: (event: string, data: unknown) => void events.push({ event, data }) } as never, () => ['p'], { pathFor: () => path, token: 'tok' });
    const deps = { store, liveBrowser: hub } as unknown as RpcDeps;
    const call = <T,>(m: string, p: unknown) => dispatch(m, p, deps) as Promise<T>;
    const named = (n: string) => events.filter((e) => e.event === n).map((e) => e.data);

    // Nobody watching: the session has no listener, so it measures and sends nothing.
    expect(listener).toBeNull();
    expect(await call('browser.watch', { botId: ada.id })).toEqual({ ok: true });
    await wait(300);
    expect(listener).not.toBeNull();
    const action: LiveAction = { tool: 'browser_click', label: 'Clicked "Sign in"', box: { x: 1, y: 2, w: 3, h: 4 }, url, at: new Date().toISOString() };
    listener!(action);
    await wait(200);
    expect(named('browser.action')).toEqual([{ botId: ada.id, action }]);

    // A request for help: listed for a late window, ended by take over then hand back.
    const runBus = new EventBus();
    const tool = buildRequestHelpTool(hub.help, { bus: runBus, botId: ada.id, threadId: 'th_1', runId: () => 'run_1', isUnattended: () => false });
    const answer = tool.handler({ reason: 'Sign in to the test site.' }) as Promise<{ outcome: string; result: string }>;
    await wait(50);
    expect(await call<BrowserHelpRequest[]>('browser.helpRequests', {})).toMatchObject([{ botId: ada.id, runId: 'run_1', reason: 'Sign in to the test site.' }]);
    await call('browser.control', { botId: ada.id, action: 'takeover' });
    await wait(300);
    expect((await Promise.race([answer, wait(100).then(() => 'still waiting')]))).toBe('still waiting');
    await call('browser.control', { botId: ada.id, action: 'handback' });
    const handed = await answer;
    expect(handed.outcome).toBe('handed_back');
    expect(handed.result).toContain(`The person handed the browser back. The page is now Signed in at ${url}.`);
    expect(named('browser.helpEnded')).toEqual([{ botId: ada.id, runId: 'run_1', outcome: 'handed_back' }]);
    expect(await call('browser.helpRequests', {})).toEqual([]);

    // And the person can say no.
    const second = tool.handler({ reason: 'Pay the invoice.' }) as Promise<{ outcome: string }>;
    await wait(20);
    expect(await call('browser.declineHelp', { botId: ada.id })).toEqual({ ok: true });
    expect((await second).outcome).toBe('declined');
    expect(await call('browser.declineHelp', { botId: ada.id })).toEqual({ ok: false });

    // The address bar: http(s) through, anything else refused in words.
    await call('browser.control', { botId: ada.id, action: 'takeover' });
    await expect(call('browser.input', { botId: ada.id, event: { kind: 'navigate', url: 'file:///etc/passwd' } })).rejects.toThrow(/Only http and https/);
    await expect(call('browser.input', { botId: ada.id, event: { kind: 'key', key: 'Meta+Q' } })).rejects.toThrow(/closes the browser/);

    await call('browser.unwatch', { botId: ada.id });
    await wait(200);
    expect(listener).toBeNull();
    hub.close();
    await live.stop();
    await browser.close();
    site.close();
  }, 30_000);

  it('offers request_help to a bot’s session and tells it when; a stopped run ends its request; an unattended one is refused at once', async () => {
    const dir = tmp('help-run-');
    const store = openStore({ file: ':memory:' });
    const bus = new EventBus();
    const events: string[] = [];
    bus.onAny((event, data) => {
      if (event === 'browser.help' || event === 'browser.helpEnded') events.push(`${event}:${(data as { outcome?: string }).outcome ?? ''}`);
    });
    const specs: StartSessionSpec[] = [];
    const answers: unknown[] = [];
    /* An engine that calls request_help and reports what it got back. */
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
      startSession: async (spec: StartSessionSpec): Promise<RuntimeSession> => {
        specs.push(spec);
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
              emit({ type: 'tool_start', toolCallId: 'h1', server: 'harness', tool: 'request_help', args: { reason: 'Solve the CAPTCHA.' } });
              const tool = spec.localTools.find((t) => t.name === 'request_help')!;
              const result = await tool.handler({ reason: 'Solve the CAPTCHA.' });
              answers.push(result);
              emit({ type: 'tool_end', toolCallId: 'h1', ok: true, result: JSON.stringify(result) } as RuntimeEvent);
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
    const hub = new LiveBrowserHub(bus, () => [], { pathFor: () => join(tmpdir(), 'no-such.sock') });
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir, liveBrowser: hub });
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    const th = store.threads.create({ channelId: store.channels.dmFor(ada.id, ada.name).id, botId: ada.id });

    // Attended: it waits, and stopping the run ends the request.
    const { runId } = await orchestrator.startRun({ threadId: th.id, botId: ada.id, prompt: 'get past the check' });
    for (let i = 0; i < 50 && hub.help.list().length === 0; i += 1) await wait(20);
    expect(specs[0]!.localTools.map((t) => t.name)).toContain('request_help');
    expect(specs[0]!.systemPrompt).toContain('## When your browser needs a person');
    expect(specs[0]!.systemPrompt).toMatch(/Never try to solve, bypass or click through a CAPTCHA/);
    expect(hub.help.list()).toMatchObject([{ botId: ada.id, runId, threadId: th.id, reason: 'Solve the CAPTCHA.' }]);
    await orchestrator.interrupt(runId);
    for (let i = 0; i < 50 && answers.length === 0; i += 1) await wait(20);
    expect(answers[0]).toMatchObject({ outcome: 'cancelled' });
    expect(events).toEqual(['browser.help:', 'browser.helpEnded:cancelled']);
    expect(hub.help.list()).toEqual([]);

    // Unattended (a schedule): refused at once, nobody asked.
    const th2 = store.threads.create({ channelId: store.channels.dmFor(ada.id, ada.name).id, botId: ada.id });
    const started = Date.now();
    const second = await orchestrator.startRun({ threadId: th2.id, botId: ada.id, prompt: 'nightly', unattended: true });
    await orchestrator.waitFor(second.runId);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(answers[1]).toMatchObject({ ok: false, error: expect.stringMatching(/Nobody is watching this run.*ask_human/s) });
    expect(events).toEqual(['browser.help:', 'browser.helpEnded:cancelled']);
    await orchestrator.shutdown();
  });
});
