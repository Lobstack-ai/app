import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyApprovalPolicy, fitMemory, type MemoryItem, type PermissionAsk } from '@harness/core';
import { openStore, openUserMemory, OWNER, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { buildLocalTools } from './localTools.js';
import { recallForTurn, systemMemory, USER_SCOPE_ID } from './memory.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { dropStarterKnowledge, seedIfEmpty } from './seed.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const userMemory = openUserMemory(join(dir, 'me.db'));
  const bus = new EventBus();
  const events: string[] = [];
  bus.onAny((e) => events.push(e));
  const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Pricing' });
  const deps = { store, userMemory, bus } as unknown as RpcDeps;
  const call = <T,>(method: string, params: unknown = {}) => dispatch(method, params, deps) as Promise<T>;
  return { store, userMemory, bus, events, bot, thread, call };
}

/**
 * The eval the spec asks for: 300 notes, a budget that holds about a fifth of
 * them, and 50 questions about notes the budget cut. Whole-file memory (what
 * shipped before) can answer none of them -- the notes are not in the prompt.
 * Recall has to find the right note for at least 45.
 */
describe('recall beats whole-file memory on notes the budget cut', () => {
  const WORDS = ['amber', 'basalt', 'cobalt', 'dune', 'ember', 'fjord', 'glacier', 'harbor', 'indigo', 'juniper', 'kelp', 'lagoon', 'meadow', 'nebula', 'orchid', 'prairie', 'quartz', 'reef', 'sierra', 'tundra'];
  const codename = (n: number): string => `${WORDS[n % 20]}${WORDS[Math.floor(n / 20) % 20]}`;
  const client = (n: number): string => `client${String(n).padStart(3, '0')}`;

  it('finds the cut note for at least 45 of 50 questions, without going over budget', () => {
    const { store, bot, thread } = setup();
    const lines = Array.from({ length: 300 }, (_, n) => `- The ${client(n)} account renews in ${['March', 'June', 'September', 'December'][n % 4]} under codename ${codename(n)}`);
    store.bots.update(bot.id, { profileMd: lines.join('\n') });
    store.workspace.update({ memoryBudgetChars: 6_000 });
    const ws = store.workspace.get();

    const fitted = fitMemory(store.bots.require(bot.id).profileMd, ws.knowledgeMd, ws.memoryBudgetChars);
    expect(fitted.omitted.notes).toBeGreaterThan(200);
    const sys = systemMemory(store, null, store.bots.require(bot.id), ws);

    let wholeFile = 0;
    let recalled = 0;
    for (let q = 0; q < 50; q += 1) {
      const n = q * 3; // the oldest notes: the ones a newest-first budget drops
      const expected = lines[n]!;
      if (fitted.profileMd.includes(expected)) wholeFile += 1;
      const turn = recallForTurn(store, null, {
        query: `When does the ${client(n)} account renew, and what is its codename?`,
        threadId: thread.id,
        botId: bot.id,
        workspaceId: ws.id,
        exclude: sys.inPrompt,
        runId: `run_${q}`,
      });
      expect(turn.block.length).toBeLessThanOrEqual(2_000 + 200);
      if (turn.items.some((i) => i.text === expected)) recalled += 1;
    }
    expect(wholeFile).toBe(0);
    expect(recalled).toBeGreaterThanOrEqual(45);
  });

  it('never re-sends a note the system prompt already holds', () => {
    const { store, bot, thread } = setup();
    store.bots.update(bot.id, { profileMd: '- The Pro plan costs $49' });
    const ws = store.workspace.get();
    const sys = systemMemory(store, null, store.bots.require(bot.id), ws);
    const turn = recallForTurn(store, null, { query: 'what does the pro plan cost', threadId: thread.id, botId: bot.id, workspaceId: ws.id, exclude: sys.inPrompt, runId: 'r' });
    expect(turn.items).toEqual([]);
  });
});

describe('the person’s own memory', () => {
  it('reaches the system prompt of every workspace, and recall', () => {
    const { store, userMemory, bot, thread } = setup();
    userMemory.create({ scope: 'user', scopeId: USER_SCOPE_ID, text: 'Based in Chicago', pinned: true }, OWNER);
    const ws = store.workspace.get();
    const sys = systemMemory(store, userMemory, store.bots.require(bot.id), ws);
    expect(sys.userSection).toContain('## About the person you work for');
    expect(sys.userSection).toContain('[pin] Based in Chicago');

    const other = openStore({ file: ':memory:', workspaceName: 'Other' });
    const otherBot = other.bots.create({ name: 'Ben', role: '', systemPrompt: '' });
    expect(systemMemory(other, userMemory, otherBot, other.workspace.get()).userSection).toContain('Based in Chicago');

    const turn = recallForTurn(store, userMemory, { query: 'where is the chicago office', threadId: thread.id, botId: bot.id, workspaceId: ws.id, exclude: new Set(), runId: 'r' });
    expect(turn.items.map((i) => i.scope)).toEqual(['user']);
  });

  it('never enters a workspace database, so a shared workspace cannot sync it', () => {
    const { store, call } = setup();
    return call<MemoryItem>('memory.create', { scope: 'user', text: 'Prefers ink on white' }).then(() => {
      expect(store.memory.list({ includeForgotten: true }).some((i) => i.text.includes('Prefers ink'))).toBe(false);
    });
  });
});

describe('memory.* protocol', () => {
  it('creates, edits, pins, forgets, restores and explains, and every step is in the trail', async () => {
    const { store, bot, call, events } = setup();
    const item = await call<MemoryItem>('memory.create', { scope: 'bot', scopeId: bot.id, text: 'Ships on Fridays', kind: 'preference' });
    expect(store.bots.require(bot.id).profileMd).toBe('- Ships on Fridays');
    await call('memory.update', { id: item.id, text: '- Ships on Thursdays', pinned: true, kind: 'decision' });
    expect(store.bots.require(bot.id).profileMd).toBe('- [pin] Ships on Thursdays');
    await call('memory.forget', { id: item.id });
    expect(store.bots.require(bot.id).profileMd).toBe('');
    await call('memory.restore', { id: item.id });
    const { events: trail, item: back } = await call<{ item: MemoryItem; events: Array<{ action: string; actor: { kind: string } }> }>('memory.events', { id: item.id });
    expect(trail.map((e) => e.action)).toEqual(['create', 'edit', 'edit', 'pin', 'forget', 'restore']);
    expect(new Set(trail.map((e) => e.actor.kind))).toEqual(new Set(['person']));
    expect(back.kind).toBe('decision');
    expect(events).toContain('memory.changed');
    expect(events).toContain('bot.updated');
  });

  it('refuses an empty memory and an unknown bot', async () => {
    const { call } = setup();
    await expect(call('memory.create', { scope: 'workspace', text: '   ' })).rejects.toThrow(/some words/);
    await expect(call('memory.create', { scope: 'bot', scopeId: 'bot_nope', text: 'x' })).rejects.toThrow(/no longer exists/);
  });

  it('exports and imports round-trip, skipping what is already there', async () => {
    const a = setup();
    await a.call('memory.create', { scope: 'user', text: 'Based in Chicago' });
    await a.call('memory.create', { scope: 'workspace', text: 'Fiscal year starts in February' });
    await a.call('memory.create', { scope: 'bot', scopeId: a.bot.id, text: 'Ships on Fridays', pinned: true });
    const out = await a.call<{ json: string; markdown: string; count: number }>('memory.export');
    expect(out.count).toBe(3);
    expect(out.markdown).toContain('## About you');
    expect(out.markdown).toContain('## About your business');
    expect(out.markdown).toContain('### What Ada knows');
    expect(out.markdown).toMatch(/^# Memory: Acme\n/);

    const b = setup();
    const res = await b.call<{ imported: number; skipped: number }>('memory.import', { json: out.json });
    expect(res).toEqual({ imported: 3, skipped: 0 });
    expect(b.store.bots.require(b.bot.id).profileMd).toBe('- [pin] Ships on Fridays');
    expect(await b.call('memory.import', { json: out.json })).toEqual({ imported: 0, skipped: 3 });
    await expect(b.call('memory.import', { json: '{"nope":1}' })).rejects.toThrow(/not a memory export/);
  });

  it('round-trips everything a person would call memory: kinds, pins, unverified notes and past jobs', async () => {
    const a = setup();
    a.store.workspace.update({ knowledgeMd: '## Customers\n- [pin] Clients are architecture firms\n- VAT is 23%' });
    await a.call('memory.create', { scope: 'bot', scopeId: a.bot.id, text: 'Lead with the number', kind: 'lesson' });
    a.store.memory.create(
      { scope: 'bot', scopeId: a.bot.id, kind: 'episode', text: '[unverified] Drafted three posts from the site.', source: 'episode' },
      { kind: 'bot', id: a.bot.id },
    );
    const out = await a.call<{ json: string; markdown: string; count: number }>('memory.export');
    expect(out.count).toBe(4); // the heading is layout, not memory
    expect(out.markdown).not.toContain('[unverified]');
    expect(out.markdown).toContain('not yet confirmed');

    const b = setup();
    expect(await b.call('memory.import', { json: out.json })).toEqual({ imported: 4, skipped: 0 });
    const again = await b.call<{ json: string; count: number }>('memory.export');
    const strip = (j: string) => (JSON.parse(j) as { items: Array<Record<string, unknown>> }).items.map(({ scope, bot, kind, text, pinned }) => ({ scope, bot, kind, text, pinned }));
    expect(strip(again.json)).toEqual(strip(out.json));
    const episode = b.store.memory.list({ scope: 'bot', kind: 'episode' })[0]!;
    expect(episode.expiresAt).not.toBeNull(); // a past job still expires after an import
    expect(b.store.bots.require(b.bot.id).profileMd).toBe('- Lead with the number'); // never written into the notes
  });

  it('takes the old starter guidance out of the knowledge, and leaves the person’s lines', async () => {
    const { store } = setup();
    store.workspace.update({
      knowledgeMd: [
        '# Workspace knowledge',
        '',
        'Anything written here is read by every bot on every task. Use it for the facts',
        'you would otherwise repeat in each conversation: what the company does, who the',
        'customers are, which systems matter, how you like work reported back.',
        '',
        'Keep it short. This text is prepended to every request, so it is the one piece of',
        'context you pay for continuously.',
        'The legal entity is Acme Inc.',
      ].join('\n'),
    });
    expect(dropStarterKnowledge(store)).toBe(true);
    expect(store.workspace.get().knowledgeMd).toBe('The legal entity is Acme Inc.');
    expect(store.memory.list({ scope: 'workspace' }).map((i) => i.text)).toEqual(['The legal entity is Acme Inc.']);
    expect(dropStarterKnowledge(store)).toBe(false);
  });

  it('starts a new workspace with empty knowledge: nothing billed on every request until somebody writes it', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Fresh' });
    seedIfEmpty(store, new EventBus(), { agents: false });
    expect(store.workspace.get().knowledgeMd).toBe('');
  });
});

describe('bot tools', () => {
  function tools(s: ReturnType<typeof setup>) {
    return buildLocalTools({
      store: s.store,
      userMemory: s.userMemory,
      bus: s.bus,
      bot: s.store.bots.require(s.bot.id),
      threadId: s.thread.id,
      runId: 'run_1',
      runMessageId: 'msg_1',
      messageDepth: 0,
      startHandoffRun: async () => ({ threadId: 'th', runId: 'run' }),
    } as Parameters<typeof buildLocalTools>[0]);
  }
  const byName = (list: ReturnType<typeof tools>, name: string) => list.find((t) => t.name === name)!;

  it('remembers in the scope asked for, as the bot, from this run', async () => {
    const s = setup();
    const list = tools(s);
    const res = (await byName(list, 'remember').handler({ fact: 'We chose Postgres', kind: 'decision', scope: 'workspace' })) as { id: string };
    const item = s.store.memory.get(res.id)!;
    expect(item).toMatchObject({ scope: 'workspace', kind: 'decision', source: 'remember', sourceRef: 'msg_1' });
    expect(item.createdBy).toEqual({ kind: 'bot', id: s.bot.id });
    expect(s.store.memory.events(item.id)[0]!.runId).toBe('run_1');
    expect(s.store.workspace.get().knowledgeMd).toBe('- We chose Postgres');
  });

  it('asks before writing about the person or forgetting, and never unattended', () => {
    const s = setup();
    const list = tools(s);
    expect(byName(list, 'remember_about_person').kind).toBe('memory');
    expect(byName(list, 'forget_memory').kind).toBe('memory');
    const ask: PermissionAsk = { requestId: 'r', kind: 'memory', intention: '', target: 'forget_memory', detail: '', readOnly: false, canRememberForSession: false, server: null, args: null };
    expect(applyApprovalPolicy('auto', ask, new Set(['forget_memory']), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true }).action).toBe('auto_deny');
  });

  it('recalls across scopes and forgets by id', async () => {
    const s = setup();
    s.userMemory.create({ scope: 'user', scopeId: 'me', text: 'Prefers decks with one idea per slide' }, OWNER);
    s.store.memory.create({ scope: 'bot', scopeId: s.bot.id, text: 'Decks use ink on white' }, OWNER);
    const list = tools(s);
    const found = (await byName(list, 'recall_memory').handler({ query: 'decks' })) as { found: Array<{ id: string; scope: string }> };
    expect(found.found.map((f) => f.scope).sort()).toEqual(['bot', 'user']);
    const forget = byName(list, 'forget_memory');
    expect(await forget.detailFor!({ id: found.found.find((f) => f.scope === 'user')!.id })).toMatch(/^Forget: /);
    await forget.handler({ id: found.found.find((f) => f.scope === 'bot')!.id, why: 'Out of date' });
    expect(s.store.bots.require(s.bot.id).profileMd).toBe('');
  });
});

describe('user-scope store isolation', () => {
  it('keeps the person’s file separate from every workspace file', () => {
    const { store } = setup();
    expect((store as Store).memory.list({ scope: 'user' })).toEqual([]);
  });
});
