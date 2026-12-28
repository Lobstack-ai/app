import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { checkoutDetailText, checkoutTarget, DEFAULT_MEMORY_BUDGET_CHARS, DEFAULT_MODEL_POLICY, nowIso } from '@harness/core';
import { applyPragmas, currentVersion, migrate, MIGRATIONS } from './schema.js';
import { makeBotRepo } from './repos/bots.js';
import { toBot, toChannel, toRoutine } from './rows.js';
import { openStore } from './store.js';
import type { Store } from './types.js';

function freshStore(): Store {
  return openStore({ file: ':memory:', workspaceName: 'Test Workspace' });
}

function makeBot(store: Store, name = 'Ada') {
  return store.bots.create({
    name,
    role: 'handles inbound triage',
    systemPrompt: 'Be useful.',
  });
}

/** bot -> dm channel -> thread -> human message -> bot message -> run */
function startRun(store: Store, botId: string, botName = 'Ada') {
  const channel = store.channels.dmFor(botId, botName);
  const thread = store.threads.create({ channelId: channel.id, botId, title: 'Refund request' });
  store.messages.create({
    threadId: thread.id,
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Please refund order 42.',
  });
  const reply = store.messages.create({
    threadId: thread.id,
    authorKind: 'bot',
    authorId: botId,
    bodyMd: '',
  });
  const run = store.runs.create({
    messageId: reply.id,
    threadId: thread.id,
    botId,
    prompt: 'Please refund order 42.', initiator: 'person'
  });
  return { channel, thread, reply, run };
}

describe('migrations', () => {
  it('applies once and is a no-op on reopen', () => {
    const db = new Database(':memory:');
    applyPragmas(db);

    const latest = MIGRATIONS[MIGRATIONS.length - 1]!.version;
    expect(currentVersion(db)).toBe(0);
    expect(migrate(db)).toEqual(MIGRATIONS.map((m) => m.version));
    expect(currentVersion(db)).toBe(latest);

    // Reopening the same database must not re-run anything.
    expect(migrate(db)).toEqual([]);
    const applied = db
      .prepare('SELECT COUNT(*) AS n FROM schema_migrations')
      .get() as { n: number };
    expect(applied.n).toBe(MIGRATIONS.length);

    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    for (const t of [
      'workspace', 'bot', 'channel', 'thread', 'message', 'run',
      'step', 'tool_call', 'approval', 'connector', 'routine', 'artifact',
    ]) {
      expect(tables).toContain(t);
    }
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
  });

  it('seeds exactly one workspace and no bots', () => {
    const store = freshStore();
    expect(store.workspace.get().name).toBe('Test Workspace');
    expect(store.workspace.get().knowledgeMd).toBe('');
    expect(store.workspace.get().id.startsWith('ws_')).toBe(true);
    expect(store.bots.list()).toHaveLength(0);
    expect(store.channels.list()).toHaveLength(0);
    store.close();
  });
});

describe('bots and channels', () => {
  it('creates a DM channel once and returns the same one on a second call', () => {
    const store = freshStore();
    const bot = makeBot(store);
    expect(bot.modelPolicy).toEqual(DEFAULT_MODEL_POLICY);
    expect(bot.approvalPolicy).toBe('ask_on_write');

    const first = store.channels.dmFor(bot.id, bot.name);
    const second = store.channels.dmFor(bot.id, bot.name);

    expect(second.id).toBe(first.id);
    expect(first.kind).toBe('dm');
    expect(first.memberBotIds).toEqual([bot.id]);
    expect(store.channels.list()).toHaveLength(1);

    // A different bot gets its own DM.
    const other = makeBot(store, 'Bo');
    expect(store.channels.dmFor(other.id, other.name).id).not.toBe(first.id);
    expect(store.channels.list()).toHaveLength(2);
    store.close();
  });

  it('appends to the profile in SQL and requires a real id', () => {
    const store = freshStore();
    const bot = makeBot(store);
    store.bots.appendProfile(bot.id, 'Prefers terse answers.');
    const after = store.bots.appendProfile(bot.id, 'Signs off as "A".');
    expect(after.profileMd).toBe('Prefers terse answers.\nSigns off as "A".');

    store.bots.archive(bot.id);
    expect(store.bots.list()).toHaveLength(0);
    expect(store.bots.list({ includeArchived: true })).toHaveLength(1);
    expect(() => store.bots.require('bot_nope')).toThrow(/bot not found: bot_nope/);
    store.close();
  });
});

describe('thread lifecycle', () => {
  it('carries a run from queued to done and rolls up step usage', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, reply, run } = startRun(store, bot.id, bot.name);

    expect(run.status).toBe('queued');
    store.runs.setStatus(run.id, 'running');
    store.threads.setRuntimeSession(thread.id, 'session-1');
    expect(store.threads.withRuntimeSessions().map((t) => t.id)).toEqual([thread.id]);

    // Two steps, each with a tool call, each rolled up into the run.
    const usages = [
      { tokensIn: 1200, tokensOut: 300, tokensCached: 800, costUsd: 0.0042, latencyMs: 910 },
      { tokensIn: 640, tokensOut: 120, tokensCached: 0, costUsd: 0.0019, latencyMs: 430 },
    ];
    const tools = [
      { server: 'github', tool: 'list_issues', isReadOnly: true },
      { server: 'gmail', tool: 'send_message', isReadOnly: false },
    ];

    usages.forEach((usage, i) => {
      const spec = tools[i]!;
      const step = store.steps.create({
        runId: run.id,
        kind: 'tool',
        summary: `calling ${spec.tool}`,
        model: 'claude-sonnet-5',
      });
      expect(step.ordinal).toBe(i);

      const call = store.toolCalls.create({
        stepId: step.id,
        runId: run.id,
        server: spec.server,
        tool: spec.tool,
        args: { id: i },
        isReadOnly: spec.isReadOnly,
        // What checking the arguments took (migration 56); absent means right first time.
        ...(i === 1 ? { argCheck: 'retried' as const } : {}),
      });
      expect(JSON.parse(call.argsJson)).toEqual({ id: i });
      expect(call.ok).toBeNull();
      expect(store.toolCalls.get(call.id)?.argCheck).toBe(i === 1 ? 'retried' : undefined);

      const done = store.toolCalls.complete(call.id, { ok: true, result: { n: i } });
      expect(done.ok).toBe(true);
      expect(JSON.parse(done.resultJson ?? 'null')).toEqual({ n: i });
      expect(store.toolCalls.findByStep(step.id)?.id).toBe(call.id);

      store.steps.complete(step.id, { ...usage, summary: `called ${spec.tool}` });
      store.runs.addUsage(run.id, usage);
      // As the orchestrator does: every request also goes in the ledger.
      store.usage.record({
        source: 'turn',
        botId: bot.id,
        runId: run.id,
        stepId: step.id,
        model: 'claude-sonnet-5',
        ...usage,
        costBasis: 'estimated',
      });
    });

    // An approval interrupts the run, then the human grants it.
    store.runs.setStatus(run.id, 'awaiting_approval');
    const approval = store.approvals.create({
      initiator: 'person',
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'req-1',
      kind: 'mcp',
      intention: 'Send an email to 1 recipient',
      target: 'gmail/send_message',
      detail: 'to: customer@example.com',
      detailJson: JSON.stringify({ to: ['customer@example.com'] }),
    });
    expect(approval.state).toBe('pending');
    expect(store.approvals.listPending().map((a) => a.id)).toEqual([approval.id]);
    expect(store.approvals.findByRequestId('req-1')?.id).toBe(approval.id);
    expect(store.approvals.listByThread(thread.id)).toHaveLength(1);

    const decided = store.approvals.decide(approval.id, 'granted', 'person', 'gmail/send_message');
    expect(decided.state).toBe('granted');
    expect(decided.decidedAt).not.toBeNull();
    expect(store.approvals.listPending()).toHaveLength(0);

    store.messages.appendBody(reply.id, 'Refunded ');
    const streamed = store.messages.appendBody(reply.id, 'order 42.');
    expect(streamed.bodyMd).toBe('Refunded order 42.');

    store.steps.create({ runId: run.id, kind: 'message', summary: 'replied' });
    const finished = store.runs.finish(run.id, 'done');

    expect(finished.status).toBe('done');
    expect(finished.endedAt).not.toBeNull();
    expect(finished.error).toBeNull();

    const steps = store.steps.listByRun(run.id);
    expect(steps.map((s) => s.ordinal)).toEqual([0, 1, 2]);
    const sum = (pick: (u: (typeof usages)[number]) => number) =>
      steps.reduce((acc, s, i) => acc + (i < usages.length ? pick(usages[i]!) : 0), 0);
    const stepTotal = {
      tokensIn: steps.reduce((a, s) => a + s.tokensIn, 0),
      tokensOut: steps.reduce((a, s) => a + s.tokensOut, 0),
      tokensCached: steps.reduce((a, s) => a + s.tokensCached, 0),
      costUsd: steps.reduce((a, s) => a + s.costUsd, 0),
    };
    expect(stepTotal.tokensIn).toBe(sum((u) => u.tokensIn));
    expect(finished.tokensIn).toBe(stepTotal.tokensIn);
    expect(finished.tokensOut).toBe(stepTotal.tokensOut);
    expect(finished.tokensCached).toBe(stepTotal.tokensCached);
    expect(finished.costUsd).toBeCloseTo(stepTotal.costUsd, 10);

    expect(store.messages.listByThread(thread.id)).toHaveLength(2);
    expect(store.runs.listByThread(thread.id).map((r) => r.id)).toEqual([run.id]);
    expect(store.runs.active()).toHaveLength(0);

    const summary = store.spendSummary();
    expect(summary.workspaceId).toBe(store.workspace.get().id);
    expect(summary.totalUsd).toBeCloseTo(stepTotal.costUsd, 10);
    expect(summary.byBot).toEqual([
      {
        botId: bot.id,
        botName: bot.name,
        usd: expect.closeTo(stepTotal.costUsd, 10),
        runs: 1,
        requests: usages.length,
        sideUsd: 0,
      },
    ]);
    expect(summary.requests).toBe(usages.length);
    expect(summary.basis).toEqual({ metered: 0, estimated: usages.length, unpriced: 0, local: 0 });
    expect(summary.byModel).toHaveLength(1);
    expect(summary.byModel[0]?.model).toBe('claude-sonnet-5');
    expect(summary.byModel[0]?.tokensIn).toBe(stepTotal.tokensIn);
    expect(summary.byModel[0]?.tokensCached).toBe(stepTotal.tokensCached);
    expect(summary.byModel[0]?.usd).toBeCloseTo(stepTotal.costUsd, 5);
    store.close();
  });

  it('records artifacts against a run and its thread', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);
    store.artifacts.create({
      runId: run.id,
      kind: 'file',
      title: 'refund.csv',
      uri: '/tmp/refund.csv',
      meta: { rows: 3 },
    });
    expect(store.artifacts.listByRun(run.id)).toHaveLength(1);
    expect(store.artifacts.listByThread(thread.id)[0]?.title).toBe('refund.csv');
    expect(JSON.parse(store.artifacts.listByRun(run.id)[0]?.metaJson ?? '{}')).toEqual({ rows: 3 });
    store.close();
  });

  /*
   * THE INVARIANT THE WHOLE TWO-TABLE DESIGN EXISTS FOR.
   *
   * `attachment` is model input and stays `image | text`. `artifact` is a file
   * for a human and takes any media type. The alternative -- one table with a
   * `binary` kind -- would have turned every filter over `AttachmentKind` into
   * a place binary could leak into a prompt, and it only takes one of them to
   * be wrong once.
   *
   * This is that design expressed as a test rather than as a comment: a bot
   * posting a PDF produces an artifact row and NO attachment row, so there is
   * no code path by which those bytes become tokens.
   */
  it('a posted PDF is an artifact and never an attachment', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);
    const message = store.messages.listByThread(thread.id)[0];
    expect(message).toBeTruthy();

    store.artifacts.create({
      runId: run.id,
      messageId: message!.id,
      kind: 'file',
      title: 'Q3 numbers',
      name: 'q3-report.pdf',
      mediaType: 'application/pdf',
      bytes: 482_000,
      sha256: 'a'.repeat(64),
    });

    const artifacts = store.artifacts.listByMessage(message!.id);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.mediaType).toBe('application/pdf');
    expect(artifacts[0]?.name).toBe('q3-report.pdf');

    /* The assertion I would not ship this feature without. */
    const attachments = store.attachments.listByThread(thread.id);
    expect(attachments.some((a) => a.mediaType === 'application/pdf')).toBe(false);
    expect(attachments).toHaveLength(0);
    store.close();
  });

  it('counts blob references across BOTH tables', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);
    const message = store.messages.listByThread(thread.id)[0]!;
    const sha = 'b'.repeat(64);

    store.artifacts.create({
      runId: run.id,
      messageId: message.id,
      kind: 'file',
      title: '',
      name: 'chart.png',
      mediaType: 'image/png',
      bytes: 1000,
      sha256: sha,
    });
    store.attachments.create({
      messageId: message.id,
      kind: 'image',
      name: 'chart.png',
      mediaType: 'image/png',
      bytes: 1000,
      sha256: sha,
    });

    /*
     * The two tables share one content-addressed directory, so a sweep that
     * counts only its own table and deletes takes the other feature's files
     * with it. Nothing sweeps today, which is exactly why this exists now --
     * the person who writes the first sweep will reach for a per-table count.
     */
    expect(store.artifacts.referenceCount(sha)).toBe(1);
    expect(store.attachments.referenceCount(sha)).toBe(1);
    expect(store.blobReferences(sha)).toBe(2);
    store.close();
  });

  it('applies V14 on a fresh database and on one already at 13', () => {
    const dir = mkdtempSync(join(tmpdir(), 'v14-'));
    const file = join(dir, 'w.db');
    const db = new Database(file);
    applyPragmas(db);
    /* Stop at 13, then let the runner carry it forward -- the upgrade path a
       real install takes, which a fresh-database test never exercises. */
    for (const m of MIGRATIONS.filter((x) => x.version <= 13)) m.up(db);
    /* Creates schema_migrations as a side effect, which is how the real
       runner bootstraps it too. */
    currentVersion(db);
    db.exec(
      "INSERT INTO schema_migrations (version, name, applied_at) " +
        MIGRATIONS.filter((x) => x.version <= 13)
          .map((x) => `SELECT ${x.version}, '${x.name}', '${nowIso()}'`)
          .join(' UNION ALL '),
    );
    expect(currentVersion(db)).toBe(13);
    expect(migrate(db)).toContain(14);
    const latest = MIGRATIONS[MIGRATIONS.length - 1]!.version;
    expect(currentVersion(db)).toBe(latest);
    /* Idempotent: running it again is a no-op, not an error. */
    expect(migrate(db)).toEqual([]);
    expect(currentVersion(db)).toBe(latest);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /*
   * V15: a connector row from before the check outcome existed must read as
   * "never checked" -- null, not a guessed verdict -- and a check written now
   * must come back out through the mapper (lessons.md: a mapper is not a
   * migration, and a column can typecheck and store nothing).
   */
  it('applies V15 to a database at 14, and existing connectors read as never checked', () => {
    const dir = mkdtempSync(join(tmpdir(), 'v15-'));
    const file = join(dir, 'w.db');
    const db = new Database(file);
    applyPragmas(db);
    for (const m of MIGRATIONS.filter((x) => x.version <= 14)) m.up(db);
    currentVersion(db);
    db.exec(
      'INSERT INTO schema_migrations (version, name, applied_at) ' +
        MIGRATIONS.filter((x) => x.version <= 14)
          .map((x) => `SELECT ${x.version}, '${x.name}', '${nowIso()}'`)
          .join(' UNION ALL '),
    );
    db.exec(
      `INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('ws_old', 'Old', '${nowIso()}', '${nowIso()}')`,
    );
    db.exec(
      `INSERT INTO connector (id, workspace_id, kind, label, transport, status, status_message, created_at)
       VALUES ('con_old', 'ws_old', 'github', 'GitHub', 'stdio', 'ready', 'Set up. Not contacted yet.', '${nowIso()}')`,
    );
    expect(migrate(db)).toContain(15);
    const row = db.prepare('SELECT check_outcome, checked_at FROM connector WHERE id = ?').get('con_old');
    expect(row).toEqual({ check_outcome: null, checked_at: null });
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('presence', () => {
  it('is needs_you with a pending approval and working with a live run', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);

    expect(store.presence()[0]?.state).toBe('idle');

    store.runs.setStatus(run.id, 'running');
    const working = store.presence()[0];
    expect(working?.state).toBe('working');
    expect(working?.activeRuns).toBe(1);
    expect(working?.pendingApprovals).toBe(0);

    store.approvals.create({
      initiator: 'person',
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'req-presence',
      kind: 'write',
      intention: 'Write a file',
      target: 'fs/write',
      detail: 'refund.csv',
      detailJson: null,
    });
    const blocked = store.presence()[0];
    expect(blocked?.state).toBe('needs_you');
    expect(blocked?.pendingApprovals).toBe(1);
    store.close();
  });

  it('is stuck after the most recent run failed, and reports budget pause', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { run } = startRun(store, bot.id, bot.name);

    store.runs.setStatus(run.id, 'running');
    store.runs.addUsage(run.id, { tokensIn: 10, tokensOut: 5, tokensCached: 0, costUsd: 2.5 });
    store.runs.finish(run.id, 'failed', 'connector timed out');

    const failed = store.presence()[0];
    expect(failed?.state).toBe('stuck');
    expect(failed?.activeRuns).toBe(0);
    expect(failed?.spendMtdUsd).toBeCloseTo(2.5, 10);
    expect(failed?.budgetPaused).toBe(false);
    expect(store.runs.require(run.id).error).toBe('connector timed out');

    store.bots.update(bot.id, { budgetUsd: 1 });
    expect(store.presence()[0]?.budgetPaused).toBe(true);

    // Archived bots drop out of the rail entirely.
    store.bots.archive(bot.id);
    expect(store.presence()).toHaveLength(0);
    store.close();
  });
});

describe('presence: money paid counts against the limit', () => {
  it('adds a checkout fill a person said yes to, and pauses at the limit', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);
    const card = store.approvals.create({
      initiator: 'person',
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'req-pay',
      kind: 'payment',
      intention: 'Pay the AWS invoice',
      target: checkoutTarget('card', 'crd_1'),
      detail: checkoutDetailText({ merchant: 'aws.amazon.com', page: 'https://aws.amazon.com/pay', platform: null, statedAmount: '$412.00', pageAmount: '$412.00', method: 'Visa ending 4242', needsCvc: false }),
      detailJson: null,
    });
    expect(store.presence()[0]?.paidMtdUsd).toBe(0);
    store.approvals.decide(card.id, 'granted', 'person', null, 'Ana', null);
    expect(store.presence()[0]?.paidMtdUsd).toBeCloseTo(412, 6);
    expect(store.presence()[0]?.spendMtdUsd).toBe(0);
    store.bots.update(bot.id, { budgetUsd: 400 });
    expect(store.presence()[0]?.budgetPaused).toBe(true);
    store.close();
  });

  it('a card turned down pays nothing', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);
    const card = store.approvals.create({
      initiator: 'person',
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'req-pay-no',
      kind: 'payment',
      intention: 'Pay',
      target: checkoutTarget('card', 'crd_1'),
      detail: checkoutDetailText({ merchant: 'x.example', page: 'https://x.example/pay', platform: null, statedAmount: '$9.00', pageAmount: null, method: 'Visa ending 4242', needsCvc: false }),
      detailJson: null,
    });
    store.approvals.decide(card.id, 'denied', 'person', null, 'Ana', null);
    expect(store.presence()[0]?.paidMtdUsd).toBe(0);
    store.close();
  });
});

describe('standing yeses: folder uses and putting one back', () => {
  it('counts a read against the closest folder, and restores one as it was', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const wide = store.folderGrants.allow(bot.id, '/Users/ana/Desktop');
    const narrow = store.folderGrants.allow(bot.id, '/Users/ana/Desktop/Q3');
    expect(store.folderGrants.use(bot.id, '/Users/ana/Desktop/Q3/plan.docx')?.id).toBe(narrow.id);
    expect(store.folderGrants.use(bot.id, '/Users/ana/Desktop/notes.txt')?.id).toBe(wide.id);
    expect(store.folderGrants.use(bot.id, '/Users/ana/Documents/x')).toBeUndefined();
    const before = store.folderGrants.list(bot.id).find((g) => g.id === narrow.id)!;
    expect(before.uses).toBe(1);
    store.folderGrants.revoke(narrow.id);
    const back = store.folderGrants.restore(before);
    expect(back).toEqual(before);
    store.close();
  });

  it('puts back an earned permission only after a person took it back', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const g = store.grants.create({ botId: bot.id, fingerprint: 'shell:builtin:pnpm test', actionClass: 'other', label: 'Run `pnpm test`', attendedOnly: true });
    store.grants.revoke(g.id, 'failed');
    expect(store.grants.unrevoke(g.id)).toBeUndefined();
    const h = store.grants.create({ botId: bot.id, fingerprint: 'shell:builtin:pnpm lint', actionClass: 'other', label: 'Run `pnpm lint`', attendedOnly: true });
    store.grants.use(h.id);
    store.grants.revoke(h.id, 'revoked');
    expect(store.grants.unrevoke(h.id)).toMatchObject({ id: h.id, revokedAt: null, uses: 1 });
    store.close();
  });
});

describe('approvals and tool names', () => {
  it('remembers only rules granted for that bot', () => {
    const store = freshStore();
    const ada = makeBot(store, 'Ada');
    const bo = makeBot(store, 'Bo');
    const a = startRun(store, ada.id, 'Ada');
    const b = startRun(store, bo.id, 'Bo');

    const mk = (
      botId: string,
      ctx: ReturnType<typeof startRun>,
      requestId: string,
      target: string,
    ) =>
      store.approvals.create({
      initiator: 'person',
        runId: ctx.run.id,
        threadId: ctx.thread.id,
        botId,
        requestId,
        kind: 'mcp',
        intention: `use ${target}`,
        target,
        detail: '',
        detailJson: null,
      });

    store.approvals.decide(mk(ada.id, a, 'r1', 'gmail/send_message').id, 'granted', 'person', 'gmail/*');
    store.approvals.decide(mk(ada.id, a, 'r2', 'shell/rm').id, 'denied', 'person', 'shell/*');
    // Granted, but with no "always allow" rule attached.
    store.approvals.decide(mk(ada.id, a, 'r3', 'github/list_issues').id, 'granted', 'person');
    store.approvals.decide(mk(bo.id, b, 'r4', 'stripe/refund').id, 'granted', 'person', 'stripe/*');
    mk(ada.id, a, 'r5', 'fs/write'); // still pending

    expect(store.approvals.rememberedRules(ada.id)).toEqual(new Set(['gmail/*']));
    expect(store.approvals.rememberedRules(bo.id)).toEqual(new Set(['stripe/*']));
    expect(store.approvals.rememberedRules('bot_unknown').size).toBe(0);
    expect(store.approvals.countPendingByBot().get(ada.id)).toBe(1);
    expect(store.approvals.countPendingByBot().has(bo.id)).toBe(false);
    store.close();
  });

  it('returns distinct server/tool names for a thread', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);
    const other = startRun(store, bot.id, bot.name);

    const call = (runId: string, server: string, tool: string) => {
      const step = store.steps.create({ runId, kind: 'tool', summary: tool });
      store.toolCalls.create({ stepId: step.id, runId, server, tool, args: {}, isReadOnly: true });
    };

    call(run.id, 'github', 'list_issues');
    call(run.id, 'github', 'list_issues'); // duplicate
    call(run.id, 'gmail', 'send_message');
    call(other.run.id, 'stripe', 'refund'); // different thread

    expect(store.toolCalls.toolNamesForThread(thread.id)).toEqual([
      'github/list_issues',
      'gmail/send_message',
    ]);
    expect(store.toolCalls.listByRun(run.id)).toHaveLength(3);

    // ...which is exactly what a routine allowlist is distilled from.
    const routine = store.routines.create({
      botId: bot.id,
      name: 'Daily triage',
      instructionMd: 'Triage new issues.',
      toolAllowlist: store.toolCalls.toolNamesForThread(thread.id),
      sourceThreadId: thread.id,
      scheduleCron: '0 9 * * 1-5',
    });
    expect(routine.toolAllowlist).toEqual(['github/list_issues', 'gmail/send_message']);
    expect(store.routines.scheduled().map((r) => r.id)).toEqual([routine.id]);
    expect(store.routines.update(routine.id, { enabled: false }).enabled).toBe(false);
    expect(store.routines.scheduled()).toHaveLength(0);
    store.close();
  });
});

describe('decided approvals audit trail', () => {
  /** Real elapsed time, so `decided_at` genuinely differs between decisions. */
  function tick(ms = 2): void {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      /* spin */
    }
  }

  function ask(store: Store, ctx: ReturnType<typeof startRun>, botId: string, requestId: string) {
    return store.approvals.create({
      initiator: 'person',
      runId: ctx.run.id,
      threadId: ctx.thread.id,
      botId,
      requestId,
      kind: 'mcp',
      intention: `do ${requestId}`,
      target: `server/${requestId}`,
      detail: '',
      detailJson: null,
    });
  }

  it('returns an empty list on a store with nothing decided', () => {
    const store = freshStore();
    expect(store.approvals.listDecided()).toEqual([]);
    const bot = makeBot(store);
    const ctx = startRun(store, bot.id, bot.name);
    ask(store, ctx, bot.id, 'still-pending');
    expect(store.approvals.listDecided()).toEqual([]);
    store.close();
  });

  it('orders every decided state newest first and leaves pending out', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const ctx = startRun(store, bot.id, bot.name);

    const granted = ask(store, ctx, bot.id, 'r-granted');
    const denied = ask(store, ctx, bot.id, 'r-denied');
    const expired = ask(store, ctx, bot.id, 'r-expired');
    const pending = ask(store, ctx, bot.id, 'r-pending');

    store.approvals.decide(granted.id, 'granted', 'person', 'server/r-granted');
    tick();
    store.approvals.decide(denied.id, 'denied', 'person');
    tick();
    store.approvals.decide(expired.id, 'expired', 'person');

    const decided = store.approvals.listDecided();
    expect(decided.map((a) => a.id)).toEqual([expired.id, denied.id, granted.id]);
    expect(decided.map((a) => a.state)).toEqual(['expired', 'denied', 'granted']);
    expect(decided.every((a) => a.decidedAt !== null)).toBe(true);
    expect(decided.map((a) => a.id)).not.toContain(pending.id);

    // The trail carries the rule that was remembered, not just the verdict.
    expect(decided[2]?.rememberRule).toBe('server/r-granted');
    expect(decided[1]?.rememberRule).toBeNull();

    // Pending and decided are complementary views of the same table.
    expect(store.approvals.listPending().map((a) => a.id)).toEqual([pending.id]);
    store.close();
  });

  it('keeps insertion order for same-millisecond decisions', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const ctx = startRun(store, bot.id, bot.name);

    // Decide batches until one lands wholly inside a single millisecond, so the
    // assertion below is genuinely exercising the rowid tie-break rather than
    // the timestamp. In-memory decides take microseconds, so this is the first
    // attempt in practice; the bound just stops a pathological machine hanging.
    let batch: string[] = [];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const decided = ['a', 'b', 'c'].map(
        (n) => store.approvals.decide(ask(store, ctx, bot.id, `same-${attempt}-${n}`).id, 'granted', 'person'),
      );
      batch = decided.map((a) => a.id);
      if (new Set(decided.map((a) => a.decidedAt)).size === 1) break;
    }

    const newest = store.approvals.listDecided(3);
    expect(new Set(newest.map((a) => a.decidedAt)).size).toBe(1);
    expect(newest.map((a) => a.id)).toEqual([...batch].reverse());
    store.close();
  });

  it('defaults to 50 and clamps the limit at both ends', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const ctx = startRun(store, bot.id, bot.name);

    const total = 505;
    store.tx(() => {
      for (let i = 0; i < total; i += 1) {
        store.approvals.decide(ask(store, ctx, bot.id, `bulk-${i}`).id, 'granted', 'person');
      }
    });

    expect(store.approvals.listDecided()).toHaveLength(50);
    expect(store.approvals.listDecided(3)).toHaveLength(3);
    expect(store.approvals.listDecided(500)).toHaveLength(500);

    // Above the cap and below the floor, the store decides, not the caller.
    expect(store.approvals.listDecided(10_000)).toHaveLength(500);
    expect(store.approvals.listDecided(0)).toHaveLength(1);
    expect(store.approvals.listDecided(-7)).toHaveLength(1);
    expect(store.approvals.listDecided(Number.NaN)).toHaveLength(50);

    // Newest first, whatever the limit.
    const [newest] = store.approvals.listDecided(1);
    expect(newest?.requestId).toBe(`bulk-${total - 1}`);
    expect(store.approvals.listDecided(3).map((a) => a.requestId)).toEqual([
      `bulk-${total - 1}`,
      `bulk-${total - 2}`,
      `bulk-${total - 3}`,
    ]);
    store.close();
  });
});

describe('patch updates round-trip every field the type admits', () => {
  // `Required<...>` on the patch parameter is the point of these three tests:
  // when a field is added to the domain, the object literal below stops
  // compiling until the test covers it, and the assertion then proves the
  // implementation actually writes it. A hand-listed UPDATE that quietly drops
  // a column is invisible to the type system otherwise.

  it('writes every patchable bot field', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const connector = store.connectors.create({
      kind: 'github',
      label: 'GitHub',
      transport: 'stdio',
      config: {},
    });
    const repo = store.repos.create({
      name: 'app',
      remoteUrl: 'https://github.com/acme/app',
      defaultBranch: 'main',
    });

    const patch: Required<Parameters<Store['bots']['update']>[1]> = {
      access: { mail: 'read', calendar: 'save', files: 'read', web: 'none', money: 'none', send: 'none', code: 'read' },
      paused: true,
      name: 'Ada Reborn',
      role: 'handles refunds',
      systemPrompt: 'Be terse.',
      profileMd: 'Remembers the refund policy.',
      modelPolicy: { primary: 'claude-opus-5', light: 'gpt-5.6-luna', heavy: 'gpt-5.5' },
      // A real repo, never null: null is also what an UPDATE that forgets the
      // column reads back, so `repoId: null` here passed for as long as the
      // binding was being dropped (every coding bot shipped without its repo).
      repoId: repo.id,
      // Non-null for the same reason repoId is: null is what a dropped column reads back.
      avatar: 'stock:fox',
      // And again: null is "use the workspace's client", the column's default.
      billTo: 'Globex',
      // Not 'deliberate' or null: both are what a dropped column reads back as.
      thinkingDefault: 'deep',
      // Not the defaults (on, $0.05): a dropped column reads those back.
      learningEnabled: false,
      learningBudgetUsd: 0.2,
      autonomyEnabled: false,
      // Not null: null is what a dropped column reads back (migration 49).
      routing: { preset: 'best', constraints: { companies: ['anthropic'], maxCallUsd: 0.05 } },
      // Not empty: an empty list is what a dropped column reads back (migration 48).
      approvalRules: [{ id: 'r1', kind: 'mcp', server: 'github', tool: 'create_issue', decision: 'allow' }],
      toolsOff: ['github/delete_repository'],
      // Not null: null is what a dropped column reads back (migration 60).
      runtime: 'acp:claude-code',
      connectorIds: [connector.id],
      skillIds: [],
      approvalPolicy: 'ask_always',
      budgetUsd: 12.5,
      archived: true,
    };

    const returned = store.bots.update(bot.id, patch);
    const reread = store.bots.require(bot.id);

    expect(reread).toEqual(returned);
    expect(reread).toEqual({
      ...patch,
      id: bot.id,
      workspaceId: bot.workspaceId,
      createdAt: bot.createdAt,
      updatedAt: reread.updatedAt,
    });
    // Identity and creation time are not patchable, and the mtime moves on its own.
    expect(reread.updatedAt >= bot.updatedAt).toBe(true);

    // And unbinding is a write too.
    expect(store.bots.update(bot.id, { repoId: null }).repoId).toBeNull();
    expect(store.bots.require(bot.id).repoId).toBeNull();
    store.close();
  });

  it('writes every patchable routine field, including a move to another bot', () => {
    const store = freshStore();
    const ada = makeBot(store, 'Ada');
    const bo = makeBot(store, 'Bo');
    const thread = startRun(store, bo.id, 'Bo').thread;

    const routine = store.routines.create({
      botId: ada.id,
      name: 'Daily triage',
      instructionMd: 'Triage new issues.',
      toolAllowlist: ['github/list_issues'],
    });
    expect(routine.botId).toBe(ada.id);

    const patch: Required<Parameters<Store['routines']['update']>[1]> = {
      botId: bo.id,
      name: 'Nightly triage',
      instructionMd: 'Triage overnight issues.',
      toolAllowlist: ['github/list_issues', 'gmail/send_message'],
      sourceThreadId: thread.id,
      scheduleCron: '0 2 * * *',
      enabled: false,
      lastRunAt: '2026-09-01T02:00:00.000Z',
      nextRunAt: '2026-09-02T02:00:00.000Z',
      timezone: 'America/Chicago',
      postChannelId: thread.channelId,
      catchUp: 'skip',
      steps: [
        {
          id: 'st_1',
          title: 'Read the issues',
          instructionMd: 'List the new issues.',
          botId: bo.id,
          toolAllowlist: ['github/list_issues'],
          approval: 'ask_always',
          onlyIf: 'There are new issues',
          forEach: null,
        },
      ],
    };

    const returned = store.routines.update(routine.id, patch);
    const reread = store.routines.require(routine.id);

    // The bug this test exists for: `{ botId }` used to compile and be dropped.
    expect(returned.botId).toBe(bo.id);
    expect(reread.botId).toBe(bo.id);
    expect(reread).toEqual(returned);
    expect(reread).toEqual({ ...patch, id: routine.id, createdAt: routine.createdAt });
    expect(store.routines.list().map((r) => r.botId)).toEqual([bo.id]);
    // Not patchable, and so not editable through this door.
    expect(reread.createdAt).toBe(routine.createdAt);

    // A partial patch still leaves the rest alone.
    const renamed = store.routines.update(routine.id, { name: 'Renamed' });
    expect(renamed).toEqual({
      ...patch,
      id: routine.id,
      createdAt: routine.createdAt,
      name: 'Renamed',
    });
    store.close();
  });

  it('writes every patchable workspace field', () => {
    const store = freshStore();
    const before = store.workspace.get();

    const patch: Required<Parameters<Store['workspace']['update']>[0]> = {
      name: 'Renamed Workspace',
      knowledgeMd: '# Facts\n\nWe refund within 30 days.',
      memoryBudgetChars: 12_000,
      logo: 'data:image/png;base64,iVBORw0KGgo=',
      // Not null: null is the column's default, and would read back the same
      // from an UPDATE that forgot it.
      billTo: 'Acme Corp',
      historyRetentionDays: 90,
      astacRunsDays: null,
      // Not false: false is the default.
      routeWithModel: true,
      labsDesktop: true,
      labsPayments: true,
      desktopApps: ['Notes'],
      // Not true: true is the default.
      labsLearning: false,
      labsLearningImprovements: false,
      labsLearningAutonomy: false,
      // Not null: null is the column's default (migration 49).
      modelRouting: { fallback: ['claude-haiku-4-5'], overLimit: 'refuse' },
    };

    const returned = store.workspace.update(patch);
    const reread = store.workspace.get();

    expect(reread).toEqual(returned);
    expect(reread).toEqual({
      ...patch,
      id: before.id,
      createdAt: before.createdAt,
      updatedAt: reread.updatedAt,
    });
    expect(reread.updatedAt >= before.updatedAt).toBe(true);
    // null is "remove the logo", not "leave it alone".
    expect(store.workspace.update({ logo: null }).logo).toBeNull();
    expect(store.workspace.update({ name: 'Again' }).logo).toBeNull();

    // A partial patch leaves the other field alone.
    expect(store.workspace.update({ name: 'Third Name' }).knowledgeMd).toBe(patch.knowledgeMd);
    store.close();
  });

  /* The column default and core's constant are the same number written twice;
     a fresh workspace must read as the default, not as zero, or every note is
     cut on the first turn after upgrading. */
  it('gives a fresh workspace the default memory budget', () => {
    const store = freshStore();
    expect(store.workspace.get().memoryBudgetChars).toBe(DEFAULT_MEMORY_BUDGET_CHARS);
    store.close();
  });
});

describe('connectors', () => {
  it('round-trips config and status', () => {
    const store = freshStore();
    const connector = store.connectors.create({
      kind: 'github',
      label: 'GitHub',
      transport: 'stdio',
      config: { command: 'npx', args: ['-y', 'server-github'] },
      credentialRef: 'keychain://github',
    });
    expect(connector.status).toBe('unconfigured');
    expect(JSON.parse(connector.configJson)).toEqual({
      command: 'npx',
      args: ['-y', 'server-github'],
    });
    expect(store.connectors.setStatus(connector.id, 'error', 'no token').statusMessage).toBe(
      'no token',
    );
    expect(connector.checkOutcome).toBeNull();
    expect(connector.checkedAt).toBeNull();
    const checked = store.connectors.recordCheck(connector.id, {
      status: 'error',
      message: 'GitHub refused the credentials (HTTP 401).',
      outcome: 'auth_failed',
      checkedAt: '2026-09-27T10:00:00.000Z',
    });
    // Read back through the mapper, not just the value returned.
    expect(store.connectors.require(connector.id)).toMatchObject({
      status: 'error',
      statusMessage: 'GitHub refused the credentials (HTTP 401).',
      checkOutcome: 'auth_failed',
      checkedAt: '2026-09-27T10:00:00.000Z',
    });
    expect(checked.checkOutcome).toBe('auth_failed');
    store.connectors.remove(connector.id);
    expect(store.connectors.list()).toHaveLength(0);
    expect(() => store.connectors.require(connector.id)).toThrow(/connector not found/);
    store.close();
  });
});

describe('skills', () => {
  it('re-adding the same slug replaces it and keeps the id', () => {
    // The natural act is re-pasting: a skill gets a new version upstream and
    // you copy it again. If that produced a second row, both would land in the
    // prompt, and every bot that had the old one bound would still be on it.
    const store = freshStore();
    const first = store.skills.upsert({
      slug: 'refunds',
      title: 'Refunds',
      description: 'when a refund is asked for',
      body: 'v1 body',
      version: '1.0.0',
      author: 'lobstack',
      license: 'MIT',
      category: 'support',
      tags: ['refunds'],
      source: 'paste',
    });
    expect(first.replaced).toBe(false);

    const second = store.skills.upsert({
      slug: 'refunds',
      title: 'Refunds',
      description: 'when a refund is asked for',
      body: 'v2 body',
      version: '2.0.0',
      author: 'lobstack',
      license: 'MIT',
      category: 'support',
      tags: ['refunds'],
      source: 'paste',
    });
    expect(second.replaced).toBe(true);
    expect(second.skill.id).toBe(first.skill.id);
    expect(second.skill.body).toBe('v2 body');
    expect(store.skills.list()).toHaveLength(1);
    store.close();
  });

  it('keeps a bot bound across a replacement', () => {
    const store = freshStore();
    const { skill } = store.skills.upsert({
      slug: 'refunds',
      title: 'Refunds',
      description: '',
      body: 'v1',
      version: '',
      author: '',
      license: '',
      category: '',
      tags: [],
      source: 'paste',
    });
    const bot = makeBot(store);
    store.bots.update(bot.id, { skillIds: [skill.id] });

    store.skills.upsert({
      slug: 'refunds',
      title: 'Refunds',
      description: '',
      body: 'v2',
      version: '',
      author: '',
      license: '',
      category: '',
      tags: [],
      source: 'paste',
    });

    expect(store.bots.require(bot.id).skillIds).toEqual([skill.id]);
    store.close();
  });

  it('round-trips tags and source, and removes cleanly', () => {
    const store = freshStore();
    const { skill } = store.skills.upsert({
      slug: 'dropped',
      title: 'Dropped',
      description: 'd',
      body: 'b',
      version: '',
      author: '',
      license: '',
      category: '',
      tags: ['a', 'b'],
      source: 'folder',
      sourcePath: 'dropped/SKILL.md',
    });
    expect(skill.tags).toEqual(['a', 'b']);
    expect(skill.source).toBe('folder');
    expect(skill.sourcePath).toBe('dropped/SKILL.md');
    expect(store.skills.bySlug('dropped')?.id).toBe(skill.id);

    store.skills.remove(skill.id);
    expect(store.skills.list()).toHaveLength(0);
    expect(() => store.skills.require(skill.id)).toThrow(/skill not found/);
    store.close();
  });
});

describe('transactions', () => {
  it('rolls back every write in a failed transaction', () => {
    const store = freshStore();
    const bot = makeBot(store);
    expect(() =>
      store.tx(() => {
        store.channels.dmFor(bot.id, bot.name);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(store.channels.list()).toHaveLength(0);

    const value = store.tx(() => store.channels.dmFor(bot.id, bot.name).id);
    expect(store.channels.list().map((c) => c.id)).toEqual([value]);
    store.close();
  });
});

describe('migration v2 -- approval.detail_json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('applies to a database created at v1 without losing rows', () => {
    const file = join(dir, 'v1-upgrade.sqlite');

    // A database as it exists on a developer's disk before v2 shipped.
    const v1Only = MIGRATIONS.filter((m) => m.version <= 1);
    const old = new Database(file);
    applyPragmas(old);
    expect(migrate(old, v1Only)).toEqual([1]);
    const now = nowIso();
    old
      .prepare(
        `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
         VALUES ('ws_v1', 'Legacy', '', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        // A v1 row, written against the v1 schema -- which still had `avatar`.
        `INSERT INTO bot (id, workspace_id, name, avatar, role, system_prompt, profile_md,
                          model_policy, connector_ids, approval_policy, budget_usd, archived,
                          created_at, updated_at)
         VALUES ('bot_v1', 'ws_v1', 'Legacy', 'LE', '', '', '', '{}', '[]', 'auto', 0, 0, ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, created_at)
         VALUES ('ch_v1', 'ws_v1', 'dm', 'Legacy', '["bot_v1"]', ?)`,
      )
      .run(now);
    old
      .prepare(
        `INSERT INTO thread (id, channel_id, title, runtime_session_id, bot_id, status,
                             created_at, last_active_at)
         VALUES ('th_v1', 'ch_v1', 'Old thread', NULL, 'bot_v1', 'open', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO message (id, thread_id, author_kind, author_id, body_md, handoff_from_bot_id, created_at)
         VALUES ('msg_v1', 'th_v1', 'bot', 'bot_v1', 'hi', NULL, ?)`,
      )
      .run(now);
    old
      .prepare(
        `INSERT INTO run (id, message_id, thread_id, bot_id, status, prompt, error,
                          tokens_in, tokens_out, tokens_cached, cost_usd, started_at, ended_at, routine_id)
         VALUES ('run_v1', 'msg_v1', 'th_v1', 'bot_v1', 'done', 'do it', NULL, 0, 0, 0, 0, ?, ?, NULL)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO approval (id, run_id, thread_id, bot_id, request_id, kind, intention, target,
                               detail, state, remember_rule, decided_at, created_at)
         VALUES ('apr_v1', 'run_v1', 'th_v1', 'bot_v1', 'req-legacy', 'shell', 'Run a command',
                 'ls -la', 'ls -la', 'granted', 'shell/ls', ?, ?)`,
      )
      .run(now, now);
    old.close();

    // Reopening through openStore runs every pending migration, not just the
    // one this test is named after -- so this asserts "caught up", not "2".
    const store = openStore({ file });
    expect(currentVersion(new Database(file))).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);

    const upgraded = store.approvals.require('apr_v1');
    expect(upgraded.detail).toBe('ls -la');
    expect(upgraded.detailJson).toBeNull();
    expect(upgraded.state).toBe('granted');
    expect(store.approvals.rememberedRules('bot_v1')).toEqual(new Set(['shell/ls']));
    expect(store.workspace.get().name).toBe('Legacy');
    expect(store.messages.listByThread('th_v1')).toHaveLength(1);

    /*
     * A message written before v7 has neither of the dispatch columns, and
     * must read back as "nothing recorded" rather than as a half-filled
     * refusal. The client renders a notice with a `refusal` as a refusal row,
     * so a row that invented one would put an empty heading naming no bot into
     * somebody's thread.
     */
    const legacy = store.messages.get('msg_v1')!;
    expect(legacy.askedBotId).toBeNull();
    expect(legacy.refusal).toBeNull();

    // And both are writable on the upgraded database.
    const asked = store.messages.create({
      threadId: 'th_v1',
      authorKind: 'bot',
      authorId: 'bot_v1',
      bodyMd: '**@Legacy** have a look',
      askedBotId: 'bot_v1',
    });
    expect(store.messages.get(asked.id)!.askedBotId).toBe('bot_v1');
    const refused = store.messages.create({
      threadId: 'th_v1',
      authorKind: 'system',
      authorId: 'system',
      bodyMd: 'Too many at once.',
      refusal: { reason: 'fanout', botId: 'bot_v1' },
    });
    expect(store.messages.get(refused.id)!.refusal).toEqual({
      reason: 'fanout',
      botId: 'bot_v1',
    });

    // The new column is writable on the upgraded database.
    const fresh = store.approvals.create({
      initiator: 'person',
      runId: 'run_v1',
      threadId: 'th_v1',
      botId: 'bot_v1',
      requestId: 'req-upgraded',
      kind: 'mcp',
      intention: 'Refund an order',
      target: 'stripe/refund',
      detail: 'order 42, $19.00',
      detailJson: JSON.stringify({ order: 42, amountUsd: 19 }),
    });
    expect(JSON.parse(fresh.detailJson ?? 'null')).toEqual({ order: 42, amountUsd: 19 });
    store.close();

    // ...and survives another close/reopen without re-running the migration.
    const reopened = openStore({ file });
    expect(reopened.approvals.require(fresh.id).detailJson).toBe(fresh.detailJson);
    const versions = new Database(file)
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as Array<{ version: number }>;
    // Every migration recorded exactly once. Pinning the list rather than the
    // number, so adding one later fails here only if it re-ran.
    expect(versions.map((v) => v.version)).toEqual(MIGRATIONS.map((m) => m.version));
    reopened.close();
  });

  it('round-trips detailJson including null', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id, bot.name);

    const structured = store.approvals.create({
      initiator: 'person',
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'req-structured',
      kind: 'mcp',
      intention: 'Send an email',
      target: 'gmail/send_message',
      detail: 'to: a@example.com, b@example.com',
      detailJson: JSON.stringify({ to: ['a@example.com', 'b@example.com'] }),
    });
    const bare = store.approvals.create({
      initiator: 'person',
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'req-bare',
      kind: 'shell',
      intention: 'Run a command',
      target: 'shell',
      detail: 'rm -rf build',
      detailJson: null,
    });

    expect(store.approvals.require(structured.id).detailJson).toBe(structured.detailJson);
    expect(JSON.parse(store.approvals.require(structured.id).detailJson ?? 'null')).toEqual({
      to: ['a@example.com', 'b@example.com'],
    });
    expect(store.approvals.require(bare.id).detailJson).toBeNull();
    expect(store.approvals.findByRequestId('req-bare')?.detailJson).toBeNull();

    // A decision leaves the structured detail alone.
    expect(store.approvals.decide(structured.id, 'granted', 'person').detailJson).toBe(
      structured.detailJson,
    );
    expect(store.approvals.listByThread(thread.id).map((a) => a.detailJson)).toEqual([
      structured.detailJson,
      null,
    ]);
    store.close();
  });
});

describe('thread-wide step and tool call reads', () => {
  it('returns every run in order and nothing from another thread', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const first = startRun(store, bot.id, bot.name);

    // A second run in the same thread, and a third in a different thread.
    const second = store.runs.create({
      messageId: first.reply.id,
      threadId: first.thread.id,
      botId: bot.id,
      prompt: 'and again', initiator: 'person'
    });
    const elsewhere = startRun(store, bot.id, bot.name);

    const addStep = (runId: string, summary: string, tool?: string) => {
      const step = store.steps.create({ runId, kind: tool ? 'tool' : 'think', summary });
      if (tool) {
        store.toolCalls.create({
          stepId: step.id,
          runId,
          server: 'github',
          tool,
          args: { summary },
          isReadOnly: true,
        });
      }
      return step;
    };

    addStep(first.run.id, 'a0', 'list_issues');
    addStep(first.run.id, 'a1');
    addStep(first.run.id, 'a2', 'create_issue');
    addStep(second.id, 'b0', 'add_comment');
    addStep(second.id, 'b1');
    addStep(elsewhere.run.id, 'z0', 'close_issue');

    const steps = store.steps.listByThread(first.thread.id);
    expect(steps.map((s) => s.summary)).toEqual(['a0', 'a1', 'a2', 'b0', 'b1']);
    expect(steps.map((s) => s.ordinal)).toEqual([0, 1, 2, 0, 1]);
    expect(steps.map((s) => s.runId)).toEqual([
      first.run.id,
      first.run.id,
      first.run.id,
      second.id,
      second.id,
    ]);
    // Same content as the per-run reads, without the N+1.
    expect(steps).toEqual([
      ...store.steps.listByRun(first.run.id),
      ...store.steps.listByRun(second.id),
    ]);

    const calls = store.toolCalls.listByThread(first.thread.id);
    expect(calls.map((c) => c.tool)).toEqual(['list_issues', 'create_issue', 'add_comment']);
    expect(calls.map((c) => c.runId)).toEqual([first.run.id, first.run.id, second.id]);
    expect(calls.every((c) => c.server === 'github')).toBe(true);

    // The other thread keeps its own, and only its own.
    expect(store.steps.listByThread(elsewhere.thread.id).map((s) => s.summary)).toEqual(['z0']);
    expect(store.toolCalls.listByThread(elsewhere.thread.id).map((c) => c.tool)).toEqual([
      'close_issue',
    ]);
    expect(store.steps.listByThread('th_missing')).toEqual([]);
    expect(store.toolCalls.listByThread('th_missing')).toEqual([]);
    store.close();
  });
});

describe('corrupt JSON columns', () => {
  it('does not throw on read and falls back to sane defaults', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db);

    const now = nowIso();
    db.prepare(
      `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
       VALUES ('ws_x', 'W', '', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md,
                        model_policy, connector_ids, approval_policy, budget_usd, archived,
                        created_at, updated_at)
       VALUES ('bot_x', 'ws_x', 'Corrupt', '', '', '',
               '{"primary": ', 'not json at all', 'gibberish', 0, 0, ?, ?)`,
    ).run(now, now);

    const bots = makeBotRepo(db, 'ws_x');
    const bot = bots.require('bot_x');
    expect(bot.connectorIds).toEqual([]);
    expect(bot.modelPolicy).toEqual(DEFAULT_MODEL_POLICY);
    expect(bot.approvalPolicy).toBe('ask_on_write');
    db.close();

    // The mappers themselves are total: garbage in, defaults out, never a throw.
    expect(
      toChannel({
        id: 'ch_x',
        workspace_id: 'ws_x',
        kind: 'nonsense',
        name: 'x',
        member_bot_ids: '[1, "bot_ok", null]',
        created_at: now,
        archived: 0,
      }).memberBotIds,
    ).toEqual(['bot_ok']);
    expect(
      toRoutine({
        id: 'rtn_x',
        bot_id: 'bot_x',
        name: 'x',
        instruction_md: '',
        tool_allowlist: '<<<truncated',
        source_thread_id: null,
        schedule_cron: null,
        enabled: 1,
        last_run_at: null,
        next_run_at: null,
        created_at: now,
      }).toolAllowlist,
    ).toEqual([]);
    expect(
      toBot({
        id: 'bot_y',
        workspace_id: 'ws_x',
        repo_id: null,
        avatar: null,
        bill_to: null,
        name: 'Y',
        role: '',
        system_prompt: '',
        profile_md: '',
        model_policy: '{"primary":"gpt-5.4"}',
        connector_ids: '{}',
        skill_ids: '[]',
        approval_policy: 'auto',
        budget_usd: 0,
        archived: 0,
        created_at: now,
        updated_at: now,
      }).modelPolicy,
    ).toEqual({ primary: 'gpt-5.4', light: DEFAULT_MODEL_POLICY.light });
  });
});

describe('migration v4 -- the savings baseline on a step', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-v4-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips the baseline, and keeps null distinct from zero', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { run } = startRun(store, bot.id, bot.name);

    // A Gateway step where the caller named the model they did not get.
    const named = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call' });
    const savedNamed = store.steps.complete(named.id, {
      tokensIn: 1_000,
      tokensOut: 100,
      costUsd: 0.0421,
      savingsUsd: 0.0184,
      baselineModel: 'claude-opus-5',
      baselineReason: 'named',
      baselineCostUsd: 0.0605,
      latencyMs: 900,
    });
    expect(savedNamed.savingsUsd).toBe(0.0184);
    expect(savedNamed.baselineReason).toBe('named');
    expect(savedNamed.baselineModel).toBe('claude-opus-5');
    expect(savedNamed.baselineCostUsd).toBe(0.0605);

    // And one on `auto`, measured against the plan's ceiling. Same columns, and
    // the reason is the only thing that stops the two reading alike.
    const ceiling = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call' });
    store.steps.complete(ceiling.id, {
      costUsd: 0.03,
      savingsUsd: 0.0902,
      baselineModel: 'gpt-5.5',
      baselineReason: 'plan_ceiling',
      baselineCostUsd: 0.1323,
      latencyMs: 700,
    });

    // A Copilot step: cost but no baseline. NULL, not zero -- a saving of
    // nothing and an engine that reports none are different facts.
    const noBaseline = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call' });
    const savedPlain = store.steps.complete(noBaseline.id, { costUsd: 0.01, latencyMs: 300 });
    expect(savedPlain.savingsUsd).toBeNull();
    expect(savedPlain.baselineReason).toBeNull();
    expect(savedPlain.baselineModel).toBeNull();
    expect(savedPlain.baselineCostUsd).toBeNull();

    // Survives the read path, not just the RETURNING clause.
    const reread = store.steps.listByRun(run.id);
    expect(reread.map((s) => s.baselineReason)).toEqual(['named', 'plan_ceiling', null]);

    // Grouped for the Spend view, never summed into one figure.
    const savings = store.steps.savingsByBaseline('1970-01-01T00:00:00.000Z');
    expect(savings).toEqual([
      { baselineReason: 'plan_ceiling', baselineModel: 'gpt-5.5', savingsUsd: 0.0902 },
      { baselineReason: 'named', baselineModel: 'claude-opus-5', savingsUsd: 0.0184 },
    ]);
    expect(store.spendSummary().savings).toEqual(savings);
    store.close();
  });

  it('adds the columns to a database that predates them, without losing steps', () => {
    const file = join(dir, 'v3-upgrade.sqlite');

    // A database as it exists on disk before v4 shipped: the step table has no
    // baseline columns and there are already rows in it.
    const beforeV4 = MIGRATIONS.filter((m) => m.version <= 3);
    const old = new Database(file);
    applyPragmas(old);
    expect(migrate(old, beforeV4)).toEqual([1, 2, 3]);
    const now = nowIso();
    old
      .prepare(
        `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
         VALUES ('ws_v3', 'Legacy', '', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md,
                          model_policy, connector_ids, approval_policy, budget_usd, archived,
                          created_at, updated_at)
         VALUES ('bot_v3', 'ws_v3', 'Legacy', '', '', '', '{}', '[]', 'auto', 0, 0, ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, created_at)
         VALUES ('ch_v3', 'ws_v3', 'dm', 'Legacy', '["bot_v3"]', ?)`,
      )
      .run(now);
    old
      .prepare(
        `INSERT INTO thread (id, channel_id, title, runtime_session_id, bot_id, status,
                             created_at, last_active_at)
         VALUES ('th_v3', 'ch_v3', 'Old thread', NULL, 'bot_v3', 'open', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO message (id, thread_id, author_kind, author_id, body_md, handoff_from_bot_id, created_at)
         VALUES ('msg_v3', 'th_v3', 'bot', 'bot_v3', 'hi', NULL, ?)`,
      )
      .run(now);
    old
      .prepare(
        `INSERT INTO run (id, message_id, thread_id, bot_id, status, prompt, error,
                          tokens_in, tokens_out, tokens_cached, cost_usd, started_at, ended_at, routine_id)
         VALUES ('run_v3', 'msg_v3', 'th_v3', 'bot_v3', 'done', 'do it', NULL, 0, 0, 0, 0.05, ?, ?, NULL)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO step (id, run_id, ordinal, kind, summary, model,
                           tokens_in, tokens_out, tokens_cached, cost_usd, latency_ms, created_at)
         VALUES ('stp_v3', 'run_v3', 0, 'think', 'Model call', 'claude-sonnet-5',
                 1000, 100, 0, 0.05, 900, ?)`,
      )
      .run(now);
    old.close();

    const store = openStore({ file });
    expect(currentVersion(new Database(file))).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);

    // The old step is intact, and reads as an engine that reported no baseline
    // rather than as a step that saved nothing.
    const legacy = store.steps.get('stp_v3');
    expect(legacy?.costUsd).toBe(0.05);
    expect(legacy?.savingsUsd).toBeNull();
    expect(legacy?.baselineReason).toBeNull();
    expect(store.steps.savingsByBaseline('1970-01-01T00:00:00.000Z')).toEqual([]);

    // The new columns are writable on the upgraded database.
    const fresh = store.steps.create({ runId: 'run_v3', kind: 'think', summary: 'Model call' });
    const written = store.steps.complete(fresh.id, {
      costUsd: 0.01,
      savingsUsd: 0.02,
      baselineModel: 'gpt-5.5',
      baselineReason: 'plan_ceiling',
      baselineCostUsd: 0.03,
    });
    expect(written.baselineReason).toBe('plan_ceiling');
    store.close();

    const reopened = openStore({ file });
    expect(reopened.steps.get(fresh.id)?.baselineModel).toBe('gpt-5.5');
    const versions = new Database(file)
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as Array<{ version: number }>;
    expect(versions.map((v) => v.version)).toEqual(MIGRATIONS.map((m) => m.version));
    reopened.close();
  });
});

describe('migration v5 -- skills', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-v5-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('upgrades a v4 database without losing a bot, and defaults skill_ids to empty', () => {
    // Everyone already running the app has a v4 database, and v5 adds a NOT NULL
    // column to `bot`. An ALTER that forgot the default would fail on any
    // database with a row in it -- which is every database in the field.
    const file = join(dir, 'v4-upgrade.sqlite');
    const now = nowIso();

    const v4Only = MIGRATIONS.filter((m) => m.version <= 4);
    const old = new Database(file);
    applyPragmas(old);
    expect(migrate(old, v4Only)).toEqual([1, 2, 3, 4]);

    old
      .prepare(
        `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
         VALUES ('ws_v4', 'Legacy', '', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md,
                          model_policy, connector_ids, approval_policy, budget_usd, archived,
                          created_at, updated_at)
         VALUES ('bot_v4', 'ws_v4', 'Legacy', '', '', '', '{}', '[]', 'auto', 0, 0, ?, ?)`,
      )
      .run(now, now);
    old.close();

    const store = openStore({ file });
    const bot = store.bots.require('bot_v4');
    expect(bot.name).toBe('Legacy');
    // The column is new, so a bot that predates it has no skills rather than
    // an undefined that would blow up the prompt composer on the next run.
    expect(bot.skillIds).toEqual([]);

    const { skill } = store.skills.upsert({
      slug: 'refunds',
      title: 'Refunds',
      description: 'when a refund is asked for',
      body: 'Ask for the order id.',
      version: '',
      author: '',
      license: '',
      category: '',
      tags: [],
      source: 'paste',
    });
    expect(store.bots.update('bot_v4', { skillIds: [skill.id] }).skillIds).toEqual([skill.id]);
    store.close();

    const reopened = openStore({ file });
    expect(reopened.bots.require('bot_v4').skillIds).toEqual([skill.id]);
    expect(reopened.skills.list()).toHaveLength(1);
    const versions = new Database(file)
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as Array<{ version: number }>;
    expect(versions.map((v) => v.version)).toEqual(MIGRATIONS.map((m) => m.version));
    reopened.close();
  });

  it('enforces one skill per slug in the database, not just in the repo', () => {
    // upsert-by-slug is only meaningful if the database agrees. Without the
    // unique index it is a convention, and the next writer to insert directly
    // gets two rows with the same name that both land in the prompt.
    const file = join(dir, 'unique-slug.sqlite');
    const store = openStore({ file });
    const workspaceId = store.workspace.get().id;
    store.skills.upsert({
      slug: 'dupe', title: 'A', description: '', body: 'a',
      version: '', author: '', license: '', category: '', tags: [], source: 'paste',
    });
    store.close();

    const raw = new Database(file);
    const now = nowIso();
    expect(() =>
      raw
        .prepare(
          `INSERT INTO skill (id, workspace_id, slug, title, description, body, version,
                              author, license, category, tags_json, source, source_path,
                              created_at, updated_at)
           VALUES ('skl_x', ?, 'dupe', 'B', '', 'b', '', '', '', '', '[]', 'paste', NULL, ?, ?)`,
        )
        .run(workspaceId, now, now),
    ).toThrow(/UNIQUE/i);
    raw.close();
  });
});

describe('migration v13 -- the skill offer a thread can decline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-v13-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('upgrades a v12 database and leaves existing threads unasked', () => {
    /*
     * Every thread in the field predates the column. Nullable with no default
     * is deliberate: null reads as "not asked, or asked and not answered",
     * which is exactly right for a thread that existed before the question
     * did. A NOT NULL DEFAULT would have had to invent an answer for it.
     */
    const file = join(dir, 'v12-upgrade.sqlite');
    const now = nowIso();

    const v12Only = MIGRATIONS.filter((m) => m.version <= 12);
    const old = new Database(file);
    applyPragmas(old);
    migrate(old, v12Only);

    old
      .prepare(
        `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
         VALUES ('ws_v12', 'Legacy', '', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md,
                          model_policy, connector_ids, approval_policy, budget_usd, archived,
                          created_at, updated_at)
         VALUES ('bot_v12', 'ws_v12', 'Legacy', '', '', '', '{}', '[]', 'auto', 0, 0, ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, created_at)
         VALUES ('ch_v12', 'ws_v12', 'dm', 'Legacy', '["bot_v12"]', ?)`,
      )
      .run(now);
    old
      .prepare(
        `INSERT INTO thread (id, channel_id, title, runtime_session_id, bot_id, status,
                             created_at, last_active_at)
         VALUES ('th_v12', 'ch_v12', 'Old work', NULL, 'bot_v12', 'open', ?, ?)`,
      )
      .run(now, now);
    old.close();

    const store = openStore({ file });
    expect(store.threads.require('th_v12').skillHintDismissedAt).toBeNull();

    const dismissed = store.threads.dismissSkillHint('th_v12');
    expect(dismissed.skillHintDismissedAt).toBeTruthy();
    store.close();

    // The whole point of the column is that saying no survives a restart.
    const reopened = openStore({ file });
    expect(reopened.threads.require('th_v12').skillHintDismissedAt).toBeTruthy();
    reopened.close();
  });
});

describe('migration v22 -- bot.avatar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function atV21(file: string): Database.Database {
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 21));
    const now = nowIso();
    db.prepare(
      `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws_a', 'A', '', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md, model_policy,
                        connector_ids, approval_policy, budget_usd, archived, created_at, updated_at)
       VALUES ('bot_a', 'ws_a', 'Ada', '', '', '', '{}', '[]', 'ask_on_write', 0, 0, ?, ?)`,
    ).run(now, now);
    return db;
  }

  it('adds the column, and an existing bot keeps its generated mark', () => {
    const db = atV21(join(dir, 'fresh.sqlite'));
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 22))).toEqual([22]);
    const row = db.prepare('SELECT avatar FROM bot WHERE id = ?').get('bot_a') as { avatar: string | null };
    expect(row.avatar).toBeNull();
    db.close();
  });

  /* v3's drop was best-effort. Where it failed, the old column still holds
     monograms, which are not avatars and must not be rendered as one. */
  it('clears a v1 monogram column that v3 could not drop, instead of failing', () => {
    const db = atV21(join(dir, 'undropped.sqlite'));
    db.exec(`ALTER TABLE bot ADD COLUMN avatar TEXT; UPDATE bot SET avatar = 'AB';`);
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 22))).toEqual([22]);
    const row = db.prepare('SELECT avatar FROM bot WHERE id = ?').get('bot_a') as { avatar: string | null };
    expect(row.avatar).toBeNull();
    db.close();
  });
});

describe('migration v23 -- workspace.logo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('adds an empty logo to an existing workspace', () => {
    const file = join(dir, 'v22.sqlite');
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 22));
    const now = nowIso();
    db.prepare(
      `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws_a', 'A', '', ?, ?)`,
    ).run(now, now);
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 23))).toEqual([23]);
    const row = db.prepare('SELECT logo FROM workspace WHERE id = ?').get('ws_a') as { logo: string | null };
    expect(row.logo).toBeNull();
    db.close();
  });
});

describe('migration v24 -- the default workspace follows the app to "Lobstack"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function atV23(file: string, names: string[]): Database.Database {
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 23));
    const now = nowIso();
    names.forEach((name, i) =>
      db
        .prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES (?, ?, '', ?, ?)`)
        .run(`ws_${i}`, name, now, now),
    );
    return db;
  }

  const names = (db: Database.Database) =>
    (db.prepare('SELECT name FROM workspace ORDER BY id').all() as Array<{ name: string }>).map((r) => r.name);

  it('renames the default the app seeded, "Lob Bot", to "Lobstack"', () => {
    const db = atV23(join(dir, 'default.sqlite'), ['Lob Bot']);
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 24))).toEqual([24]);
    expect(names(db)).toEqual(['Lobstack']);
    db.close();
  });

  it('leaves every other name alone, near-misses included', () => {
    const db = atV23(join(dir, 'custom.sqlite'), ['Marketing', 'lob bot', 'Lob Bot 2', ' Lob Bot', 'Workspace']);
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 24))).toEqual([24]);
    expect(names(db)).toEqual(['Marketing', 'lob bot', 'Lob Bot 2', ' Lob Bot', 'Workspace']);
    db.close();
  });
});

describe('migration v25 -- who started a run, who decided, who connected', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-v25-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('adds the columns to a database at 24, and older rows read as nobody recorded', () => {
    const file = join(dir, 'v24.sqlite');
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 24));
    db.close();

    // Opening the store carries it from 24 to 25. Rows written without a name
    // -- which is every row a single-user install writes -- read as null.
    const before = openStore({ file, workspaceName: 'Test' });
    const bot = makeBot(before);
    const { run } = startRun(before, bot.id);
    const approval = before.approvals.create({
      runId: run.id,
      threadId: run.threadId,
      botId: bot.id,
      requestId: 'r1',
      kind: 'write',
      intention: 'Write notes.md',
      target: 'notes.md',
      detail: '',
      detailJson: null,
      initiator: 'person',
    });
    const connector = before.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {} });
    expect(before.runs.require(run.id).startedBy).toBeNull();
    expect(before.approvals.require(approval.id).startedBy).toBeNull();
    expect(before.approvals.require(approval.id).decidedByName).toBeNull();
    expect(before.connectors.require(connector.id).addedBy).toBeNull();
    before.close();

    const cols = (table: string) =>
      (new Database(file).prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
    expect(cols('run')).toContain('started_by');
    expect(cols('approval')).toEqual(expect.arrayContaining(['started_by', 'decided_by_name']));
    expect(cols('connector')).toContain('added_by');
  });

  it('round-trips the names through the store', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const channel = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 't' });
    const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    const run = store.runs.create({
      messageId: reply.id,
      threadId: thread.id,
      botId: bot.id,
      prompt: 'p',
      initiator: 'person',
      startedBy: 'Maaz',
    });
    expect(store.runs.require(run.id).startedBy).toBe('Maaz');

    const approval = store.approvals.create({
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      requestId: 'r2',
      kind: 'write',
      intention: 'Write notes.md',
      target: 'notes.md',
      detail: '',
      detailJson: null,
      initiator: 'person',
      startedBy: 'Maaz',
    });
    expect(approval.startedBy).toBe('Maaz');
    const decided = store.approvals.decide(approval.id, 'granted', 'person', null, 'Maaz');
    expect(decided.decidedByName).toBe('Maaz');
    expect(store.approvals.require(approval.id).decidedByName).toBe('Maaz');
    // The policy deciding records no name.
    const policy = store.approvals.create({ ...approval, requestId: 'r3' });
    expect(store.approvals.decide(policy.id, 'denied', 'policy').decidedByName).toBeNull();

    const connector = store.connectors.create({
      kind: 'github',
      label: 'GitHub',
      transport: 'stdio',
      config: {},
      addedBy: 'Ana',
    });
    expect(store.connectors.require(connector.id).addedBy).toBe('Ana');
    // A label change leaves who connected it alone; a new sign-in replaces it.
    expect(store.connectors.update(connector.id, { label: 'GH' }).addedBy).toBe('Ana');
    expect(store.connectors.update(connector.id, { addedBy: 'Maaz' }).addedBy).toBe('Maaz');
    store.close();
  });
});

describe('migration v26 -- where an answer came from', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-store-v26-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('adds decided_via to a database at 25; older answers read as from this computer', () => {
    const file = join(dir, 'v25.sqlite');
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 25));
    db.close();

    const store = openStore({ file, workspaceName: 'Test' });
    const bot = makeBot(store);
    const { run } = startRun(store, bot.id);
    const make = (requestId: string) =>
      store.approvals.create({
        runId: run.id,
        threadId: run.threadId,
        botId: bot.id,
        requestId,
        kind: 'shell',
        intention: 'Run the tests',
        target: 'pnpm test',
        detail: '',
        detailJson: null,
        initiator: 'person',
      });
    const desk = make('r1');
    const phone = make('r2');
    expect(store.approvals.decide(desk.id, 'granted', 'person').decidedVia).toBeNull();
    const fromPhone = store.approvals.decide(phone.id, 'denied', 'person', null, null, { kind: 'phone', label: 'iPhone · Safari' });
    expect(fromPhone.decidedVia).toBe('phone');
    expect(fromPhone.decidedViaLabel).toBe('iPhone · Safari');
    expect(store.approvals.require(phone.id).decidedViaLabel).toBe('iPhone · Safari');
    expect(store.approvals.require(desk.id).decidedViaLabel).toBeNull();
    const tg = make('r3');
    store.approvals.decide(tg.id, 'granted', 'person', null, null, { kind: 'telegram', label: 'Telegram' });
    expect(store.approvals.require(tg.id)).toMatchObject({ decidedVia: 'telegram', decidedViaLabel: 'Telegram' });
    store.close();
  });
});

describe('approval.irreversible (v55)', () => {
  it('keeps what the daemon decided, and null for unknown', () => {
    const store = freshStore();
    const bot = makeBot(store);
    const { thread, run } = startRun(store, bot.id);
    const base = {
      initiator: 'person' as const,
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      kind: 'mcp' as const,
      intention: 'Send',
      target: 'gmail/send_message',
      detail: '',
      detailJson: null,
    };
    const yes = store.approvals.create({ ...base, requestId: 'r-yes', irreversible: true });
    const no = store.approvals.create({ ...base, requestId: 'r-no', irreversible: false });
    const unknown = store.approvals.create({ ...base, requestId: 'r-old' });
    expect(store.approvals.require(yes.id).irreversible).toBe(true);
    expect(store.approvals.require(no.id).irreversible).toBe(false);
    // A row with no answer (as every row before v55) stays unknown, never "false".
    expect(store.approvals.require(unknown.id).irreversible).toBeNull();
    // Deciding keeps it.
    expect(store.approvals.decide(yes.id, 'granted', 'person').irreversible).toBe(true);
  });
});
