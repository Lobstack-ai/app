import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { NEX_ROW_FIELDS, type MethodResults, type NexFeedbackBatch, type Run } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { NEX_FEEDBACK_PATH, NexShareService, SEND_EVERY_MS, nexOutcome } from './nexShare.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * Help make Lobstack cheaper, on the daemon (nexShare.ts): off by default,
 * only Lobstack runs, one allow-listed row per run, sent once a day or on
 * quit, nothing private in what goes, Off stops it at once, and Delete asks
 * the site to delete every row.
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

function spyFetch(status = 204) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

interface World {
  store: Store;
  bus: EventBus;
  bot: ReturnType<Store['bots']['create']>;
  threadId: string;
  /** A finished run, on `engine`, with a sheet tool call and the private words above. */
  run(opts?: { engine?: string; approval?: 'granted' | 'denied' | null; botId?: string; dryRun?: boolean; model?: string }): Run;
}

function world(): World {
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const bot = store.bots.create({ name: 'Reports', role: '', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: PRIVATE.title });
  return {
    store,
    bus,
    bot,
    threadId: thread.id,
    run({ engine = 'lobstack', approval = 'granted', botId = bot.id, dryRun = false, model = 'claude-sonnet-5' } = {}) {
      const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: botId, bodyMd: PRIVATE.reply });
      let run = store.runs.create({ messageId: msg.id, threadId: thread.id, botId, prompt: PRIVATE.prompt, initiator: 'person', dryRun });
      const think = store.steps.create({ runId: run.id, kind: 'think', summary: 'Thinking', model });
      store.steps.complete(think.id, { tokensIn: 1000, tokensOut: 200, tokensCached: 500, costUsd: 0.0042 });
      const act = store.steps.create({ runId: run.id, kind: 'tool', summary: 'google_sheets/append_rows' });
      const call = store.toolCalls.create({ stepId: act.id, runId: run.id, server: 'google_sheets', tool: 'append_rows', args: PRIVATE.toolArgs, isReadOnly: false });
      store.toolCalls.complete(call.id, { ok: true, result: PRIVATE.toolResult });
      const reply = store.steps.create({ runId: run.id, kind: 'message', summary: PRIVATE.reply, model: 'gpt-5.1-mini' });
      store.steps.complete(reply.id, { tokensIn: 50, tokensOut: 20, costUsd: 0.0001 });
      if (approval) {
        const a = store.approvals.create({
          runId: run.id, threadId: thread.id, botId, requestId: `rq_${run.id}`, kind: 'mcp', intention: 'Add rows', target: PRIVATE.toolArgs.path,
          detail: PRIVATE.prompt, detailJson: JSON.stringify(PRIVATE.toolArgs), initiator: 'person', startedBy: null,
        });
        store.approvals.decide(a.id, approval, 'person');
      }
      run = store.runs.addUsage(run.id, { tokensIn: 1050, tokensOut: 220, tokensCached: 500, costUsd: 0.0043, route: { engine, model } });
      run = store.runs.finish(run.id, 'done');
      bus.emit('run.updated', { run });
      return run;
    },
  };
}

function service(opts: { fetch?: typeof fetch; now?: () => Date; signedIn?: boolean; file?: string | null } = {}) {
  return new NexShareService({
    file: opts.file ?? null,
    gateway: async () => (opts.signedIn === false ? null : { baseUrl: 'https://gw.example/', apiKey: 'lob_test_key' }),
    fetch: opts.fetch,
    now: opts.now,
    checkEveryMs: null,
  });
}

function body(call: { init: RequestInit }): NexFeedbackBatch {
  return JSON.parse(String(call.init.body)) as NexFeedbackBatch;
}

describe('off unless you turn it on', () => {
  it('keeps nothing and sends nothing while off', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    w.run();
    await s.send();
    expect((await s.view()).on).toBe(false);
    expect((await s.view()).waiting).toBe(0);
    expect(f.calls).toHaveLength(0);
  });

  it('a run that ended while it was off is never kept, even after it is turned on', async () => {
    const w = world();
    const s = service();
    s.attach(w.bus, w.store);
    w.run();
    await s.setOn(true);
    expect((await s.view()).waiting).toBe(0);
  });
});

describe('only runs on Lobstack count', () => {
  it('never Copilot, your own key, a Dry Run, or an agent on another agent program', async () => {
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
    w.run();
    expect((await s.view()).waiting).toBe(1);
  });

  it('one row per run, however often the run is updated', async () => {
    const w = world();
    const s = service();
    s.attach(w.bus, w.store);
    await s.setOn(true);
    const run = w.run();
    w.bus.emit('run.updated', { run });
    w.bus.emit('run.updated', { run });
    expect((await s.view()).waiting).toBe(1);
  });
});

describe('what goes', () => {
  it('exactly the allow-listed fields, and none of the run’s words, files, tools, names, emails, keys or URLs', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    const run = w.run();
    await s.send();

    expect(f.calls).toHaveLength(1);
    const [call] = f.calls;
    expect(call!.url).toBe(`https://gw.example${NEX_FEEDBACK_PATH}`);
    expect(call!.init.method).toBe('POST');
    // The key it already holds, and nothing that says which device it is.
    expect(call!.init.headers).toEqual({ Authorization: 'Bearer lob_test_key', 'content-type': 'application/json' });

    const sent = body(call!);
    expect(Object.keys(sent)).toEqual(['rows']);
    expect(sent.rows).toHaveLength(1);
    const row = sent.rows[0]!;
    expect(Object.keys(row)).toEqual(NEX_ROW_FIELDS);
    expect(row).toMatchObject({
      v: 1,
      jobType: 'spreadsheet',
      models: ['claude-sonnet-5', 'gpt-5.1-mini'],
      // Rounded to 2 significant figures (run: 1050 in, 220 out, 500 cached, $0.0043).
      tokensIn: 1100,
      tokensOut: 220,
      tokensCached: 500,
      costMicroUsd: 4300,
      outcome: 'approved',
      steps: 3,
      day: run.endedAt!.slice(0, 10),
    });
    expect(row.installId).toMatch(/^[0-9a-f]{32}$/);
    expect(row.rowId).toMatch(/^[0-9a-f]{32}$/);

    const wire = String(call!.init.body);
    const needles = [
      run.id, w.bot.id, w.threadId, 'Maya', 'maya@example.com', 'acme', 'Acme', 'xlsx', '/Users', 'https://', 'http',
      'sk-ant', 'SECRET', 'lob_test_key', 'Invoice', 'Q3', 'Done.', 'google_sheets', 'append_rows', 'Add rows', run.startedAt,
    ];
    for (const n of needles) expect(wire, n).not.toContain(n);
  });

  it('says turned down, no approval needed, and undone -- before and after it went', async () => {
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run({ approval: 'denied' });
    w.run({ approval: null });
    const undoneBefore = w.run();
    s.undone(undoneBefore.id);
    await s.send();
    expect(body(f.calls[0]!).rows.map((r) => r.outcome)).toEqual(['turned_down', 'no_approval_needed', 'undone']);

    // Undone after it went: the same row goes again, saying so, for the site to replace.
    const later = w.run();
    await s.send();
    const first = body(f.calls[1]!).rows[0]!;
    s.undone(later.id);
    await s.send();
    const again = body(f.calls[2]!).rows[0]!;
    expect(again.rowId).toBe(first.rowId);
    expect(again.outcome).toBe('undone');
    const v = await s.view();
    expect(v.shared.filter((r) => r.row.rowId === first.rowId)).toHaveLength(1);
    expect(v.shared[0]!.row.outcome).toBe('undone');
  });

  it('approval rules: a no from anyone is turned down; a yes counts only from a person', () => {
    expect(nexOutcome([])).toBe('no_approval_needed');
    expect(nexOutcome([{ state: 'granted', decidedBy: 'policy' }])).toBe('no_approval_needed');
    expect(nexOutcome([{ state: 'granted', decidedBy: 'person' }])).toBe('approved');
    expect(nexOutcome([{ state: 'granted', decidedBy: 'person' }, { state: 'denied', decidedBy: 'policy' }])).toBe('turned_down');
    expect(nexOutcome([{ state: 'expired', decidedBy: 'policy' }])).toBe('no_approval_needed');
  });
});

describe('when it goes', () => {
  it('once a day, or on quit', async () => {
    let now = new Date('2026-12-15T10:00:00Z');
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn, now: () => now });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run();
    await s.maybeSend();
    expect(f.calls).toHaveLength(0);
    expect((await s.view()).nextSendAt).toBe(new Date(now.getTime() + SEND_EVERY_MS).toISOString());
    now = new Date(now.getTime() + SEND_EVERY_MS);
    await s.maybeSend();
    expect(f.calls).toHaveLength(1);

    w.run();
    now = new Date(now.getTime() + 60_000);
    await s.maybeSend();
    expect(f.calls).toHaveLength(1);
    await s.stop(); // the app quits
    expect(f.calls).toHaveLength(2);
  });

  it('a site that refuses keeps the rows for tomorrow; signed out keeps them too', async () => {
    const w = world();
    const refused = spyFetch(404);
    const s = service({ fetch: refused.fn });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run();
    await s.send();
    expect(refused.calls).toHaveLength(1);
    const v = await s.view();
    expect(v.waiting).toBe(1);
    expect(v.shared).toHaveLength(0);
    expect(v.lastSentAt).toBeNull();

    const out = spyFetch();
    const signedOut = service({ fetch: out.fn, signedIn: false });
    signedOut.attach(w.bus, w.store);
    await signedOut.setOn(true);
    w.run();
    await signedOut.send();
    expect(out.calls).toHaveLength(0);
    expect((await signedOut.view()).waiting).toBe(1);
    expect((await signedOut.view()).signedIn).toBe(false);
  });

  it('the install id is random, not the account, and changes with the month', async () => {
    let now = new Date('2026-12-30T10:00:00Z');
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn, now: () => now });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run();
    now = new Date('2027-01-02T10:00:00Z');
    w.run();
    await s.send();
    const [dec, jan] = body(f.calls[0]!).rows;
    expect(dec!.installId).not.toBe(jan!.installId);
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
    w.run();
    const sending = s.send();
    await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
    const v = await s.setOn(false);
    await sending;
    expect(aborted).toBe(true);
    expect(v.on).toBe(false);
    expect(v.waiting).toBe(0);
    expect(v.shared).toHaveLength(0);
    // And nothing more is kept.
    w.run();
    expect((await s.view()).waiting).toBe(0);
  });
});

describe('see what was shared, and delete it', () => {
  it('lists exactly the rows that went, from the local copy, and Delete asks the site for every install id', async () => {
    let now = new Date('2026-12-30T10:00:00Z');
    const file = join(dir, 'share.json');
    const w = world();
    const f = spyFetch();
    const s = service({ fetch: f.fn, now: () => now, file });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run();
    await s.send();
    now = new Date('2027-01-02T10:00:00Z');
    w.run();
    await s.send();
    const sentRows = [...body(f.calls[0]!).rows, ...body(f.calls[1]!).rows];

    // A restart reads the same list back.
    const again = service({ fetch: f.fn, now: () => now, file });
    const v = await again.view();
    expect(v.shared.map((r) => r.row)).toEqual([...sentRows].reverse());
    // The file holds the run ids for Undo, on this computer; the rows never do.
    expect(readFileSync(file, 'utf8')).not.toContain(PRIVATE.prompt);

    const d = await again.deleteShared();
    expect(d.deleted).toBe(true);
    expect(d.on).toBe(false);
    expect(d.shared).toEqual([]);
    const deletes = f.calls.slice(2);
    expect(deletes.map((c) => c.init.method)).toEqual(['DELETE', 'DELETE']);
    expect(deletes.map((c) => new URL(c.url).searchParams.get('installId')).sort()).toEqual([...new Set(sentRows.map((r) => r.installId))].sort());
    expect(deletes.every((c) => new URL(c.url).pathname === NEX_FEEDBACK_PATH)).toBe(true);
  });

  it('keeps the list when the site could not delete, so it can be tried again', async () => {
    const w = world();
    let status = 204;
    const f = vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch;
    const s = service({ fetch: f });
    s.attach(w.bus, w.store);
    await s.setOn(true);
    w.run();
    await s.send();
    status = 500;
    const d = await s.deleteShared();
    expect(d.deleted).toBe(false);
    expect(d.on).toBe(false);
    expect(d.shared).toHaveLength(1);
  });
});

describe('over the protocol', () => {
  it('get, set and delete; changing it is the owner’s', async () => {
    const w = world();
    const s = service();
    const deps = { store: w.store, bus: w.bus, nexShare: s } as unknown as RpcDeps;
    const got = (await dispatch('nexShare.get', {}, deps)) as MethodResults['nexShare.get'];
    expect(got).toMatchObject({ on: false, signedIn: true, waiting: 0, shared: [] });
    const on = (await dispatch('nexShare.set', { on: true }, deps)) as MethodResults['nexShare.set'];
    expect(on.on).toBe(true);
    const del = (await dispatch('nexShare.delete', {}, deps)) as MethodResults['nexShare.delete'];
    expect(del).toMatchObject({ on: false, deleted: true });
  });
});
