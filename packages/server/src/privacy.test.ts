import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { STARTER_SKILLS } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { PrivacySettings, privacyReport, siteOf } from './privacy.js';
import type { RpcDeps } from './rpc.js';
import { reportHandlers } from './rpcPrivacy.js';
import { installStarterSkill } from './seed.js';
import { StoreRatings } from './storeRatings.js';

let store: Store;
beforeEach(() => {
  store = openStore({ file: ':memory:', workspaceName: 'Acme' });
});
const opts = { modelsStayHere: false, modelsAreHere: false, modelName: (id: string) => `Named ${id}`, appName: (s: string) => (s === 'github' ? 'GitHub' : s) };

function run(name: string): { botId: string; runId: string; call: (server: string, tool: string, args: unknown, simulated?: boolean) => void } {
  const bot = store.bots.create({ name, role: 'x', systemPrompt: '', approvalPolicy: 'auto' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
  const message = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  const r = store.runs.create({ messageId: message.id, threadId: thread.id, botId: bot.id, prompt: 'x', initiator: 'person' });
  return {
    botId: bot.id,
    runId: r.id,
    call: (server, tool, args, simulated = false) => {
      const step = store.steps.create({ runId: r.id, kind: 'tool', summary: tool });
      const c = store.toolCalls.create({ stepId: step.id, runId: r.id, server, tool, args, isReadOnly: true });
      store.toolCalls.complete(c.id, { ok: true, result: '', simulated });
    },
  };
}

describe('the Privacy Report', () => {
  it('counts what went out, once for each place a job went, and nothing that stayed', () => {
    const a = run('Research');
    a.call('browser', 'browser_navigate', { url: 'https://www.example.com/a' });
    a.call('browser', 'web_fetch', { url: 'example.com/b' });
    a.call('browser', 'browser_click', { ref: 1 });
    a.call('browser', 'web_search', { query: 'secret plans' });
    a.call('github', 'list_issues', {});
    a.call('github', 'create_issue', { title: 'x' }, true);
    a.call('harness', 'shell', { command: 'ls' });
    a.call('builtin', 'view', { path: '/x' });
    const usage = { source: 'turn' as const, botId: a.botId, runId: a.runId, tokensOut: 5, tokensCached: 0, costUsd: 0 };
    store.usage.record({ ...usage, model: 'sonnet', tokensIn: 100, costBasis: 'metered' });
    store.usage.record({ ...usage, model: 'sonnet', tokensIn: 50, costBasis: 'metered' });
    store.usage.record({ ...usage, model: 'qwen', tokensIn: 900, costBasis: 'local' });
    store.folderGrants.allow(a.botId, '/home/me/Docs');

    const r = privacyReport(store, opts);
    expect(r.left.map((l) => [l.kind, l.where, l.times, l.tokens]).sort()).toEqual([
      ['app', 'GitHub', 1, null],
      ['model', 'Named sonnet', 2, 150],
      ['site', 'Web search', 1, null],
      ['site', 'example.com', 2, null],
    ]);
    expect([r.sites, r.folders, r.screen]).toEqual([1, 1, 0]);
    expect(r.agents).toEqual([{ botId: a.botId, folders: 1, sites: 1, notes: 0 }]);
    /* It says where words went, never the words. */
    expect(JSON.stringify(r)).not.toContain('secret plans');
  });

  it('starts at midnight', () => {
    run('A').call('github', 'x', {});
    expect(privacyReport(store, opts).left).toHaveLength(1);
    expect(privacyReport(store, { ...opts, now: new Date(Date.now() + 25 * 3_600_000) }).left).toEqual([]);
  });

  it('reads a site only from a web address', () => {
    expect(siteOf('{"url":"file:///etc/passwd"}')).toBeNull();
    expect(siteOf('{"url":"WWW.Example.com/x"}')).toBe('example.com');
    expect(siteOf('nope')).toBeNull();
  });

  it('keeps the switch, and takes a damaged file as on', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'priv-')), 'me', 'privacy.json');
    const a = new PrivacySettings(file);
    expect(a.modelsStayHere).toBe(false);
    a.modelsStayHere = true;
    expect(new PrivacySettings(file).modelsStayHere).toBe(true);
    writeFileSync(file, '{"mod');
    expect(new PrivacySettings(file).modelsStayHere).toBe(true);
  });
});

describe('updates to skills from the library', () => {
  it('offers the library’s words when they changed, says when the person’s would go, and keeps the old ones', async () => {
    const deps = { store, bus: { emit: () => undefined } } as unknown as RpcDeps;
    const { skill } = installStarterSkill(store, STARTER_SKILLS[0]!.slug)!;
    const list = async () => (await reportHandlers['skill.updates']({}, deps)).updates;
    expect(await list()).toEqual([]);
    /* As an older LobstackOS installed it. */
    store.skills.edit(skill.id, { body: 'old words' }, { source: 'import' });
    expect(await list()).toMatchObject([{ skillId: skill.id, changedHere: false, removed: 1 }]);
    store.skills.edit(skill.id, { body: 'my words' }, { source: 'user' });
    expect(await list()).toMatchObject([{ changedHere: true }]);
    const got = await reportHandlers['skill.updateFromLibrary']({ skillId: skill.id }, deps);
    expect(got.skill.body).toBe(skill.body);
    expect(await list()).toEqual([]);
    expect(store.skills.versions(skill.id).map((v) => v.body)).toContain('my words');
  });
});

describe('Store ratings', () => {
  const site = (apiKey: string | null) => async () => ({ origin: 'https://site.test', apiKey });
  const calls: { url: string; init?: RequestInit }[] = [];
  const answer = (status: number, body: unknown): typeof fetch => async (url, init) => {
    calls.push({ url: String(url), ...(init ? { init } : {}) });
    return new Response(JSON.stringify(body), { status });
  };
  beforeEach(() => void (calls.length = 0));

  it('shows only counts that are counts, and asks for them once in a while, with no key', async () => {
    let now = 0;
    const r = new StoreRatings(site('k'), answer(200, { ratings: { 'app:github': [0, 0, 1, 2, 9], 'app:bad': [1, 2], 'x:y': [1, 1, 1, 1, 1], 'app:neg': [-1, 0, 0, 0, 0] } }), () => now);
    expect(await r.totals()).toMatchObject({ on: true, ratings: { 'app:github': [0, 0, 1, 2, 9] } });
    expect(Object.keys((await r.totals()).ratings)).toEqual(['app:github']);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0]!.init ?? {})).not.toContain('authorization');
    now = 6 * 60_000;
    await r.totals();
    expect(calls).toHaveLength(2);
  });

  it('shows none when the site has none to give', async () => {
    expect(await new StoreRatings(site(null), answer(503, { code: 'RATINGS_OFF' })).totals()).toMatchObject({ on: false, ratings: {} });
    const down: typeof fetch = async () => {
      throw new TypeError('offline');
    };
    expect(await new StoreRatings(site(null), down).totals()).toMatchObject({ on: false });
  });

  it('rates with the login, and says why when it can’t', async () => {
    const r = new StoreRatings(site('k'), answer(200, { stars: 4 }));
    expect(await r.rate('app:github', 4)).toBe(4);
    expect(calls[0]).toMatchObject({ url: 'https://site.test/api/store/ratings/app%3Agithub', init: { method: 'PUT', body: '{"stars":4}', headers: { authorization: 'Bearer k' } } });
    await expect(r.rate('../x', 4)).rejects.toThrow('nothing in the Store');
    await expect(new StoreRatings(site(null), answer(200, {})).rate('app:github', 4)).rejects.toThrow('Log in');
    await expect(new StoreRatings(site('k'), answer(503, { error: 'Store ratings are not switched on yet.' })).rate('app:github', 4)).rejects.toThrow('not switched on');
  });
});
