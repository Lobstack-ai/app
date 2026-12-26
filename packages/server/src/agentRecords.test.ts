import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { TOOL_FAMILIES, recordAction, type AgentRecord, type Approval, type ApprovalKind } from '@harness/core';
import { openStore } from '@harness/store';
import { AgentRecordsService, MAX_WAITING, RECORDS_PATH } from './agentRecords.js';
import { EventBus, markFromSync } from './bus.js';
import { catalogEntry } from './connectors/catalog.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * Agent activity in the person's Console: off by default, facts and never
 * contents, kept while offline, counted once, and gone when it is turned off
 * or the person logs out.
 */

const dir = mkdtempSync(join(tmpdir(), 'agent-records-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The site's own rules (lobstack.ai lib/gateway/records.ts): one record that breaks them refuses its batch. */
const ACTION = /^[a-z][a-z0-9_-]{0,31}(\.[a-z0-9_-]{1,32}){0,3}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const FIELDS = ['id', 'kind', 'action', 'outcome', 'agent', 'run_id', 'at', 'amount', 'currency'];

const SECRET = ['maya@example.com', '/Users/brandon/acme', 'rm -rf', 'acme.example', 'Q3 invoice', 'sk-live-123'];

function world() {
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'Q3 invoice' });
  const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  const run = store.runs.create({ messageId: msg.id, threadId: thread.id, botId: bot.id, prompt: 'Q3 invoice', initiator: 'person' });
  let n = 0;
  const ask = (o: { kind?: ApprovalKind; target?: string; server?: string | null; detail?: string; readOnly?: boolean; startedBy?: string | null } = {}): Approval =>
    store.approvals.create({
      runId: run.id, threadId: thread.id, botId: bot.id, requestId: `rq_${++n}`, kind: o.kind ?? 'mcp', initiator: 'person', startedBy: o.startedBy ?? null,
      intention: 'Email maya@example.com the Q3 invoice', target: o.target ?? 'send_message', detail: o.detail ?? 'to maya@example.com, see https://acme.example',
      detailJson: JSON.stringify({ server: o.server === undefined ? 'gmail' : o.server, readOnly: o.readOnly ?? false, args: { to: 'maya@example.com', key: 'sk-live-123', path: '/Users/brandon/acme' } }),
    });
  return { store, bus, bot, ask };
}

function site(reply: (records: AgentRecord[], call: number) => Response | Promise<Response> = () => Response.json({ recorded: 1 })) {
  const calls: Array<{ url: string; init: RequestInit; records: AgentRecord[] }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const records = (JSON.parse(String(init!.body)) as { records: AgentRecord[] }).records;
    calls.push({ url: String(url), init: init!, records });
    return reply(records, calls.length);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function service(o: { fetch: typeof fetch; file?: string; key?: () => string | null; owner?: { name: string; shared: boolean } }) {
  return new AgentRecordsService({
    file: o.file ?? null,
    client: 'lobstack-app/1.2.3',
    gateway: async () => {
      const apiKey = o.key ? o.key() : 'lsk_test';
      return apiKey ? { apiKey, baseUrl: 'https://gw.example/' } : null;
    },
    ...(o.owner ? { owner: () => o.owner! } : {}),
    fetch: o.fetch,
    sendAfterMs: null,
  });
}

describe('agent activity in your Console', () => {
  it('sends nothing and keeps nothing until it is turned on', async () => {
    const w = world();
    const s = site();
    const r = service({ fetch: s.fn });
    r.attach(w.bus, w.store);
    w.bus.emit('approval.requested', { approval: w.ask() });
    await r.send();
    expect(await r.view()).toMatchObject({ on: false, waiting: 0 });
    expect(s.calls).toHaveLength(0);
  });

  it('reports the ask, then the answer under the same id, to the person’s own account', async () => {
    const w = world();
    const s = site();
    const r = service({ fetch: s.fn });
    r.attach(w.bus, w.store);
    await r.setOn(true);
    const a = w.ask();
    w.bus.emit('approval.requested', { approval: a });
    await r.send();
    w.bus.emit('approval.resolved', { approval: w.store.approvals.decide(a.id, 'granted', 'person') });
    await r.send();
    expect(s.calls.map((c) => c.url)).toEqual([`https://gw.example${RECORDS_PATH}`, `https://gw.example${RECORDS_PATH}`]);
    expect(s.calls[0]!.init.headers).toMatchObject({ Authorization: 'Bearer lsk_test', 'x-lobstack-client': 'lobstack-app/1.2.3' });
    expect(s.calls.map((c) => c.records)).toEqual([
      [{ id: a.id, kind: 'action', action: 'gmail.send', outcome: 'waiting', agent: { id: w.bot.id, name: 'Ledger' }, run_id: a.runId, at: a.createdAt }],
      [{ id: a.id, kind: 'action', action: 'gmail.send', outcome: 'approved', agent: { id: w.bot.id, name: 'Ledger' }, run_id: a.runId, at: a.createdAt }],
    ]);
    expect(await r.view()).toMatchObject({ waiting: 0, problem: null });
  });

  it('says who decided: a person, a rule, or nobody', async () => {
    const w = world();
    const r = service({ fetch: site().fn });
    await r.setOn(true);
    const outcome = (state: 'granted' | 'denied' | 'expired', by: 'person' | 'policy') => r.record(w.store.approvals.decide(w.ask().id, state, by), w.store)?.outcome;
    expect([outcome('granted', 'person'), outcome('granted', 'policy'), outcome('denied', 'person'), outcome('denied', 'policy'), outcome('expired', 'policy')]).toEqual([
      'approved', 'allowed', 'declined', 'blocked', 'declined',
    ]);
  });

  it('leaves out a read the settings let through, and keeps one the person was asked about', async () => {
    const w = world();
    const r = service({ fetch: site().fn });
    await r.setOn(true);
    const read = w.ask({ kind: 'mcp', target: 'list_messages', readOnly: true });
    expect(r.record(w.store.approvals.decide(read.id, 'granted', 'policy'), w.store)).toBeNull();
    const file = w.ask({ kind: 'files', target: '/Users/brandon/acme/q3.xlsx', server: null });
    expect(r.record(w.store.approvals.decide(file.id, 'granted', 'person'), w.store)).toMatchObject({ action: 'file.read', outcome: 'approved' });
  });

  it('never carries contents, whatever the action, and only what the site takes', async () => {
    const w = world();
    const s = site();
    const r = service({ fetch: s.fn });
    await r.setOn(true);
    const kinds: ApprovalKind[] = ['read', 'write', 'shell', 'mcp', 'url', 'artifact', 'trigger', 'memory', 'computer', 'payment', 'setup', 'login', 'files', 'custom_tool'];
    for (const kind of kinds) {
      for (const server of ['gmail', 'maya@example.com', 'acme.example', 'browser', 'harness', null]) {
        for (const target of ['rm -rf /Users/brandon/acme', 'https://acme.example/Q3 invoice', 'maya@example.com', 'checkout:card:sk-live-123']) r.record(w.ask({ kind, server, target }), w.store);
      }
    }
    await r.send();
    const sent = s.calls.flatMap((c) => c.records);
    expect(sent).toHaveLength(kinds.length * 24);
    expect(Math.max(...s.calls.map((c) => c.records.length))).toBe(100);
    for (const x of SECRET) expect(JSON.stringify(sent)).not.toContain(x);
    for (const rec of sent) {
      expect(rec.action).toMatch(ACTION);
      expect(rec.id).toMatch(ID);
      expect(Object.keys(rec).filter((k) => !FIELDS.includes(k))).toEqual([]);
    }
  });

  it('names a connector that ships with the app, and not one the person added', () => {
    const shipped = (s: string): boolean => catalogEntry(s) !== undefined;
    const action = (server: string | null, target: string, kind: ApprovalKind = 'mcp'): string => recordAction({ kind, target, detailJson: JSON.stringify({ server }) }, shipped);
    expect(action('github', 'create_issue')).toBe('github.change');
    expect(action('gmail', 'delete_message')).toBe('gmail.delete');
    expect(action('acme-payroll', 'send_payslip')).toBe('connected_app.send');
    expect(action('stripe', 'create_refund')).toBe('stripe.change');
    expect(action('harness', 'add_rows', 'custom_tool')).toBe('tables.add_rows');
    for (const f of TOOL_FAMILIES) for (const t of f.tools) expect(action('harness', t, 'custom_tool')).toMatch(ACTION);
  });

  it('test money is never shown as money', async () => {
    const w = world();
    const r = service({ fetch: site().fn });
    await r.setOn(true);
    const plan = 'pay_0123456789abcdef0123';
    const a = w.ask({ kind: 'payment', target: plan, server: 'harness' });
    const store = { bots: w.store.bots, payments: { get: () => ({ network: 'eip155:10143', amountUsd: 5 }) } } as unknown as Parameters<AgentRecordsService['record']>[1];
    expect(r.record(a, store)).toMatchObject({ kind: 'action', action: 'test_payment.send' });
    expect(r.record(a, store)).not.toHaveProperty('amount');
  });

  it('keeps records on disk while offline, and sends them after a restart', async () => {
    const w = world();
    const file = join(dir, 'offline.json');
    const down = service({ file, fetch: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
    await down.setOn(true);
    const a = w.ask();
    down.record(a, w.store);
    await down.stop();
    expect(await down.view()).toMatchObject({ waiting: 1, problem: 'offline' });
    expect(readFileSync(file, 'utf8')).not.toContain('lsk_test');
    const s = site();
    const up = service({ file, fetch: s.fn });
    await up.send();
    expect(s.calls[0]!.records.map((x) => x.id)).toEqual([a.id]);
    expect(await up.view()).toMatchObject({ on: true, waiting: 0, problem: null });
  });

  it('keeps an answer that comes while its ask is on the way', async () => {
    const w = world();
    const a = w.ask();
    let r!: AgentRecordsService;
    const s = site((_records, call) => {
      if (call === 1) r.record(w.store.approvals.decide(a.id, 'denied', 'person'), w.store);
      return Response.json({ recorded: 1 });
    });
    r = service({ fetch: s.fn });
    await r.setOn(true);
    r.record(a, w.store);
    await r.send();
    expect(s.calls.map((c) => c.records[0]!.outcome)).toEqual(['waiting', 'declined']);
  });

  it('one refused record does not hold up the rest', async () => {
    const w = world();
    const [a, b, c] = [w.ask(), w.ask(), w.ask()];
    const s = site((records) => {
      const i = records.findIndex((x) => x.id === b!.id);
      return i < 0 ? Response.json({ recorded: 2 }) : Response.json({ error: { message: `records[${i}]: no` } }, { status: 400 });
    });
    const r = service({ fetch: s.fn });
    await r.setOn(true);
    for (const x of [a, b, c]) r.record(x!, w.store);
    await r.send();
    expect(s.calls.at(-1)!.records.map((x) => x.id)).toEqual([a!.id, c!.id]);
    expect(await r.view()).toMatchObject({ waiting: 0 });
  });

  it('waits when Lobstack will not take them', async () => {
    const w = world();
    const s = site(() => new Response(null, { status: 503 }));
    const r = service({ fetch: s.fn });
    await r.setOn(true);
    r.record(w.ask(), w.store);
    await r.send();
    expect(s.calls).toHaveLength(1);
    expect(await r.view()).toMatchObject({ waiting: 1, problem: 'refused' });
  });

  it('turning it off aborts the send on its way and drops what was waiting', async () => {
    const w = world();
    let aborted = false;
    const hang = ((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')); }))) as unknown as typeof fetch;
    const file = join(dir, 'off.json');
    const r = service({ file, fetch: hang });
    await r.setOn(true);
    r.record(w.ask(), w.store);
    const sending = r.send();
    await new Promise((done) => setTimeout(done, 10));
    await r.setOn(false);
    await sending;
    expect(aborted).toBe(true);
    expect(await r.view()).toMatchObject({ on: false, waiting: 0, problem: null });
    expect(existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).waiting).toEqual([]);
  });

  it('what waited for one account never reaches another', async () => {
    const w = world();
    let key: string | null = 'lsk_first';
    let up = false;
    const s = site(() => new Response(null, { status: up ? 200 : 503 }));
    const r = service({ fetch: s.fn, key: () => key });
    await r.setOn(true);
    r.record(w.ask(), w.store);
    await r.send();
    key = 'lsk_second';
    up = true;
    await r.send();
    expect(s.calls).toHaveLength(1);
    expect(await r.view()).toMatchObject({ waiting: 0 });
    key = null;
    r.record(w.ask(), w.store);
    await r.send();
    expect(s.calls).toHaveLength(1);
    expect(await r.view()).toMatchObject({ waiting: 0, signedIn: false });
  });

  it('skips what another computer did, and on a shared server what someone else started', async () => {
    const w = world();
    const r = service({ fetch: site().fn, owner: { name: 'Brandon', shared: true } });
    r.attach(w.bus, w.store);
    await r.setOn(true);
    w.bus.emit('approval.requested', markFromSync({ approval: w.ask({ startedBy: 'Brandon' }) }));
    w.bus.emit('approval.requested', { approval: w.ask({ startedBy: 'Maya' }) });
    expect((await r.view()).waiting).toBe(0);
    w.bus.emit('approval.requested', { approval: w.ask({ startedBy: 'Brandon' }) });
    expect((await r.view()).waiting).toBe(1);
  });

  it('never keeps more than its limit', async () => {
    const w = world();
    const r = service({ fetch: site().fn });
    await r.setOn(true);
    const a = w.ask();
    for (let i = 0; i < MAX_WAITING + 5; i++) r.record({ ...a, id: `apr_${i}` }, w.store);
    expect((await r.view()).waiting).toBe(MAX_WAITING);
  });

  it('only the owner can turn it on', async () => {
    const w = world();
    const r = service({ fetch: site().fn });
    const deps = (kind: string) => ({ store: w.store, bus: w.bus, agentRecords: r, caller: { name: 'Maya', role: 'admin', kind } }) as unknown as RpcDeps;
    await expect(dispatch('agentRecords.set', { on: true }, deps('person'))).rejects.toThrow(/Only the owner/);
    expect(await dispatch('agentRecords.set', { on: true }, deps('owner'))).toMatchObject({ on: true });
    expect(await dispatch('agentRecords.get', {}, deps('person'))).toMatchObject({ on: true });
  });
});
