import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import {
  SYNC_ROW_KINDS,
  SYNC_SOURCE_COLUMNS,
  decodeSyncItem,
  encodeSyncItem,
  type RelayCard,
  type SyncRowKind,
  type SyncSources,
} from '@harness/core';
import { OWNER } from './repos/memory.js';
import { applyPragmas, migrate } from './schema.js';
import { openStore } from './store.js';

/*
 * The leak test (phase 1 spec §3.1, §9): no column that stays on the computer
 * can reach an account-sync item body.
 *
 * How it proves it, against the real schema rather than a list kept by hand:
 *
 * 1. Every table in a migrated database is either a source of some item kind
 *    (named in core's SYNC_SOURCE_COLUMNS) or listed below as local, with a
 *    reason. A new table fails this file until someone decides which.
 * 2. Every allow-listed column exists, and none of the columns the spec names
 *    as local-only is on an allow-list.
 * 3. Each encoder is fed rows that have EVERY column of their table: the
 *    allow-listed ones with real values, every other one with a marker, plus
 *    a marker row from every local-only table riding along. No marker comes
 *    out. A control shows a marker in an allow-listed column does come out,
 *    so the check can see a leak when there is one.
 * 4. Rows made through the real repositories (a trigger with a secret ref,
 *    a run with tool calls) encode, carry none of their local values, and
 *    decode back to exactly their allow-listed columns.
 */

/** Tables that never feed an item body, and why. */
const LOCAL_ONLY_TABLES: Record<string, string> = {
  alarm: 'rings on the computer it was set on',
  autonomy_grant: 'earned autonomy is this computer’s safety setting',
  bot_score_day: 'derived scorecards, rebuilt locally',
  bot_table_access: 'data tables do not sync in phase 1',
  bot_wallet: 'spec §3.1: wallets stay local',
  careful_mark: 'account sync is off for everybody; the marks have to travel with the conversations before it is turned on (server careful.ts)',
  chain_payment: 'spec §3.1: payments stay local',
  computer_action: 'spec §3.1: desktop action audit stays local',
  connector: 'spec §3.1: connector config and credential refs stay local',
  data_row: 'data tables do not sync in phase 1',
  data_table: 'data tables do not sync in phase 1',
  feedback_event: 'learning signals stay local',
  folder_grant: 'spec §3.1: folder grants stay local',
  improvement: 'learning proposals stay local',
  job: 'delegated jobs do not sync in phase 1',
  job_decision: 'delegated jobs do not sync in phase 1',
  memory_event: 'memory audit trail stays local',
  milestone: 'install milestones are per computer',
  model_call: 'spec §3.1: model calls stay local',
  outside_access: 'an agent’s key for apps outside Lobstack works on this computer only (loopback door)',
  replay_report: 'learning replays stay local',
  repo: 'spec §3.1: repos and worktrees stay local',
  routine_miss: 'scheduler state is per computer',
  schema_migrations: 'database bookkeeping',
  skill: 'skills do not sync in phase 1 (agents carry slugs)',
  skill_version: 'skills do not sync in phase 1',
  space: 'the desktop’s workspaces are this computer’s own, and name its folders',
  space_thread: 'which workspace on this computer a conversation was started in',
  sync_item: 'sync bookkeeping',
  sync_meta: 'sync bookkeeping',
  sync_outbox: 'sync bookkeeping',
  sync_parked: 'sync bookkeeping: sealed envelopes waiting to apply',
  thread_session: 'spec §3.1: engine sessions are engine-local',
  tool_call: 'spec §10.2: raw tool inputs and outputs stay on the computer',
  trigger_event: 'spec §3.1: trigger events and injections stay local',
  trigger_inbox_event: 'received webhook bodies stay local',
  trust_record: 'earned autonomy is this computer’s safety setting',
  workflow_run: 'run state for workflows is per computer',
};

/** Full-text search shadow tables: derived, rebuilt locally. */
const isSearchIndex = (t: string): boolean => /_fts(_|$)/.test(t);

/** Tables and columns the spec names as never synced (§3.1, §10.2), checked against the allow-lists. */
const SPEC_LOCAL_TABLES = [
  'connector', 'folder_grant', 'repo', 'bot_wallet', 'chain_payment', 'computer_action', 'trigger_event', 'model_call',
  'tool_call', 'thread_session',
];
const SPEC_LOCAL_COLUMNS: Record<string, string[]> = {
  bot: ['connector_ids', 'skill_ids', 'repo_id', 'profile_md'],
  thread: ['runtime_session_id'],
  trigger: ['secret_ref', 'config_json', 'inbox_id', 'state_json'],
  tool_call: ['args_json', 'result_json'],
  connector: ['config_json', 'credential_ref'],
  repo: ['credential_key'],
  step: ['reasoning', 'screenshot_sha'],
  run: ['prompt'],
  approval: ['detail_json', 'remember_rule'],
  message: ['relay_json', 'route_json'],
};

function schemaDb(): Database.Database {
  const db = new Database(':memory:');
  applyPragmas(db);
  migrate(db);
  return db;
}

function tablesOf(db: Database.Database): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(
    (r) => r.name,
  );
}

function columnsOf(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

/** The table each item kind reads, by table name: kind -> table -> allow-listed columns. */
const SOURCES = SYNC_SOURCE_COLUMNS as Record<SyncRowKind, Record<string, readonly string[]>>;
const allowed = (table: string): Set<string> => {
  const out = new Set<string>();
  for (const k of SYNC_ROW_KINDS) for (const c of SOURCES[k][table] ?? []) out.add(c);
  return out;
};
const SOURCE_TABLES = new Set(SYNC_ROW_KINDS.flatMap((k) => Object.keys(SOURCES[k])));

/* ------------------------------------------------------------------ */
/* Fixtures: allow-listed columns only                                 */
/* ------------------------------------------------------------------ */

const AT = '2026-12-03T10:00:00.000Z';
const WS = 'ws_0000000000000000000a';
const DEV = '7b0c1f1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f';
const SHA = 'a'.repeat(64);
const FV: [number, string] = [1_765_000_000_000, DEV];
/* As crypto.ts (#309) writes one: base64url digests, a 32-byte key and a 16-byte salt. */
const BLOB = { id: 'B'.repeat(43), key: 'K'.repeat(42) + 'A', salt: 'S'.repeat(21) + 'A', n: 1, bytes: 10, sha256Plain: 'P'.repeat(43), mediaType: 'image/png' };

const CARD: RelayCard = {
  v: 1, approvalId: 'apr_1', requestId: 'req_1', runId: 'run_1', botName: 'Ada', kind: 'shell', heading: 'Run the tests',
  target: 'pnpm test', detail: 'pnpm test --filter core', whatsNew: ['A new command'], money: false,
  createdAt: 1_765_000_000_000, expiresAt: 1_765_000_600_000, truncated: false, salt: 'c2FsdHNhbHRzYWx0c2FsdA',
};

function fixtures(): { [K in SyncRowKind]: SyncSources[K] } {
  return {
    workspace: { workspaceId: WS, workspace: { id: WS, name: 'Home', knowledge_md: '# Notes' }, fv: { name: FV } },
    agent: {
      workspaceId: WS,
      bot: {
        id: 'bot_1', name: 'Ada', avatar: 'stock:otter', role: 'reviews pull requests', system_prompt: 'Be useful.',
        model_policy: JSON.stringify({ primary: 'gpt-5', light: 'gpt-5-mini' }), approval_policy: 'ask_on_write',
        budget_usd: 20, archived: 0, thinking_default: 'deliberate', tools_off: JSON.stringify(['shell']), created_at: AT, runtime: null,
      },
      connectorKinds: ['github'], skillSlugs: ['code-review'], placement: 'computer', runnerDeviceId: DEV, fv: { budgetUsd: FV },
    },
    channel: {
      workspaceId: WS,
      channel: {
        id: 'chn_1', kind: 'channel', name: 'general', member_bot_ids: JSON.stringify(['bot_1']), archived: 0,
        purpose: 'Everything', lead_bot_id: 'bot_1', proactive: 1, created_at: AT,
      },
      fv: {},
    },
    thread: {
      workspaceId: WS,
      thread: {
        id: 'thr_1', channel_id: 'chn_1', bot_id: 'bot_1', title: 'Fix CI', status: 'open', cleared_at: null, created_at: AT,
        last_active_at: AT,
      },
      fv: { title: FV },
    },
    message: {
      workspaceId: WS,
      message: {
        id: 'msg_1', thread_id: 'thr_1', author_kind: 'human', author_id: 'user', body_md: 'Why is CI red?',
        handoff_from_bot_id: null, parent_id: null, decided_at: null, created_at: AT,
      },
      attachments: [
        {
          attachment: { id: 'att_1', message_id: 'msg_1', kind: 'image', name: 'ci.png', media_type: 'image/png', bytes: 10, sha256: SHA, created_at: AT },
          blobRef: BLOB,
        },
        {
          attachment: { id: 'att_2', message_id: 'msg_1', kind: 'text', name: 'log.txt', media_type: 'text/plain', bytes: 3, sha256: SHA, created_at: AT },
          blobRef: null,
        },
      ],
    },
    run: {
      workspaceId: WS,
      run: {
        id: 'run_1', thread_id: 'thr_1', message_id: 'msg_2', bot_id: 'bot_1', status: 'done', initiator: 'person', routine_id: null,
        tokens_in: 100, tokens_out: 50, tokens_cached: 10, tokens_cache_write: 0, cost_usd: 0.01, started_at: AT, ended_at: AT,
      },
      steps: [0, 1].map((i) => ({
        id: `stp_${i}`, run_id: 'run_1', ordinal: i, kind: i === 0 ? 'think' : 'tool', summary: `Step ${i}`, model: 'gpt-5',
        tokens_in: 10, tokens_out: 5, tokens_cached: 0, cost_usd: 0.001, latency_ms: 300, created_at: AT,
      })),
      runnerDeviceId: DEV,
    },
    approval: {
      workspaceId: WS,
      approval: {
        id: 'apr_1', run_id: 'run_1', thread_id: 'thr_1', bot_id: 'bot_1', request_id: 'req_1', state: 'granted', decided_at: AT,
        decided_by_name: 'Dan', decided_via: 'phone', decided_via_label: 'iPhone',
      },
      card: CARD, cardDigest: 'ZGlnZXN0', runnerDeviceId: DEV,
    },
    artifact: {
      workspaceId: WS,
      artifact: {
        id: 'art_1', run_id: 'run_1', message_id: 'msg_2', kind: 'link', title: 'The failing job', name: 'job', media_type: 'text/uri-list',
        bytes: 0, sha256: '', series_id: 'art_1', version: 1, author: 'bot', uri: 'https://ci.example/job/1', created_at: AT,
      },
      blobRef: null,
    },
    memory: {
      workspaceId: WS,
      memory: { id: 'mem_1', scope: 'bot', scope_id: 'bot_1', kind: 'preference', text: 'Prefers pnpm.', pinned: 1, forgotten_at: null, created_at: AT },
      fv: { text: FV, pinned: FV },
    },
    routine: {
      workspaceId: WS,
      routine: {
        id: 'rtn_1', bot_id: 'bot_1', name: 'Morning brief', instruction_md: 'Summarise overnight CI.', tool_allowlist: JSON.stringify(['github.list']),
        schedule_cron: '0 8 * * *', timezone: 'America/Chicago', enabled: 1, post_channel_id: 'chn_1', catch_up: 'once',
        source_thread_id: 'thr_1', steps_json: null, created_at: AT,
      },
      fv: { enabled: FV },
    },
    trigger: {
      workspaceId: WS,
      trigger: {
        id: 'trg_1', bot_id: 'bot_1', name: 'CI failed', kind: 'ci_failed', source: 'github', instruction_md: 'Look into it.',
        tool_allowlist: JSON.stringify([]), repo_filter: 'acme/app', actor_login: null, enabled: 1,
        filter_json: JSON.stringify({ match: 'all', conditions: [] }), post_channel_id: null, max_per_minute: 6, max_per_day: 200,
        source_thread_id: null, created_at: AT,
      },
      fv: {},
    },
  };
}

/* ------------------------------------------------------------------ */
/* Widening: every column, local ones marked                           */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;

function widen(db: Database.Database, table: string, row: object): Row {
  const allow = allowed(table);
  const out: Row = {};
  for (const c of columnsOf(db, table)) out[c] = allow.has(c) ? (row as Row)[c] : `LEAK:${table}.${c}`;
  return out;
}

/** A marker row from every local-only table, to ride along in each source. */
function localRows(db: Database.Database): Record<string, Row> {
  const out: Record<string, Row> = {};
  for (const t of Object.keys(LOCAL_ONLY_TABLES)) out[t] = widen(db, t, {});
  return out;
}

function widenSource<K extends SyncRowKind>(db: Database.Database, kind: K, src: SyncSources[K]): SyncSources[K] {
  const s = { ...(src as Record<string, unknown>), __local: localRows(db) } as Record<string, unknown>;
  switch (kind) {
    case 'message': {
      const m = src as SyncSources['message'];
      s.message = widen(db, 'message', m.message);
      s.attachments = m.attachments.map((a) => ({ ...a, attachment: widen(db, 'attachment', a.attachment) }));
      break;
    }
    case 'run': {
      const r = src as SyncSources['run'];
      s.run = widen(db, 'run', r.run);
      s.steps = r.steps.map((x) => widen(db, 'step', x));
      s.toolCalls = [widen(db, 'tool_call', {})];
      break;
    }
    default: {
      for (const table of Object.keys(SOURCES[kind])) {
        const prop = table === 'memory_item' ? 'memory' : table;
        s[prop] = widen(db, table, (src as unknown as Record<string, object>)[prop]!);
      }
    }
  }
  return s as SyncSources[K];
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe('sync leak test: classification', () => {
  const db = schemaDb();
  const tables = tablesOf(db);

  it('classifies every table in the schema as a sync source or local', () => {
    const unclassified = tables.filter((t) => !SOURCE_TABLES.has(t) && !(t in LOCAL_ONLY_TABLES) && !isSearchIndex(t));
    expect(unclassified, 'a new table must be added to SYNC_SOURCE_COLUMNS or LOCAL_ONLY_TABLES').toEqual([]);
    for (const t of SOURCE_TABLES) expect(LOCAL_ONLY_TABLES, t).not.toHaveProperty(t);
    for (const t of Object.keys(LOCAL_ONLY_TABLES)) expect(tables, `${t} is listed but not in the schema`).toContain(t);
  });

  it('allow-lists only columns that exist', () => {
    for (const k of SYNC_ROW_KINDS) {
      for (const [table, cols] of Object.entries(SOURCES[k])) {
        const have = columnsOf(db, table);
        for (const c of cols) expect(have, `${k}: ${table}.${c}`).toContain(c);
      }
    }
  });

  it('never allow-lists what the spec keeps on the computer', () => {
    for (const t of SPEC_LOCAL_TABLES) {
      expect(SOURCE_TABLES.has(t), t).toBe(false);
      expect(LOCAL_ONLY_TABLES, t).toHaveProperty(t);
    }
    for (const [table, cols] of Object.entries(SPEC_LOCAL_COLUMNS)) {
      const allow = allowed(table);
      for (const c of cols) {
        expect(columnsOf(db, table), `${table}.${c} no longer exists; update this list`).toContain(c);
        expect(allow.has(c), `${table}.${c}`).toBe(false);
      }
    }
  });
});

describe('sync leak test: markers', () => {
  const db = schemaDb();

  it.each(SYNC_ROW_KINDS)('no local column reaches the %s body', (kind) => {
    const body = encodeSyncItem(kind, widenSource(db, kind, fixtures()[kind]));
    expect(JSON.stringify(body)).not.toMatch(/LEAK:/);
  });

  it('a link artifact keeps its address and no other kind does', () => {
    const src = fixtures().artifact;
    const file = { ...src, artifact: { ...src.artifact, kind: 'file', uri: 'LEAK:/Users/me/report.pdf' } };
    expect(JSON.stringify(encodeSyncItem('artifact', widenSource(db, 'artifact', file)))).not.toMatch(/LEAK:/);
    expect(encodeSyncItem('artifact', src).url).toBe('https://ci.example/job/1');
  });

  /*
   * The allow-listed JSON columns are the one place a row could smuggle
   * structure in. Each body is strict all the way down, so a marker field or a
   * secret-looking key inside one is refused, never carried.
   */
  it.each([
    ['routine', 'steps_json', JSON.stringify([{ id: 's1', title: 'T', instructionMd: 'Do it.', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null, leak: 'LEAK:steps' }])],
    ['routine', 'steps_json', JSON.stringify([{ id: 's1', title: 'T', instructionMd: 'Do it.', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null, githubToken: 'LEAK:token' }])],
    ['trigger', 'filter_json', JSON.stringify({ match: 'all', conditions: [{ field: 'x', op: 'equals', value: 'y', leak: 'LEAK:filter' }] })],
    ['trigger', 'filter_json', JSON.stringify({ match: 'all', conditions: [], client_secret: 'LEAK:secret' })],
    ['agent', 'model_policy', JSON.stringify({ primary: 'gpt-5', light: 'gpt-5-mini', apiKey: 'LEAK:key' })],
    ['agent', 'tools_off', JSON.stringify([{ secret: 'LEAK:nested' }])],
  ] as const)('refuses a %s whose %s carries extra fields', (kind, column, json) => {
    const src = fixtures()[kind] as unknown as Record<string, Record<string, unknown>>;
    const table = kind === 'agent' ? 'bot' : kind;
    const marked = { ...src, [table]: { ...src[table], [column]: json } } as never;
    let body: unknown;
    try {
      body = encodeSyncItem(kind, marked);
    } catch (e) {
      expect((e as { code?: string }).code).toMatch(/^(invalid_body|forbidden_key)$/);
      return;
    }
    throw new Error(`encoded: ${JSON.stringify(body)}`);
  });

  it('carries a real workflow and trigger filter intact', () => {
    const r = fixtures().routine;
    const steps = [{ id: 's1', title: 'Check', instructionMd: 'Look at CI.', botId: 'bot_1', toolAllowlist: ['github/list'], approval: 'ask_on_write', onlyIf: null, forEach: 'each repo' }];
    const withSteps = { ...r, routine: { ...r.routine, steps_json: JSON.stringify(steps) } };
    expect(decodeSyncItem('routine', encodeSyncItem('routine', withSteps))).toEqual(withSteps);
    const t = fixtures().trigger;
    const filter = { match: 'any', conditions: [{ field: 'branch', op: 'equals', value: 'main' }, { field: 'draft', op: 'exists' }] };
    const withFilter = { ...t, trigger: { ...t.trigger, filter_json: JSON.stringify(filter) } };
    expect(decodeSyncItem('trigger', encodeSyncItem('trigger', withFilter))).toEqual(withFilter);
  });

  it('sends a link artifact\u2019s address only when it is http(s) and carries no credentials', () => {
    const src = fixtures().artifact;
    for (const uri of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'not a url', 'https://me:hunter2@ci.example/job/1', 'http://token@ci.example/', 'https://:pw@ci.example/']) {
      expect(() => encodeSyncItem('artifact', { ...src, artifact: { ...src.artifact, uri } }), uri).toThrow(
        expect.objectContaining({ code: 'invalid_body' }),
      );
    }
    const body = encodeSyncItem('artifact', src);
    expect(() => decodeSyncItem('artifact', { ...body, url: 'javascript:alert(1)' })).toThrow(expect.objectContaining({ code: 'invalid_body' }));
    expect(() => decodeSyncItem('artifact', { ...body, url: 'https://me:hunter2@ci.example/job/1' })).toThrow(expect.objectContaining({ code: 'invalid_body' }));
  });

  it('control: a marker in an allow-listed column does come out', () => {
    const src = fixtures().agent;
    const marked = { ...src, bot: { ...src.bot, system_prompt: 'LEAK:control' } };
    expect(JSON.stringify(encodeSyncItem('agent', widenSource(db, 'agent', marked)))).toMatch(/LEAK:control/);
  });
});

describe('sync round trip', () => {
  it.each(SYNC_ROW_KINDS)('decodes the %s body back to exactly its source', (kind) => {
    const src = fixtures()[kind];
    const body = encodeSyncItem(kind, src);
    const back = decodeSyncItem(kind, JSON.parse(JSON.stringify(body)));
    expect(back).toEqual(src);
    expect(encodeSyncItem(kind, back)).toEqual(body);
  });

  it('decodes a non-link artifact with no uri', () => {
    const src = fixtures().artifact;
    const file = { ...src, artifact: { ...src.artifact, kind: 'file', uri: '/Users/me/report.pdf' } };
    expect(decodeSyncItem('artifact', encodeSyncItem('artifact', file)).artifact.uri).toBe('');
  });
});

describe('sync leak test: rows from the real repositories', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sync-leak-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('encodes real rows, carries none of their local values, and decodes to the allow-list', () => {
    const file = join(dir, 'harness.db');
    const store = openStore({ file, workspaceName: 'Real' });
    const connector = store.connectors.list()[0];
    const bot = store.bots.create({
      name: 'Ada', role: 'helps', systemPrompt: 'Be useful.', connectorIds: connector ? [connector.id] : [],
    });
    store.bots.update(bot.id, { profileMd: 'SECRET-PROFILE' });
    const channel = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'A question' });
    store.threads.setRuntimeSession(thread.id, 'SECRET-SESSION');
    const asked = store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: 'Help me.' });
    store.attachments.create({ messageId: asked.id, kind: 'text', name: 'notes.txt', mediaType: 'text/plain', bytes: 3, sha256: SHA });
    const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: 'Done.' });
    const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'SECRET-PROMPT', initiator: 'person' });
    const step = store.steps.create({ runId: run.id, kind: 'tool', summary: 'Read a file', model: 'gpt-5' });
    store.toolCalls.create({ stepId: step.id, runId: run.id, server: 'fs', tool: 'read', args: { path: 'SECRET-ARGS' }, isReadOnly: true });
    const routine = store.routines.create({ botId: bot.id, name: 'Daily', instructionMd: 'Check in.', toolAllowlist: ['fs.read'] });
    const trigger = store.triggers.create({
      botId: bot.id, name: 'Hook', kind: 'custom', instructionMd: 'React.', secretRef: 'SECRET-REF', source: 'webhook',
      config: { url: 'SECRET-CONFIG' }, inboxId: 'SECRET-INBOX',
    });
    const memory = store.memory.create({ scope: 'bot', scopeId: bot.id, text: 'Likes short answers.', kind: 'preference' }, OWNER);
    const workspaceId = store.workspace.get().id;
    store.close();

    const db = new Database(file, { readonly: true });
    const row = (table: string, where: string, arg: string): Row => db.prepare(`SELECT * FROM ${table} WHERE ${where} = ?`).get(arg) as Row;
    const rows = (table: string, where: string, arg: string): Row[] => db.prepare(`SELECT * FROM ${table} WHERE ${where} = ?`).all(arg) as Row[];
    const pick = (table: string, r: Row): Row => Object.fromEntries([...allowed(table)].filter((c) => c in r).map((c) => [c, r[c]]));

    /* Full rows, every column, straight from SELECT *. */
    const sources: { [K in SyncRowKind]?: SyncSources[K] } = {
      workspace: { workspaceId, workspace: row('workspace', 'id', workspaceId) as never, fv: {} },
      agent: {
        workspaceId, bot: row('bot', 'id', bot.id) as never, connectorKinds: [], skillSlugs: [], placement: 'computer',
        runnerDeviceId: DEV, fv: {},
      },
      channel: { workspaceId, channel: row('channel', 'id', channel.id) as never, fv: {} },
      thread: { workspaceId, thread: row('thread', 'id', thread.id) as never, fv: {} },
      message: {
        workspaceId, message: row('message', 'id', asked.id) as never,
        attachments: rows('attachment', 'message_id', asked.id).map((a) => ({ attachment: a as never, blobRef: null })),
      },
      run: { workspaceId, run: row('run', 'id', run.id) as never, steps: rows('step', 'run_id', run.id) as never, runnerDeviceId: DEV },
      memory: { workspaceId, memory: row('memory_item', 'id', memory.id) as never, fv: {} },
      routine: { workspaceId, routine: row('routine', 'id', routine.id) as never, fv: {} },
      trigger: { workspaceId, trigger: row('trigger', 'id', trigger.id) as never, fv: {} },
    };
    db.close();

    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(9);
    for (const [kind, src] of Object.entries(sources) as [SyncRowKind, never][]) {
      const body = encodeSyncItem(kind, src);
      expect(JSON.stringify(body), kind).not.toMatch(/SECRET-/);
      const back = decodeSyncItem(kind, body) as unknown as Record<string, unknown>;
      for (const [table, cols] of Object.entries(SOURCES[kind])) {
        if (table === 'attachment' || table === 'step') continue; // checked through their parents below
        const prop = table === 'memory_item' ? 'memory' : table;
        expect(Object.keys(back[prop] as Row).sort(), `${kind}.${table}`).toEqual([...cols].sort());
        expect(back[prop], `${kind}.${table}`).toEqual(pick(table, (src as Record<string, Row>)[prop]!));
      }
    }
    const run2 = decodeSyncItem('run', encodeSyncItem('run', sources.run!));
    expect(run2.steps).toEqual(sources.run!.steps.map((s) => pick('step', s as unknown as Row)));
    const msg2 = decodeSyncItem('message', encodeSyncItem('message', sources.message!));
    expect(msg2.attachments.map((a) => a.attachment)).toEqual(sources.message!.attachments.map((a) => pick('attachment', a.attachment as unknown as Row)));
  });
});
