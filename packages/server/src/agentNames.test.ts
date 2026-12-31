import { describe, expect, it, vi } from 'vitest';
import { openStore } from '@harness/store';
import { AgentNamesService, MAX_NAMES, NAMES_PATH, cleanAgentName } from './agentNames.js';
import { EventBus } from './bus.js';

/*
 * The Console shows agents by the names they have here: only the ones
 * lobstack.ai already has calls from, only when a name is new or changed.
 */

type Named = { id: string; name: string | null };
const world = () => {
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bot = (name: string) => store.bots.create({ name, role: 'Reads my divorce papers', systemPrompt: 'Secret instructions' });
  return { store, bus: new EventBus(), scout: bot('Scout'), own: bot('Runs on my own key'), old: bot('Old hand') };
};

/** lobstack.ai, holding names the way it does. */
function site(agents: Named[], teams: Named[] = []) {
  const puts: { agents: Named[]; teams: Named[] }[] = [];
  const all: { method: string; url: string; auth: string | null }[] = [];
  let answer: Response | null = null;
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    all.push({ method: init.method!, url, auth: new Headers(init.headers).get('authorization') });
    if (answer) return answer.clone();
    if (init.method === 'GET') return Response.json({ agents, teams });
    const body = JSON.parse(String(init.body)) as { agents: Named[]; teams: Named[] };
    puts.push(body);
    for (const [have, said] of [[agents, body.agents], [teams, body.teams]] as const) for (const s of said) have.find((h) => h.id === s.id)!.name = s.name;
    return Response.json({ named: body.agents.length + body.teams.length });
  }) as unknown as typeof fetch;
  return { fn, puts, all, refuse: (r: Response | null) => (answer = r) };
}
const service = (w: ReturnType<typeof world>, fetch: typeof globalThis.fetch, over: { soonMs?: number | null; key?: () => string | null } = {}) =>
  new AgentNamesService({
    site: async () => {
      const apiKey = over.key ? over.key() : 'lsk_test';
      return apiKey ? { apiKey, baseUrl: 'https://lobstack.example/' } : null;
    },
    stores: () => [w.store],
    fetch,
    soonMs: over.soonMs === undefined ? null : over.soonMs,
  });

describe('agent names in your Console', () => {
  it('names the agents and teams the site has, and nobody else', async () => {
    const w = world();
    const team = w.store.channels.create({ kind: 'channel', name: '#launch', memberBotIds: [w.scout.id] });
    w.store.bots.archive(w.old.id);
    const s = site([{ id: w.scout.id, name: null }, { id: w.old.id, name: null }, { id: 'bot_on_another_computer', name: null }], [{ id: team.id, name: null }]);
    await service(w, s.fn).send();
    expect(s.puts).toEqual([{ agents: [{ id: w.scout.id, name: 'Scout' }, { id: w.old.id, name: 'Old hand' }], teams: [{ id: team.id, name: team.name }] }]);
    expect(s.all).toEqual(['GET', 'PUT'].map((method) => ({ method, url: `https://lobstack.example${NAMES_PATH}`, auth: 'Bearer lsk_test' })));
    /* Not the agent on the person's own key, and no role or instructions of any. */
    expect(JSON.stringify(s.puts)).not.toMatch(/own key|divorce|Secret/);
  });

  it('sends only a name that is new or different', async () => {
    const w = world();
    const s = site([{ id: w.scout.id, name: 'Scout' }]);
    const names = service(w, s.fn);
    await names.send();
    expect(s.puts).toEqual([]);
    w.store.bots.update(w.scout.id, { name: 'Scout Lead' });
    await names.send();
    expect(s.puts).toEqual([{ agents: [{ id: w.scout.id, name: 'Scout Lead' }], teams: [] }]);
  });

  it('asks after a rename and after the first run of an agent the site had not seen, not after every run', async () => {
    vi.useFakeTimers();
    try {
      const w = world();
      const agents: Named[] = [{ id: w.scout.id, name: 'Scout' }];
      const s = site(agents);
      const names = service(w, s.fn, { soonMs: 10 });
      names.attach(w.bus);
      const ran = (botId: string) => w.bus.emit('run.updated', { run: { id: 'run_1', botId, status: 'done' } as never });
      ran(w.scout.id);
      ran(w.scout.id);
      await vi.advanceTimersByTimeAsync(20);
      expect(s.all.length).toBe(1);
      ran(w.scout.id);
      ran(w.own.id);
      await vi.advanceTimersByTimeAsync(20);
      expect(s.all.length).toBe(1);

      const made = w.store.bots.create({ name: 'Newcomer', role: '', systemPrompt: '' });
      agents.push({ id: made.id, name: null });
      ran(made.id);
      await vi.advanceTimersByTimeAsync(20);
      expect(s.puts).toEqual([{ agents: [{ id: made.id, name: 'Newcomer' }], teams: [] }]);

      w.store.bots.update(made.id, { name: 'Dana' });
      w.bus.emit('bot.updated', { bot: w.store.bots.require(made.id) });
      await vi.advanceTimersByTimeAsync(20);
      expect(s.puts.at(-1)).toEqual({ agents: [{ id: made.id, name: 'Dana' }], teams: [] });
      names.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing when logged out, and never throws', async () => {
    const w = world();
    const s = site([{ id: w.scout.id, name: null }]);
    await service(w, s.fn, { key: () => null }).send();
    expect(s.all).toEqual([]);
    for (const r of [new Response('<html>', { status: 404 }), Response.json({ code: 'NAMES_NOT_MIGRATED' }, { status: 503 }), new Response('', { status: 502 }), Response.json({ nothing: true })]) {
      s.refuse(r);
      await service(w, s.fn).send();
    }
    await service(w, vi.fn(async () => { throw new TypeError('offline'); }) as unknown as typeof fetch).send();
    expect(s.puts).toEqual([]);
  });

  it('makes a name the site will take', () => {
    expect(cleanAgentName('  Launch\u200b\n lead ')).toBe('Launch lead');
    expect(cleanAgentName('🦞'.repeat(60)).length).toBeLessThanOrEqual(80);
    expect(cleanAgentName('👩‍🚀 Ace')).toContain('Ace');
    expect(cleanAgentName('\u200b')).toBe('');
    expect(MAX_NAMES).toBe(500);
  });
});
