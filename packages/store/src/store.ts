/**
 * openStore -- the one entry point.
 *
 * Everything is synchronous because better-sqlite3 is, and the daemon is a
 * single process. The store owns the connection, the pragmas, the migrations
 * and the derived views (presence, spend); the repos own the statements.
 */

import Database from 'better-sqlite3';
import {
  toMicros,
  COUNTED_STATUSES,
  paymentOnCard,
  newId,
  nowIso,
  perf,
  type BotPresence,
  type Id,
  type PresenceState,
  type SpendSummary,
} from '@harness/core';
import { applyPragmas, ensureMemoryColumns, copyBefore, migrate, MEMORY_DDL } from './schema.js';
import { makeThreadPage } from './threadPage.js';
import { makeApprovalRepo } from './repos/approvals.js';
import { makeArtifactRepo } from './repos/artifacts.js';
import { makeTableRepo } from './repos/tables.js';
import { makeBotRepo } from './repos/bots.js';
import { makeChannelRepo } from './repos/channels.js';
import { makeConnectorRepo } from './repos/connectors.js';
import { makeRepoRepo } from './repos/gitRepos.js';
import { makeTriggerRepo } from './repos/triggers.js';
import { makeSkillRepo } from './repos/skills.js';
import { makeReplayReportRepo } from './repos/replayReports.js';
import { makeAutonomyGrantRepo, makeTrustRepo } from './repos/trust.js';
import { makeAttachmentRepo } from './repos/attachments.js';
import { makeMessageRepo } from './repos/messages.js';
import { makeRoutineRepo } from './repos/routines.js';
import { makeRunRepo } from './repos/runs.js';
import { makeStepRepo } from './repos/steps.js';
import { makeThreadRepo } from './repos/threads.js';
import { makeAlarmRepo } from './repos/alarms.js';
import { makeCarefulRepo } from './repos/careful.js';
import { makeFolderGrantRepo } from './repos/folderGrants.js';
import { makeSpaceRepo } from './repos/spaces.js';
import { makeOutsideAccessRepo } from './repos/outsideAccess.js';
import { makeMilestoneRepo } from './repos/milestones.js';
import { makeSyncItemRepo, makeSyncMetaRepo, makeSyncOutboxRepo } from './repos/sync.js';
import { makeSyncRowsRepo } from './repos/syncRows.js';
import { makeSyncParkedRepo } from './repos/syncParked.js';
import { makeToolCallRepo } from './repos/toolCalls.js';
import { makeWorkspaceRepo } from './repos/workspace.js';
import { makeRoutineMissRepo } from './repos/routineMisses.js';
import { makeWorkflowRunRepo } from './repos/workflowRuns.js';
import { makeAutomationRunRepo } from './repos/automationRuns.js';
import { makeMemoryRepo, OWNER } from './repos/memory.js';
import { makeEraseRepo } from './repos/erase.js';
import { makeHistoryRepo } from './repos/history.js';
import { makeJobRepo } from './repos/jobs.js';
import { makePaymentRepo } from './repos/payments.js';
import { makeFeedbackRepo } from './repos/feedback.js';
import { makeImprovementRepo } from './repos/improvements.js';
import { makeComputerActionRepo } from './repos/computer.js';
import { makeUsageRepo } from './repos/usage.js';
import { makeScoreRepo } from './repos/scores.js';
import { makeMetricsRepo } from './repos/metrics.js';
import type { AccountSyncStoreHandle, BotRepo, MemoryRepo, OpenStoreOptions, Store, WorkspaceRepo } from './types.js';

/**
 * First instant of the current month on this computer's clock, as an ISO
 * instant. The period Spend, budgets and the run ledger are measured over.
 *
 * Local, not UTC: the daemon runs on the person's own machine, and "this
 * month" means their month. In UTC the window opened at 7pm on the last day
 * of the previous month for anyone in the Americas, and the label -- formatted
 * in local time -- read "September" all through the 1st of October.
 */
export function monthStartIso(now = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

/**
 * Seed exactly one workspace row into an empty database, and nothing else.
 * Bots, channels and connectors are seeded by the daemon's onboarding, not here
 * -- a store that invented bots would make tests lie about what the app does.
 */
function ensureWorkspace(db: Database.Database, workspaceName: string): string {
  const existing = db.prepare('SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (existing) return existing.id;

  const id = newId('ws');
  const now = nowIso();
  /* The first launch of this workspace: install-to-first-answer's start (core firstAnswer.ts). */
  db.transaction(() => {
    db.prepare(
      `INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
       VALUES (?, ?, '', ?, ?)`,
    ).run(id, workspaceName, now, now);
    db.prepare(`INSERT OR IGNORE INTO milestone (key, at, source) VALUES ('workspace_created', ?, 'live')`).run(now);
  })();
  return id;
}

/**
 * Whatever changes a bot's notes or the workspace's knowledge -- a person in
 * Notes or Settings, a pack, a shared workspace syncing, the old `remember`
 * path -- the memory items follow. Wrapped here, at the one place every write
 * goes through, rather than at each caller, so no caller can forget to.
 */
function keepMemoryInStep(bots: BotRepo, workspace: WorkspaceRepo, memory: MemoryRepo, workspaceId: string): void {
  const update = bots.update.bind(bots);
  bots.update = (id, patch) => {
    const bot = update(id, patch);
    if (patch.profileMd !== undefined) memory.reconcileText('bot', id, bot.profileMd, OWNER);
    return bot;
  };
  const append = bots.appendProfile.bind(bots);
  bots.appendProfile = (id, line) => {
    const bot = append(id, line);
    memory.reconcileText('bot', id, bot.profileMd, { kind: 'bot', id }, { source: 'remember' });
    return bot;
  };
  const wsUpdate = workspace.update.bind(workspace);
  workspace.update = (patch) => {
    const ws = wsUpdate(patch);
    if (patch.knowledgeMd !== undefined) memory.reconcileText('workspace', workspaceId, ws.knowledgeMd, OWNER);
    return ws;
  };
}

/**
 * Count the time of every call on a repo, under `<repo>.<method>` (core perf.ts).
 *
 * Done here, on the objects the rest of the app holds, rather than in each of
 * the three hundred statements: the name a person can act on is the store call
 * ("threads.listByChannel is slow"), and a statement's SQL can carry a table
 * name somebody typed. The cost is two clock reads per call. Calls a repo
 * makes on itself through its own closure are inside the call that made them.
 */
function countCalls<T extends object>(repoName: string, repo: T): T {
  const target = repo as Record<string, unknown>;
  for (const key of Object.keys(target)) {
    const fn = target[key];
    if (typeof fn === 'function') {
      target[key] = perf.wrapDb(`${repoName}.${key}`, fn as (...args: unknown[]) => unknown);
    }
  }
  return repo;
}

/**
 * The person's own memory, outside every workspace: `<dataDir>/me/memory.db`.
 * Items only (scope `user`), never part of a shared workspace's sync, and kept
 * on this computer.
 */
/** A database, made ready. One that can't be is closed again: left open, Windows keeps the file locked, and nobody can repair or replace it. */
function opened<T>(file: string, ready: (db: Database.Database) => T): T {
  const db = new Database(file);
  try {
    return ready(db);
  } catch (err) {
    db.close();
    throw err;
  }
}

export function openUserMemory(file: string): MemoryRepo & { close(): void } {
  return opened(file, (db) => {
    applyPragmas(db);
    db.exec(MEMORY_DDL);
    ensureMemoryColumns(db);
    return Object.assign(countCalls('userMemory', makeMemoryRepo(db)), { close: () => void db.close() });
  });
}

/** Account sync's handles, kept off `Store` so only code that asks by name (the engine) reaches them. */
const syncHandles = new WeakMap<Store, AccountSyncStoreHandle>();

/**
 * Account sync's narrow handle on a store: item rows and parked items
 * (repos/syncRows.ts, repos/syncParked.ts). For `server/src/accountSync`
 * only; a test fails if anything else imports it.
 */
export function accountSyncStore(store: Store): AccountSyncStoreHandle {
  const h = syncHandles.get(store);
  if (!h) throw new Error('not a store opened with openStore');
  return h;
}

/** Every column that holds a whole path. */
const PATHS = [['repo', 'remote_url'], ['folder_grant', 'path'], ['skill', 'source_path'], ['space', 'folder']] as const;
function rehome(db: Database.Database, { from, to }: { from: string; to: string }): void {
  for (const [table, column] of PATHS) {
    db.prepare(`UPDATE OR IGNORE ${table} SET ${column} = @to || substr(${column}, @n + 1) WHERE substr(${column}, 1, @n) = @from AND (length(${column}) = @n OR substr(${column}, @n + 1, 1) IN ('/', '\\'))`).run({ from, to, n: from.length });
  }
}

export function openStore(opts: OpenStoreOptions): Store {
  return opened(opts.file, (db) => {
    applyPragmas(db);
    copyBefore(db, opts.file);
    const applied = migrate(db);
    if (opts.moved) rehome(db, opts.moved);
    return storeOver(db, opts, applied);
  });
}
/** Everything a store does, over a database that is ready. `applied`: the migrations that ran just now. */
function storeOver(db: Database.Database, opts: OpenStoreOptions, applied: readonly number[]): Store {
  const workspaceId = ensureWorkspace(db, opts.workspaceName ?? 'Workspace');

  const workspace = makeWorkspaceRepo(db, workspaceId);
  const bots = makeBotRepo(db, workspaceId);
  const channels = makeChannelRepo(db, workspaceId);
  const threads = makeThreadRepo(db);
  const messages = makeMessageRepo(db);
  const attachments = makeAttachmentRepo(db);
  const runs = makeRunRepo(db);
  const steps = makeStepRepo(db);
  const toolCalls = makeToolCallRepo(db);
  const approvals = makeApprovalRepo(db);
  const connectors = makeConnectorRepo(db, workspaceId);
  const repos = makeRepoRepo(db, workspaceId);
  const triggers = makeTriggerRepo(db, workspaceId);
  const skills = makeSkillRepo(db, workspaceId);
  const replayReports = makeReplayReportRepo(db);
  const routines = makeRoutineRepo(db);
  const routineMisses = makeRoutineMissRepo(db, workspaceId);
  const workflowRuns = makeWorkflowRunRepo(db);
  const automationRuns = makeAutomationRunRepo(db);
  const artifacts = makeArtifactRepo(db);
  const tables = makeTableRepo(db);
  const memory = makeMemoryRepo(db);
  const history = makeHistoryRepo(db);
  const erase = makeEraseRepo(db, workspaceId);
  const jobs = makeJobRepo(db);
  const payments = makePaymentRepo(db);
  const improvements = makeImprovementRepo(db);
  const feedback = makeFeedbackRepo(db, improvements);
  const computerActions = makeComputerActionRepo(db);
  const usage = makeUsageRepo(db);
  const scores = makeScoreRepo(db);
  const metrics = makeMetricsRepo(db);
  const trust = makeTrustRepo(db);
  const grants = makeAutonomyGrantRepo(db);
  const alarms = makeAlarmRepo(db);
  const careful = makeCarefulRepo(db);
  const folderGrants = makeFolderGrantRepo(db);
  const spaces = makeSpaceRepo(db);
  const outsideAccess = makeOutsideAccessRepo(db);
  const milestones = makeMilestoneRepo(db);
  const syncOutbox = makeSyncOutboxRepo(db);
  const syncItems = makeSyncItemRepo(db);
  const syncMeta = makeSyncMetaRepo(db);
  const syncHandle: AccountSyncStoreHandle = { rows: makeSyncRowsRepo(db, workspaceId, syncItems), parked: makeSyncParkedRepo(db) };
  keepMemoryInStep(bots, workspace, memory, workspaceId);
  /* Outcomes and scorecards for everything that happened before they existed (migration 42). */
  if (applied.includes(42)) scores.rebuild();
  /* Earned autonomy's records, from every approval already decided (migration 45). */
  if (applied.includes(45)) trust.rebuildAll();

  const latestRunStatus = db.prepare(
    'SELECT status FROM run WHERE bot_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1',
  );
  /* Money paid this month (core spendLimit.ts): wallet payments that went out, and checkout fills a person said yes to. */
  const walletPaidSince = db.prepare(
    `SELECT bot_id AS botId, SUM(amount_usd) AS usd FROM chain_payment
      WHERE created_at >= ? AND status IN (${COUNTED_STATUSES.map(() => '?').join(', ')}) GROUP BY bot_id`,
  );
  const checkoutsSince = db.prepare(
    "SELECT bot_id AS botId, kind, target, detail FROM approval WHERE kind = 'payment' AND state = 'granted' AND target LIKE 'checkout:%' AND decided_at >= ?",
  );
  function paidByBot(since: string): Map<Id, number> {
    const paid = new Map<Id, number>();
    const add = (botId: Id, usd: number): void => void paid.set(botId, (toMicros(paid.get(botId) ?? 0) + toMicros(usd)) / 1_000_000);
    for (const r of walletPaidSince.all(since, ...COUNTED_STATUSES) as Array<{ botId: Id; usd: number | null }>) add(r.botId, Number(r.usd ?? 0));
    for (const r of checkoutsSince.all(since) as Array<{ botId: Id; kind: 'payment'; target: string; detail: string }>) {
      const p = paymentOnCard(r);
      if (p) add(r.botId, p.amountUsd);
    }
    return paid;
  }

  function presence(): BotPresence[] {
    const since = monthStartIso();
    const pending = approvals.countPendingByBot();
    // A bot's month is its runs plus the side calls made for it (routing,
    // taste): a budget that ignored them would be overspent without knowing.
    const side = usage.since(since).sideByBot;
    const spend = new Map(runs.spendByBot(since).map((r) => [r.botId, r.usd] as const));
    for (const [botId, usd] of side) spend.set(botId, (toMicros(spend.get(botId) ?? 0) + toMicros(usd)) / 1_000_000);
    const paid = paidByBot(since);

    const running = new Map<Id, number>();
    const active = new Map<Id, number>();
    for (const run of runs.active()) {
      active.set(run.botId, (active.get(run.botId) ?? 0) + 1);
      if (run.status === 'running') running.set(run.botId, (running.get(run.botId) ?? 0) + 1);
    }

    return bots.list().map((bot) => {
      const pendingApprovals = pending.get(bot.id) ?? 0;
      const spendMtdUsd = spend.get(bot.id) ?? 0;
      const paidMtdUsd = paid.get(bot.id) ?? 0;
      const last = latestRunStatus.get(bot.id) as { status: string } | undefined;

      // Ordered by what the human needs to see first: a question beats work in
      // progress, which beats a failure that has already stopped hurting.
      let state: PresenceState = 'idle';
      if (pendingApprovals > 0) state = 'needs_you';
      /* A run that stopped short and NAMED what it is waiting on is a person
         being waited on, not a bot at rest. It outranks work in progress for
         the same reason a pending approval does: the other runs will finish on
         their own and this one will not. */
      else if (last?.status === 'blocked') state = 'needs_you';
      else if ((running.get(bot.id) ?? 0) > 0) state = 'working';
      else if (last?.status === 'failed') state = 'stuck';

      return {
        botId: bot.id,
        state,
        pendingApprovals,
        activeRuns: active.get(bot.id) ?? 0,
        spendMtdUsd,
        paidMtdUsd,
        /* One limit for both: what its work cost and what it paid (core spendLimit.ts). */
        budgetPaused: bot.budgetUsd > 0 && spendMtdUsd + paidMtdUsd >= bot.budgetUsd,
      };
    });
  }

  function spendSummary(): SpendSummary {
    const monthStart = monthStartIso();
    const names = new Map(
      bots.list({ includeArchived: true }).map((b) => [b.id, b.name] as const),
    );
    const ledger = usage.since(monthStart);
    const fromRuns = new Map(runs.spendByBot(monthStart).map((r) => [r.botId, r] as const));
    const botIds = new Set<Id>([...fromRuns.keys(), ...ledger.sideByBot.keys()]);
    const byBot = [...botIds]
      .map((botId) => {
        const r = fromRuns.get(botId);
        const sideUsd = ledger.sideByBot.get(botId) ?? 0;
        return {
          botId,
          botName: names.get(botId) ?? 'A deleted agent',
          usd: (toMicros(r?.usd ?? 0) + toMicros(sideUsd)) / 1_000_000,
          runs: r?.runs ?? 0,
          requests: ledger.requestsByBot.get(botId) ?? 0,
          sideUsd,
        };
      })
      .sort((a, b) => b.usd - a.usd);
    // Side calls for no bot in particular still cost money; they are in the total.
    const unattributedSide =
      ledger.bySource.reduce((sum, s) => sum + toMicros(s.usd), 0) -
      [...ledger.sideByBot.values()].reduce((sum, usd) => sum + toMicros(usd), 0);
    const savings = steps.savingsByBaseline(monthStart);
    // In millionths, like each bot's figure, so the total is exactly their sum.
    const totalUsd = (byBot.reduce((sum, b) => sum + toMicros(b.usd), 0) + Math.max(0, unattributedSide)) / 1_000_000;
    return {
      workspaceId,
      monthStart,
      totalUsd,
      byBot,
      byModel: ledger.byModel,
      chosen: ledger.chosen,
      days: ledger.days,
      requests: ledger.requests,
      basis: ledger.basis,
      incompleteRequests: ledger.incomplete,
      bySource: ledger.bySource,
      savings,
    };
  }

  /**
   * Rows in EITHER table pointing at one blob.
   *
   * Attachments and artifacts are content-addressed into the same directory,
   * which is deliberate -- one store, one HTTP route, one dedup. The cost of
   * that is this question: a sweep that counts only one table and deletes will
   * take the other feature's files with it. Nothing sweeps today, which is
   * precisely why this exists now rather than later, when the person writing
   * the sweep would reach for `attachments.referenceCount` and be wrong in a
   * way that shows up as missing files weeks afterwards.
   */
  function blobReferences(sha256: string): number {
    return attachments.referenceCount(sha256) + artifacts.referenceCount(sha256);
  }

  const store: Store = {
    blobReferences,
    erase,
    workspace,
    bots,
    channels,
    threads,
    messages,
    attachments,
    runs,
    steps,
    toolCalls,
    approvals,
    connectors,
    repos,
    triggers,
    skills,
    replayReports,
    trust,
    grants,
    folderGrants,
    alarms,
    careful,
    spaces,
    outsideAccess,
    milestones,
    syncOutbox,
    syncItems,
    syncMeta,
    routines,
    routineMisses,
    workflowRuns,
    automationRuns,
    artifacts,
    threadPage: makeThreadPage(db),
    tables,
    memory,
    history,
    jobs,
    payments,
    feedback,
    computerActions,
    usage,
    scores,
    metrics,
    improvements,
    presence,
    spendSummary,
    tx<T>(fn: () => T): T {
      // better-sqlite3 nests via SAVEPOINT, so a tx inside a tx is safe.
      return db.transaction(fn)();
    },
    close() {
      db.close();
    },
  };
  /*
   * Every repo's calls are timed from here on (core perf.ts). After the
   * object is built, so the store's own wiring above (`keepMemoryInStep`) is
   * inside the calls it wraps, and before anyone else holds a repo.
   */
  for (const [name, value] of Object.entries(store)) {
    if (name === 'close') continue;
    if (typeof value === 'function') {
      (store as unknown as Record<string, unknown>)[name] = perf.wrapDb(`store.${name}`, value as (...args: unknown[]) => unknown);
    } else if (value && typeof value === 'object') {
      countCalls(name, value);
    }
  }
  countCalls('sync.rows', syncHandle.rows);
  countCalls('sync.parked', syncHandle.parked);
  syncHandles.set(store, syncHandle);
  return store;
}
