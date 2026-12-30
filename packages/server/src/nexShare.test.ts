import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { NEX_ROW_FIELDS, isNexBucket, type MethodResults, type NexFeedbackBatch, type Run } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { NEX_FEEDBACK_PATH, NexShareService, SEND_EVERY_MS, nexOutcome } from './nexShare.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * Help make Lobstack cheaper, on the daemon (nexShare.ts): off by default,
 * the owner's Lobstack runs only, counted here and sent as weekly totals at
 * most once a week under a new install id each time, nothing private and no
 * exact figure in what goes, Off stops it at once, and Delete reaches every
 * install id this computer ever sent (or set out to send) under.
 */

const dir = mkdtempSync(join(tmpdir(), 'nex-share-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Everything a run carries that must never reach the wire. */
const PRIVATE = {
  title: 'Invoice for Maya Fernandes',
  prompt: 'Put the Q3 numbers from /Users/brandon/Clients/acme-q3.xlsx into a sheet and email maya@example.com, see https://acme.example/secret',
  toolArgs: { path: '/Users/brandon/Clients/acme-q3.xlsx', to: 'maya@example.com', apiKey: 'sk-ant-api03-SECRETSECRETSECRET' },
  toolResult: { cells: [['Acme Corp', 41_200]], url: 'https://docs.google.com/spreadsheets/d/zzz' },
  reply: 'Done. Sent to Maya.',
};

const CATALOGUE = ['claude-sonnet-5', 'gpt-5.1-mini'];
/** Tuesday of 2026-W51; the week after is W52. */
const IN_W51 = new Date('2026-12-15T10:00:00Z');
const IN_W52 = new Date('2026-12-22T10:00:00Z');

function spyFetch(status = 204) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

interface RunOpts {
  engine?: string;
  approval?: 'granted' | 'denied' | null;
  botId?: string;
  dryRun?: boolean;
  model?: string;
  startedBy?: string | null;
  /** When it ended. */
  at?: Date;
}

function world() {
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const bot = store.bots.create({ name: 'Reports', role: '', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: PRIVATE.title });
  const run = ({ engine = 'lobstack', approval = 'granted', botId = bot.id, dryRun = false, model = 'claude-sonnet-5', startedBy = null, at = IN_W51 }: RunOpts = {}): Run => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(at.getTime() - 14_321));
    try {
      const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: botId, bodyMd: PRIVATE.reply });
      let r = store.runs.create({ messageId: msg.id, threadId: thread.id, botId, prompt: PRIVATE.prompt, initiator: 'person', dryRun, startedBy });
      const think = store.steps.create({ runId: r.id, kind: 'think', summary: 'Thinking', model });
      store.steps.complete(think.id, { tokensIn: 1053, tokensOut: 212, costUsd: 0.004321 });
      const act = store.steps.create({ runId: r.id, kind: 'tool', summary: 'google_sheets/append_rows' });
      const call = store.toolCalls.create({ stepId: act.id, runId: r.id, server: 'google_sheets', tool: 'append_rows', args: PRIVATE.toolArgs, isReadOnly: false });
      store.toolCalls.complete(call.id, { ok: true, result: PRIVATE.toolResult });
      if (approval) {
        const a = store.approvals.create({
          runId: r.id, threadId: thread.id, botId, requestId: `rq_${r.id}`, kind: 'mcp', intention: 'Add rows', target: PRIVATE.toolArgs.path,
          detail: PRIVATE.prompt, detailJson: JSON.stringify(PRIVATE.toolArgs), initiator: 'person', startedBy: null,
        });
        store.approvals.decide(a.id, approval, 'person');
      }
      r = store.runs.addUsage(r.id, { tokensIn: 1053, tokensOut: 212, tokensCached: 500, costUsd: 0.004321, route: { engine, model } });
      vi.setSystemTime(at);
      r = store.runs.finish(r.id, 'done');
      bus.emit('run.updated', { run: r });
      return r;
    } finally {
      vi.useRealTimers();
    }
  };
  /** Enough runs of one kind for a group to be sent (5 or more). */
  const runs = (n = 5, o: RunOpts = {}): Run[] => Array.from({ length: n }, () => run(o));
  return { store, bus, bot, threadId: thread.id, run, runs };
}

function service(opts: { fetch?: typeof fetch; now?: () => Date; signedIn?: boolean; file?: string | null; owner?: { name: string; shared: boolean }; gatewayCatalogue?: boolean } = {}) {
  return new NexShareService({
    file: opts.file ?? null,
    gateway: async () => (opts.signedIn === false ? null : { baseUrl: 'https://gw.example/', apiKey: 'lob_test_key' }),
    ...(opts.gatewayCatalogue ? {} : { catalogue: async () => CATALOGUE }),
    ...(opts.owner ? { owner: () => opts.owner! } : {}),
    fetch: opts.fetch,
    now: opts.now ?? (() => IN_W52),
    checkEveryMs: null,
  });
}

const posts = (f: ReturnType<typeof spyFetch>) => f.calls.filter((c) => c.init.method === 'POST');
const body = (call: { init: RequestInit }): NexFeedbackBatch => JSON.parse(String(call.init.body)) as NexFeedbackBatch;

describe('off unless the owner turns it on', () => {
  it('keeps nothing and sends nothing while off', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    w.run();
    await s.send();
    expect((await s.view()).waiting).toBe(0);
    expect(f.calls).toHaveLength(0);
  });

  it('a run that ended while it was off is never counted, even after it is turned on', async () => {
    const w = world();
    const s = service();
    s.attach(w.bus, w.store);
    w.run();
    await s.setOn(true);
    expect((await s.view()).waiting).toBe(0);
  });

  it('on a shared server only the owner can change it, and only the owner’s own runs count', async () => {
    const w = world();
    const s = service({ owner: { name: 'Dan', shared: true } });
    const asPerson = { store: w.store, bus: w.bus, nexShare: s, caller: { name: 'Maya', role: 'admin', kind: 'person' } } as unknown as RpcDeps;
    await expect(dispatch('nexShare.set', { on: true }, asPerson)).rejects.toThrow(/Only the owner/);
    await expect(dispatch('nexShare.delete', {}, asPerson)).rejects.toThrow(/Only the owner/);
    const asOwner = { ...asPerson, caller: { name: 'Dan', role: 'admin', kind: 'owner' } } as unknown as RpcDeps;
    await dispatch('nexShare.set', { on: true }, asOwner);
    s.attach(w.bus, w.store);
    w.run({ startedBy: 'Maya' });
    w.run({ startedBy: null }); // a schedule: nobody chose to share it
    expect((await s.view()).waiting).toBe(0);
    w.run({ startedBy: 'Dan' });
    expect((await s.view()).waiting).toBe(1);
  });
});

describe('only runs on Lobstack count', () => {
  it('never Copilot, your own key, another agent program, or a Dry Run', async () => {
    const w = world();
    const s = service();
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run({ engine: 'copilot' });
    w.run({ engine: 'byok' });
    w.run({ engine: 'acp:claude-code' });
    w.run({ dryRun: true });
    const outside = w.store.bots.create({ name: 'Coder', role: '', systemPrompt: '' });
    w.store.bots.update(outside.id, { runtime: 'acp:codex' });
    w.run({ botId: outside.id });
    expect((await s.view()).waiting).toBe(0);
    const run = w.run();
    w.bus.emit('run.updated', { run });
    expect((await s.view()).waiting).toBe(1);
  });
});

describe('what goes: weekly totals, nothing per run', () => {
  it('the allow-listed fields, every number a bucket, and none of the run’s words, files, tools, ids, exact figures or times', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    const runs = w.runs(6);
    await s.send();

    expect(posts(f)).toHaveLength(1);
    const [call] = posts(f);
    expect(call!.url).toBe(`https://gw.example${NEX_FEEDBACK_PATH}`);
    expect(call!.init.headers).toEqual({ Authorization: 'Bearer lob_test_key', 'content-type': 'application/json' });
    const sent = body(call!);
    expect(Object.keys(sent)).toEqual(['installId', 'rows']);
    expect(sent.rows).toHaveLength(1); // six runs, one row
    const row = sent.rows[0]!;
    expect(Object.keys(row)).toEqual(NEX_ROW_FIELDS);
    expect(row).toMatchObject({ v: 2, week: '2026-W51', jobType: 'spreadsheet', model: 'claude-sonnet-5', outcome: 'approved', runs: 5 });
    for (const k of ['runs', 'costP50', 'costP90', 'tokensP50', 'tokensP90', 'secondsP50', 'secondsP90'] as const) expect(isNexBucket(row[k]), k).toBe(true);
    // 0.004321 -> 5000 micro-dollars; 1265 tokens -> 1000; 14.321 s -> 10.
    expect([row.costP50, row.tokensP50, row.secondsP50]).toEqual([5_000, 1_000, 10]);

    const wire = String(call!.init.body);
    const needles = [
      ...runs.map((r) => r.id), w.bot.id, w.threadId, 'Maya', 'maya@example.com', 'acme', 'xlsx', '/Users', 'https://', 'sk-ant', 'SECRET',
      'lob_test_key', 'Invoice', 'Q3', 'Done.', 'google_sheets', 'append_rows', 'Add rows', '4321', '1053', '1265', '14321', '2026-12-1', 'T10:',
    ];
    for (const n of needles) expect(wire, n).not.toContain(n);
  });

  it('a model outside the Gateway catalogue goes as other, a fine-tune included', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs(3, { model: 'ft:gpt-5.1-mini:acme:custom:abc123' });
    w.runs(3, { model: 'my-private-model' });
    await s.send();
    expect(body(posts(f)[0]!).rows.map((r) => [r.model, r.runs])).toEqual([['other', 5]]);
    expect(String(posts(f)[0]!.init.body)).not.toContain('acme');
  });

  it('outcomes: turned down, no approval needed, and undone before the week goes', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs(5, { approval: 'denied' });
    w.runs(5, { approval: null });
    for (const r of w.runs(5)) s.undone(r.id);
    await s.send();
    expect(body(posts(f)[0]!).rows.map((r) => r.outcome).sort()).toEqual(['no_approval_needed', 'turned_down', 'undone']);
  });

  it('approval rules: a no from anyone is turned down; a yes counts only from a person', () => {
    expect(nexOutcome([])).toBe('no_approval_needed');
    expect(nexOutcome([{ state: 'granted', decidedBy: 'policy' }])).toBe('no_approval_needed');
    expect(nexOutcome([{ state: 'granted', decidedBy: 'person' }])).toBe('approved');
    expect(nexOutcome([{ state: 'granted', decidedBy: 'person' }, { state: 'denied', decidedBy: 'policy' }])).toBe('turned_down');
  });
});

describe('when it goes: at most once a week, ended weeks only', () => {
  it('this week’s runs wait; an ended week goes, then nothing for a week, quitting included', async () => {
    let now = IN_W51;
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn, now: () => now });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs(5, { at: IN_W51 });
    await s.maybeSend();
    await s.stop(); // quitting does not send early
    expect(posts(f)).toHaveLength(0);
    now = IN_W52; // W51 has ended
    await s.maybeSend();
    expect(posts(f)).toHaveLength(1);
    w.runs(5, { at: IN_W52 });
    now = new Date('2026-12-29T09:00:00Z'); // W52 has ended, but not a week since the last send
    await s.maybeSend();
    await s.stop();
    expect(posts(f)).toHaveLength(1);
    now = new Date(IN_W52.getTime() + SEND_EVERY_MS);
    await s.maybeSend();
    expect(posts(f)).toHaveLength(2);
  });

  it('every batch has a new install id, and it is written down before the request leaves (M1)', async () => {
    let now = IN_W52;
    const file = join(dir, 'm1.json');
    const w = world();
    let seenOnDisk: string[] = [];
    const fn = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      seenOnDisk = (JSON.parse(readFileSync(file, 'utf8')) as { sentIds: string[] }).sentIds;
      expect(seenOnDisk).toContain(JSON.parse(String(init!.body)).installId);
      throw new TypeError('network down'); // it never arrives
    }) as unknown as typeof fetch;
    const s = service({ fetch: fn, now: () => now, file });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs();
    await s.send();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(seenOnDisk).toHaveLength(1);
    // A batch that may have arrived is still covered by Stop and delete.
    const del = spyFetch();
    const again = service({ fetch: del.fn, now: () => now, file });
    expect((await again.deleteShared()).deleted).toBe(true);
    expect(JSON.parse(String(del.calls[0]!.init.body))).toEqual({ installIds: seenOnDisk });
  });

  it('two batches never share an install id, and turning off and on again starts fresh (L4)', async () => {
    let now = IN_W52;
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn, now: () => now });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs();
    await s.send();
    await s.setOn(false);
    await s.setOn(true);
    w.runs(5, { at: IN_W52 });
    now = new Date(IN_W52.getTime() + SEND_EVERY_MS);
    await s.send();
    const ids = posts(f).map((c) => body(c).installId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('a site that refuses keeps the runs for next week; signed out keeps them too', async () => {
    const w = world();
    const refused = spyFetch(404);
    const s = service({ fetch: refused.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs();
    await s.send();
    expect(posts(refused)).toHaveLength(1);
    const v = await s.view();
    expect([v.waiting, v.shared.length, v.lastSentAt]).toEqual([5, 0, null]);

    const out = spyFetch();
    const signedOut = service({ fetch: out.fn, signedIn: false });
    signedOut.attach(w.bus, w.store);
    await signedOut.setOn(true);
    w.runs();
    await signedOut.send();
    expect(out.calls).toHaveLength(0);
    expect((await signedOut.view()).signedIn).toBe(false);
  });
});

describe('round 2 of the review', () => {
  it('N1 and L-b: one batch per ISO week, its own install id, and never two weeks in one tick, quitting included', async () => {
    const w = world();
    const f = spyFetch();
    let now = new Date('2026-12-29T10:00:00Z');
    const s = service({ fetch: f.fn, now: () => now });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs(5, { at: IN_W51 });
    w.runs(5, { at: IN_W52 });
    await s.maybeSend();
    expect(posts(f)).toHaveLength(1); // the oldest week only
    await s.stop(); // quitting in the same breath: still nothing more
    now = new Date(now.getTime() + 30 * 60_000);
    await s.maybeSend();
    expect(posts(f)).toHaveLength(1);
    now = new Date(now.getTime() + 30 * 60_000); // the next tick
    await s.maybeSend();
    const batches = posts(f).map(body);
    expect(batches.map((b) => [...new Set(b.rows.map((r) => r.week))])).toEqual([['2026-W51'], ['2026-W52']]);
    expect(new Set(batches.map((b) => b.installId)).size).toBe(2);
    // Caught up: the weekly gate is back.
    w.runs(5, { at: new Date('2026-12-30T10:00:00Z') });
    now = new Date('2027-01-05T10:00:00Z'); // W53 has ended, but not a week since the last send
    await s.maybeSend();
    expect(posts(f)).toHaveLength(2);
  });

  it('small groups: fewer than 5 runs of a kind go into the week’s other group, and fewer than 5 in all are not sent', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs(4); // 4 approved spreadsheet runs: too few on their own and in other
    await s.send();
    expect(posts(f)).toHaveLength(0);
    expect((await s.view()).waiting).toBe(0); // the week is done, not carried over
    s.stop();
    const later = service({ fetch: f.fn, now: () => new Date('2026-12-29T10:00:00Z') });
    later.attach(w.bus, w.store);
    await later.setOn(true);
    w.runs(3, { at: IN_W52 });
    w.runs(2, { at: IN_W52, model: 'gpt-5.1-mini' });
    await later.send();
    expect(body(posts(f)[0]!).rows.map((r) => [r.jobType, r.model, r.runs])).toEqual([['other', 'other', 5]]);
  });

  it('N3: the catalogue is the Lobstack Gateway’s own /v1/models, asked without a key, kept for a day', async () => {
    const w = world();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).endsWith('/api/gateway/v1/models')) return Response.json({ data: [{ id: 'claude-sonnet-5' }] });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    let now = IN_W52;
    const s = service({ fetch: fn, now: () => now, gatewayCatalogue: true });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs(5);
    w.runs(5, { model: 'gpt-5.1-mini' }); // not in this catalogue
    await s.send();
    const list = calls.filter((c) => c.url.endsWith('/api/gateway/v1/models'));
    expect(list).toHaveLength(1);
    expect(list[0]!.url).toBe('https://gw.example/api/gateway/v1/models');
    expect(list[0]!.init.headers).toBeUndefined();
    expect(body(calls.find((c) => c.init.method === 'POST')!).rows.map((r) => r.model).sort()).toEqual(['claude-sonnet-5', 'other']);
    w.runs(5, { at: IN_W52 });
    now = new Date(IN_W52.getTime() + SEND_EVERY_MS);
    await s.send();
    expect(calls.filter((c) => c.url.endsWith('/api/gateway/v1/models'))).toHaveLength(2); // a week later: asked again
  });
});

describe('turning it off stops it at once', () => {
  it('aborts a send on its way and drops what was waiting', async () => {
    const w = world();
    let aborted = false;
    const hanging = vi.fn(
      (_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    ) as unknown as typeof fetch;
    const s = service({ fetch: hanging });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs();
    const sending = s.send();
    await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
    const v = await s.setOn(false);
    await sending;
    expect(aborted).toBe(true);
    expect([v.on, v.waiting, v.shared.length]).toEqual([false, 0, 0]);
    w.runs();
    expect((await s.view()).waiting).toBe(0);
  });
});

describe('see what was shared, and delete it', () => {
  it('lists exactly the rows that went, and Delete names every install id in the body, not the address', async () => {
    let now = IN_W52;
    const file = join(dir, 'share.json');
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn, now: () => now, file });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs();
    await s.send();
    w.runs(5, { at: IN_W52 });
    now = new Date(IN_W52.getTime() + SEND_EVERY_MS);
    await s.send();
    const sent = posts(f).map(body);

    const again = service({ fetch: f.fn, now: () => now, file });
    const v = await again.view();
    expect(v.shared.map((r) => r.row)).toEqual(sent.flatMap((b) => b.rows).reverse());
    expect(readFileSync(file, 'utf8')).not.toContain(PRIVATE.prompt);

    const d = await again.deleteShared();
    expect([d.deleted, d.on, d.shared.length]).toEqual([true, false, 0]);
    const deletes = f.calls.filter((c) => c.init.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(new URL(deletes[0]!.url).search).toBe('');
    expect(JSON.parse(String(deletes[0]!.init.body)).installIds.sort()).toEqual(sent.map((b) => b.installId).sort());
  });

  it('keeps the list when the site could not delete, so it can be tried again', async () => {
    const w = world();
    let status = 204;
    const f = vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch;
    const s = service({ fetch: f });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.runs();
    await s.send();
    status = 500;
    const d = await s.deleteShared();
    expect([d.deleted, d.on, d.shared.length]).toEqual([false, false, 1]);
  });
});

describe('over the protocol', () => {
  it('get, set and delete', async () => {
    const w = world();
    const deps = { store: w.store, bus: w.bus, nexShare: service() } as unknown as RpcDeps;
    expect((await dispatch('nexShare.get', {}, deps)) as MethodResults['nexShare.get']).toMatchObject({ on: false, signedIn: true, waiting: 0, shared: [] });
    expect(((await dispatch('nexShare.set', { on: true }, deps)) as MethodResults['nexShare.set']).on).toBe(true);
    expect((await dispatch('nexShare.delete', {}, deps)) as MethodResults['nexShare.delete']).toMatchObject({ on: false, deleted: true });
  });
});
