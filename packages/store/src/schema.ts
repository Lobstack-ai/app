/**
 * SQL schema and a forward-only migration runner.
 *
 * The runner is deliberately tiny: an ordered array of `{ version, up }` steps,
 * a `schema_migrations` table recording what has been applied, and one
 * transaction around the pending ones. No down migrations -- a desktop app that
 * ships a bad migration fixes it with another migration, not a rollback.
 */

import type { Database } from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  /**
   * True when this step cannot run inside the runner's transaction.
   *
   * Exactly one thing needs this, and it is not a style preference: relaxing a
   * NOT NULL in SQLite means rebuilding the table, rebuilding means `DROP
   * TABLE`, and a DROP with foreign keys on fires every ON DELETE CASCADE
   * pointing at it. `PRAGMA foreign_keys` is a documented no-op inside a
   * transaction, so a rebuild done in one silently deletes every child row --
   * measured: every `tool_call` in the workspace. See v4.
   */
  standalone?: boolean;
  up(db: Database): void;
}

/* ------------------------------------------------------------------ */
/* Pragmas                                                             */
/* ------------------------------------------------------------------ */

/**
 * Applied on every open, before migrations.
 *
 * WAL so a reader (the UI polling) never blocks the writer (the daemon);
 * foreign keys because SQLite leaves them off by default and the cascades below
 * are load-bearing; a busy timeout so a momentary lock retries instead of
 * throwing SQLITE_BUSY at the user.
 */
export function applyPragmas(db: Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
}

/* ------------------------------------------------------------------ */
/* v1 -- the whole domain                                              */
/* ------------------------------------------------------------------ */

const V1 = `
CREATE TABLE workspace (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  knowledge_md  TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE bot (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  avatar          TEXT NOT NULL DEFAULT '',
  role            TEXT NOT NULL DEFAULT '',
  system_prompt   TEXT NOT NULL DEFAULT '',
  profile_md      TEXT NOT NULL DEFAULT '',
  model_policy    TEXT NOT NULL DEFAULT '{}',
  connector_ids   TEXT NOT NULL DEFAULT '[]',
  approval_policy TEXT NOT NULL DEFAULT 'ask_on_write',
  budget_usd      REAL NOT NULL DEFAULT 0,
  archived        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX bot_workspace_idx ON bot(workspace_id, archived);

CREATE TABLE channel (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  name           TEXT NOT NULL,
  member_bot_ids TEXT NOT NULL DEFAULT '[]',
  created_at     TEXT NOT NULL
);
CREATE INDEX channel_workspace_idx ON channel(workspace_id, kind);

CREATE TABLE thread (
  id                 TEXT PRIMARY KEY,
  channel_id         TEXT NOT NULL REFERENCES channel(id) ON DELETE CASCADE,
  title              TEXT NOT NULL DEFAULT '',
  runtime_session_id TEXT,
  bot_id             TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  status             TEXT NOT NULL DEFAULT 'open',
  created_at         TEXT NOT NULL,
  last_active_at     TEXT NOT NULL
);
CREATE INDEX thread_channel_active_idx ON thread(channel_id, last_active_at);
CREATE INDEX thread_runtime_session_idx ON thread(runtime_session_id);

CREATE TABLE message (
  id                  TEXT PRIMARY KEY,
  thread_id           TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  author_kind         TEXT NOT NULL,
  author_id           TEXT NOT NULL,
  body_md             TEXT NOT NULL DEFAULT '',
  handoff_from_bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL
);
CREATE INDEX message_thread_created_idx ON message(thread_id, created_at);

CREATE TABLE routine (
  id              TEXT PRIMARY KEY,
  bot_id          TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  instruction_md  TEXT NOT NULL DEFAULT '',
  tool_allowlist  TEXT NOT NULL DEFAULT '[]',
  source_thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  schedule_cron   TEXT,
  enabled         INTEGER NOT NULL DEFAULT 1,
  last_run_at     TEXT,
  next_run_at     TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX routine_bot_idx ON routine(bot_id);
CREATE INDEX routine_scheduled_idx ON routine(enabled, schedule_cron);

CREATE TABLE run (
  id            TEXT PRIMARY KEY,
  message_id    TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  thread_id     TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  bot_id        TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'queued',
  prompt        TEXT NOT NULL DEFAULT '',
  error         TEXT,
  tokens_in     INTEGER NOT NULL DEFAULT 0,
  tokens_out    INTEGER NOT NULL DEFAULT 0,
  tokens_cached INTEGER NOT NULL DEFAULT 0,
  cost_usd      REAL NOT NULL DEFAULT 0,
  started_at    TEXT NOT NULL,
  ended_at      TEXT,
  routine_id    TEXT REFERENCES routine(id) ON DELETE SET NULL
);
CREATE INDEX run_thread_idx ON run(thread_id);
CREATE INDEX run_status_idx ON run(status);
CREATE INDEX run_bot_started_idx ON run(bot_id, started_at);

CREATE TABLE step (
  id            TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  ordinal       INTEGER NOT NULL,
  kind          TEXT NOT NULL,
  summary       TEXT NOT NULL DEFAULT '',
  model         TEXT,
  tokens_in     INTEGER NOT NULL DEFAULT 0,
  tokens_out    INTEGER NOT NULL DEFAULT 0,
  tokens_cached INTEGER NOT NULL DEFAULT 0,
  cost_usd      REAL NOT NULL DEFAULT 0,
  latency_ms    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);
CREATE INDEX step_run_ordinal_idx ON step(run_id, ordinal);
CREATE INDEX step_model_idx ON step(model, created_at);

CREATE TABLE tool_call (
  id           TEXT PRIMARY KEY,
  step_id      TEXT NOT NULL REFERENCES step(id) ON DELETE CASCADE,
  run_id       TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  server       TEXT NOT NULL,
  tool         TEXT NOT NULL,
  args_json    TEXT NOT NULL DEFAULT '{}',
  result_json  TEXT,
  is_read_only INTEGER NOT NULL DEFAULT 0,
  ok           INTEGER,
  created_at   TEXT NOT NULL
);
CREATE INDEX tool_call_run_idx ON tool_call(run_id);
CREATE INDEX tool_call_step_idx ON tool_call(step_id);

CREATE TABLE approval (
  id            TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  thread_id     TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  bot_id        TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  request_id    TEXT NOT NULL,
  kind          TEXT NOT NULL,
  intention     TEXT NOT NULL DEFAULT '',
  target        TEXT NOT NULL DEFAULT '',
  detail        TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL DEFAULT 'pending',
  remember_rule TEXT,
  decided_at    TEXT,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX approval_request_id_idx ON approval(request_id);
CREATE INDEX approval_state_idx ON approval(state);
CREATE INDEX approval_run_idx ON approval(run_id);
CREATE INDEX approval_thread_idx ON approval(thread_id);
CREATE INDEX approval_bot_state_idx ON approval(bot_id, state);

CREATE TABLE connector (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  label          TEXT NOT NULL,
  transport      TEXT NOT NULL,
  config_json    TEXT NOT NULL DEFAULT '{}',
  credential_ref TEXT,
  status         TEXT NOT NULL DEFAULT 'unconfigured',
  status_message TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX connector_workspace_idx ON connector(workspace_id);

CREATE TABLE artifact (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  uri        TEXT NOT NULL DEFAULT '',
  meta_json  TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX artifact_run_idx ON artifact(run_id);
`;

/**
 * v2 -- structured approval detail.
 *
 * Added as its own step rather than folded into V1: a developer (or a user)
 * may already have a database on disk at v1, and editing v1 in place would
 * leave them with a schema the runner believes is already applied.
 */
const V2 = `
ALTER TABLE approval ADD COLUMN detail_json TEXT;
`;

/**
 * v4 -- the receipt.
 *
 * `step.cost_usd` becomes nullable, because null and zero are different
 * statements. Zero means the call was free; null means nobody could price it.
 * The old column could only say zero, `rows.ts` coerced NULL and NaN to 0
 * anyway, and the run card hides a zero cost -- so a call to a model outside
 * the six-entry rate card rendered as no cost at all rather than as an unknown
 * one. That is invisible rather than merely wrong.
 *
 * The rest is what a metered gateway hands back and nowhere else to put it:
 * which model actually served the call (the money went there, not to whatever
 * was asked for), the saving and what it was measured against, whether a price
 * was claimed at all, and the engine's request id so a disputed line can be
 * looked up.
 *
 * `baseline_model` is stored next to `baseline_reason` on purpose. A
 * plan-ceiling saving cannot be rendered honestly without naming the model the
 * comparison used, and a reason with no model to point at is a number with no
 * provenance.
 */
function rebuildStepWithNullableCost(db: Database): void {
  // Outside any transaction: see `Migration.standalone`. Without this the DROP
  // below cascades through tool_call.step_id and empties the tool call table.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE step_v4 (
          id              TEXT PRIMARY KEY,
          run_id          TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
          ordinal         INTEGER NOT NULL,
          kind            TEXT NOT NULL,
          summary         TEXT NOT NULL DEFAULT '',
          model           TEXT,
          tokens_in       INTEGER NOT NULL DEFAULT 0,
          tokens_out      INTEGER NOT NULL DEFAULT 0,
          tokens_cached   INTEGER NOT NULL DEFAULT 0,
          cost_usd        REAL,
          latency_ms      INTEGER NOT NULL DEFAULT 0,
          created_at      TEXT NOT NULL,
          served_model    TEXT,
          requested_model TEXT,
          savings_usd     REAL,
          baseline_reason TEXT,
          baseline_model  TEXT,
          priced          INTEGER,
          request_id      TEXT
        );

        INSERT INTO step_v4
          (id, run_id, ordinal, kind, summary, model,
           tokens_in, tokens_out, tokens_cached, cost_usd, latency_ms, created_at)
        SELECT id, run_id, ordinal, kind, summary, model,
               tokens_in, tokens_out, tokens_cached, cost_usd, latency_ms, created_at
          FROM step;

        DROP TABLE step;
        ALTER TABLE step_v4 RENAME TO step;

        CREATE INDEX step_run_ordinal_idx ON step(run_id, ordinal);
        CREATE INDEX step_model_idx ON step(model, created_at);
        CREATE INDEX step_served_model_idx ON step(served_model, created_at);
      `);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  // Cheap and worth it: the rebuild above is the one migration in here that
  // could lose rows, so it says out loud that it did not.
  const orphans = db.pragma('foreign_key_check') as unknown[];
  if (orphans.length > 0) {
    throw new Error(
      `Migration v4 left ${orphans.length} orphaned row(s) behind. Refusing to record it as applied.`,
    );
  }
}

/**
 * Rolled up onto the run so the collapsed run line does not need a join.
 *
 * `cost_usd` on a run stays a number -- the sum of what could be priced is a
 * real fact -- but it is only the whole bill when `unpriced_calls` is zero.
 * The counter is what stops a partial total reading as a complete one.
 */
const V5 = `
ALTER TABLE run ADD COLUMN unpriced_calls INTEGER NOT NULL DEFAULT 0;
ALTER TABLE run ADD COLUMN savings_usd REAL NOT NULL DEFAULT 0;
`;

/**
 * v6 -- workspace settings the user sets rather than the operator.
 *
 * The engine was a command-line flag only, which is fine for the operator and
 * useless for a picker in Settings: a choice that does not survive a restart is
 * not a choice. This is the smallest thing that can hold one -- keys and
 * strings, no schema per setting, and deliberately not a home for secrets. The
 * gateway API key goes to the vault; only the base URL it points at lives here.
 */
const V6 = `
CREATE TABLE setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial',
    up: (db) => {
      db.exec(V1);
    },
  },
  {
    version: 2,
    name: 'approval_detail_json',
    up: (db) => {
      db.exec(V2);
    },
  },
  {
    version: 3,
    name: 'drop_bot_avatar',
    /*
     * The monogram is gone.
     *
     * A bot's mark is generated from its id now, so nothing reads this column
     * and no form writes to it. Leaving a dead column in a schema is how the
     * next person spends twenty minutes working out whether it matters.
     *
     * `DROP COLUMN` needs SQLite 3.35 and better-sqlite3 ships far newer, but a
     * database that has already lost the column -- a reinstall over an older
     * data directory, a hand-edited file -- must not stop the daemon starting
     * over a column nobody wants.
     */
    up: (db) => {
      try {
        db.exec('ALTER TABLE bot DROP COLUMN avatar');
      } catch {
        // Already gone, or an SQLite too old to drop it. Neither is a reason
        // to refuse to open the workspace.
      }
    },
  },
  {
    version: 4,
    name: 'step_receipt',
    standalone: true,
    up: rebuildStepWithNullableCost,
  },
  {
    version: 5,
    name: 'run_unpriced_rollup',
    up: (db) => {
      db.exec(V5);
    },
  },
  {
    version: 6,
    name: 'workspace_settings',
    up: (db) => {
      db.exec(V6);
    },
  },
];

/* ------------------------------------------------------------------ */
/* Runner                                                             */
/* ------------------------------------------------------------------ */

export function currentVersion(db: Database): number {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version    INTEGER PRIMARY KEY,
       name       TEXT NOT NULL,
       applied_at TEXT NOT NULL
     )`,
  );
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as
    | { v: number | null }
    | undefined;
  return row?.v ?? 0;
}

/**
 * Apply every migration newer than the recorded version, in order.
 *
 * Ordinary steps go in one transaction. A `standalone` step gets its own,
 * because a table rebuild needs `PRAGMA foreign_keys` off and that pragma does
 * nothing inside a transaction -- so it is run between transactions, with its
 * version recorded immediately after it succeeds. Ordering is still strictly by
 * version: the batch before a standalone step is committed before it runs, and
 * a failure leaves the versions already recorded applied and the rest pending,
 * which is exactly what a forward-only runner should do.
 *
 * Returns the versions actually applied, so a caller (and the test) can assert
 * that reopening the same database is a no-op.
 */
export function migrate(db: Database, migrations: Migration[] = MIGRATIONS): number[] {
  const from = currentVersion(db);
  const pending = migrations
    .filter((m) => m.version > from)
    .sort((a, b) => a.version - b.version);
  if (pending.length === 0) return [];

  const record = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );
  const runBatch = db.transaction((steps: Migration[]) => {
    for (const step of steps) {
      step.up(db);
      record.run(step.version, step.name, new Date().toISOString());
    }
  });

  let batch: Migration[] = [];
  const flush = (): void => {
    if (batch.length === 0) return;
    runBatch(batch);
    batch = [];
  };

  for (const step of pending) {
    if (!step.standalone) {
      batch.push(step);
      continue;
    }
    flush();
    step.up(db);
    record.run(step.version, step.name, new Date().toISOString());
  }
  flush();

  return pending.map((m) => m.version);
}
