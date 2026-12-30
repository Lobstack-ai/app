import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { openStore, type Store } from '@harness/store';
import { FirstAnswerService, funnelUrl } from './firstAnswer.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { makeKit, type Kit } from './__fixtures__/triggerKit.js';

/*
 * Install-to-first-answer (core firstAnswer.ts, firstAnswer.ts): the moment
 * is recorded by a real run through the orchestrator, written once, shown for
 * the whole install, and sent only when switched on -- once, anonymously.
 */

const dir = mkdtempSync(join(tmpdir(), 'first-answer-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function spyFetch(status = 204) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function storeWith(created: string, answered: string | null, source: 'live' | 'backfill' = 'live'): Store {
  return pinned(openStore({ file: ':memory:', workspaceName: 'T' }), created, answered, source);
}

/** A store whose two moments are exactly these. Test-only: the app never rewrites one. */
function pinned(store: Store, created: string, answered: string | null, source: 'live' | 'backfill'): Store {
  const moments = new Map<string, { at: string; source: 'live' | 'backfill'; ref?: string | null }>([['workspace_created', { at: created, source }]]);
  if (answered) moments.set('first_answer', { at: answered, source, ref: 'msg_first' });
  (store as { milestones: Store['milestones'] }).milestones = {
    get: (key) => {
      const m = moments.get(key);
      return m ? { key, ...m } : undefined;
    },
    mark: (key, at, src, ref) => {
      if (moments.has(key)) return false;
      moments.set(key, { at: at ?? new Date().toISOString(), source: src ?? 'live', ref: ref ?? null });
      return true;
    },
  };
  return store;
}

describe('the moment, from a real run', () => {
  let kit: Kit | null = null;
  afterEach(async () => {
    await kit?.close();
    kit = null;
  });

  async function ask(k: Kit, initiator: 'person' | 'routine' = 'person') {
    const bot = k.store.bots.list()[0]!;
    const channel = k.store.channels.dmFor(bot.id, bot.name);
    const thread = k.store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Hello' });
    const { runId } = await k.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Say hello', initiator });
    return k.orchestrator.waitFor(runId);
  }

  it('is the end of the first run a person asked for, and never moves after', async () => {
    kit = await makeKit();
    expect(kit.store.milestones.get('first_answer')).toBeUndefined();

    const scheduled = await ask(kit, 'routine');
    expect(scheduled.status).toBe('done');
    expect(kit.store.milestones.get('first_answer'), 'a schedule is not the person asking').toBeUndefined();

    const first = await ask(kit);
    expect(first.status).toBe('done');
    expect(kit.store.milestones.get('first_answer')).toEqual({ key: 'first_answer', at: first.endedAt, source: 'live', ref: first.messageId });

    const second = await ask(kit);
    expect(second.endedAt).not.toBeNull();
    expect(kit.store.milestones.get('first_answer')?.at, 'written once').toBe(first.endedAt);
  });

  it('a run that finished with nothing said is not an answer', async () => {
    kit = await makeKit({ reply: () => '' });
    const run = await ask(kit);
    expect(run.status).toBe('done');
    expect(kit.store.milestones.get('first_answer')).toBeUndefined();
  });
});

describe('the install figure', () => {
  it('is the earliest of each moment over every workspace', () => {
    const a = storeWith('2026-11-02T10:00:00.000Z', null);
    const b = storeWith('2026-12-01T09:00:00.000Z', '2026-12-01T09:01:00.000Z');
    const svc = new FirstAnswerService({ file: null, url: null, version: '0.11.25', stores: () => [a, b] });
    const v = svc.view();
    expect(v.installedAt).toBe('2026-11-02T10:00:00.000Z');
    expect(v.firstAnswerAt).toBe('2026-12-01T09:01:00.000Z');
    expect(v.seconds).toBe(28 * 86_400 + 23 * 3600 + 60);
    expect(v.share).toEqual({ available: false, on: false, asked: false, sentAt: null });
    a.close();
    b.close();
  });

  it('is shown by firstAnswer.get on a daemon without the service, from the workspace alone', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const v = (await dispatch('firstAnswer.get', {}, { store, daemonVersion: '0.11.25' } as unknown as RpcDeps)) as {
      seconds: number;
      share: { available: boolean };
    };
    expect(v.seconds).toBe(192);
    expect(v.share.available).toBe(false);
    store.close();
  });
});

describe('the report', () => {
  const URL_ = 'https://www.lobstack.ai/api/funnel/first-answer';

  it('sends nothing while the switch is off, which is how it starts', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const f = spyFetch();
    const svc = new FirstAnswerService({ file: null, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    expect(svc.view().share.on).toBe(false);
    await svc.maybeSend();
    expect(f.calls).toHaveLength(0);
    store.close();
  });

  it('on: sends the number, the OS family and the version, once, with no ids and no credential', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const f = spyFetch();
    const file = join(dir, 'prefs-on.json');
    const svc = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn, platform: 'darwin' });
    const v = await svc.setShare(true);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe(URL_);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ step: 'first_answer', seconds: 192, platform: 'macos', version: '0.11.25' });
    const headers = f.calls[0]!.init.headers as Record<string, string>;
    expect(Object.keys(headers).sort()).toEqual(['content-type', 'user-agent']);
    expect(f.calls[0]!.init.credentials).toBeUndefined();
    expect(v.share.on).toBe(true);
    expect(v.share.sentAt).not.toBeNull();

    await svc.maybeSend();
    await svc.setShare(true);
    expect(f.calls, 'once').toHaveLength(1);

    // Remembered across a restart, sent or not.
    const again = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    await again.maybeSend();
    expect(f.calls).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, 'utf8')).share).toBe(true);
    store.close();
  });

  it('on before there is an answer: goes when the answer arrives', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', null);
    const f = spyFetch();
    const svc = new FirstAnswerService({ file: null, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    await svc.setShare(true);
    expect(f.calls).toHaveLength(0);
    store.milestones.mark('first_answer', '2026-11-02T10:00:45.000Z');
    await svc.maybeSend();
    expect(JSON.parse(String(f.calls[0]!.init.body)).seconds).toBe(45);
    store.close();
  });

  it('asks until answered, under the first answer; ignoring it sends nothing', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const f = spyFetch();
    const svc = new FirstAnswerService({ file: null, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    const v = svc.view();
    expect(v.firstAnswerMessageId).toBe('msg_first');
    expect(v.share.asked).toBe(false);
    await svc.maybeSend();
    expect(f.calls, 'not answered is not a yes').toHaveLength(0);
    store.close();
  });

  it('No never sends, and is the answer for good', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const f = spyFetch();
    const file = join(dir, 'prefs-no.json');
    const svc = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    const v = await svc.setShare(false);
    expect(v.share).toMatchObject({ on: false, asked: true, sentAt: null });
    await svc.maybeSend();
    const later = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    await later.maybeSend();
    expect(later.view().share.asked).toBe(true);
    expect(f.calls).toHaveLength(0);
    store.close();
  });

  it('a settings file from before the question: a switch turned on counts as the answer', async () => {
    const file = join(dir, 'prefs-old.json');
    writeFileSync(file, JSON.stringify({ share: true, sentAt: null }));
    const store = storeWith('2026-11-02T10:00:00.000Z', null);
    const svc = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store] });
    expect(svc.view().share).toMatchObject({ on: true, asked: true });
    store.close();
  });

  it('off before it went: it never goes', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', null);
    const f = spyFetch();
    const svc = new FirstAnswerService({ file: null, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    await svc.setShare(true);
    await svc.setShare(false);
    store.milestones.mark('first_answer', '2026-11-02T10:00:45.000Z');
    await svc.maybeSend();
    expect(f.calls).toHaveLength(0);
    store.close();
  });

  it('a figure worked out from an older install is shown, never sent', async () => {
    const store = storeWith('2026-09-01T10:00:00.000Z', '2026-09-03T10:00:00.000Z', 'backfill');
    const f = spyFetch();
    const svc = new FirstAnswerService({ file: null, url: URL_, version: '0.11.25', stores: () => [store], fetch: f.fn });
    const v = await svc.setShare(true);
    expect(v.backfilled).toBe(true);
    expect(v.seconds).toBe(2 * 86_400);
    expect(f.calls).toHaveLength(0);
    store.close();
  });

  it('a refusal is tried once more at the next start, and never reaches the person', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const file = join(dir, 'prefs-retry.json');
    const refused = spyFetch(503);
    const svc = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store], fetch: refused.fn });
    const v = await svc.setShare(true);
    expect(v.share.sentAt).toBeNull();
    await svc.maybeSend();
    expect(refused.calls, 'not again in the same start').toHaveLength(1);

    const ok = spyFetch();
    const next = new FirstAnswerService({ file, url: URL_, version: '0.11.25', stores: () => [store], fetch: ok.fn });
    await next.maybeSend();
    expect(ok.calls).toHaveLength(1);
    expect(next.view().share.sentAt).not.toBeNull();
    store.close();
  });

  it('a build with nowhere to send it has no switch and sends nothing', async () => {
    const store = storeWith('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.000Z');
    const f = spyFetch();
    const svc = new FirstAnswerService({ file: null, url: null, version: '0.11.25', stores: () => [store], fetch: f.fn });
    const v = await svc.setShare(true);
    expect(v.share.available).toBe(false);
    expect(f.calls).toHaveLength(0);
    store.close();
  });

  it('the address: the product one, https or loopback overrides only', () => {
    expect(funnelUrl(URL_, '')).toBe(URL_);
    expect(funnelUrl(null, '')).toBeNull();
    expect(funnelUrl(URL_, 'http://127.0.0.1:3000/api/funnel/first-answer')).toBe('http://127.0.0.1:3000/api/funnel/first-answer');
    expect(funnelUrl(URL_, 'http://example.com/x')).toBeNull();
  });
});
