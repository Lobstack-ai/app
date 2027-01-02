/**
 * SQL schema and a forward-only migration runner.
 *
 * The runner is deliberately tiny: an ordered array of `{ version, up }` steps,
 * a `schema_migrations` table recording what has been applied, and one
 * transaction around the pending ones. No down migrations -- a desktop app that
 * ships a bad migration fixes it with another migration, not a rollback.
 */

import { chmodSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DEFAULT_SHELL_NETWORK_ALLOW, normalizeBotRuntime, UNTRUSTED_LOCAL_TOOLS, type ModelPolicy } from '@harness/core';
import type { Database } from 'better-sqlite3';
import { backfillMemory } from './repos/memory.js';
import { moveTasteToImprovements } from './repos/improvements.js';

export interface Migration {
  version: number;
  name: string;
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
  /* Deleted means gone from the file, not left in it until the space is needed (repos/erase.ts). */
  db.pragma('secure_delete = ON');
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
 * v4 -- what a saving was measured against.
 *
 * The Gateway's receipt reports `savings_usd` beside a baseline: the model the
 * comparison used and whether the caller named it or delegated the choice and
 * got measured against their plan's ceiling. Only the second is free money for
 * the customer to be told about, and without these columns a step remembers the
 * figure and forgets which kind it was.
 *
 * Nullable with no default on purpose. Zero is a saving of nothing; NULL is an
 * engine that does not report one, which is every Copilot step ever recorded
 * and every Gateway step written before today.
 */
const V4 = `
ALTER TABLE step ADD COLUMN savings_usd REAL;
ALTER TABLE step ADD COLUMN baseline_model TEXT;
ALTER TABLE step ADD COLUMN baseline_reason TEXT;
ALTER TABLE step ADD COLUMN baseline_cost_usd REAL;
`;

/*
 * v5 -- Agent Skills.
 *
 * A skill is a SKILL.md and nothing else, so this table is the parsed file plus
 * where it came from. No credential column, no status column, no reachability
 * check: those exist on `connector` because a connector can be misconfigured or
 * unreachable, and a skill is text that is either present or not.
 *
 * `slug` is unique per workspace because it is the skill's identity — the
 * directory name an agent would find it under. Adding a second skill with the
 * same slug is a replacement, and the repo treats it as one, rather than
 * silently keeping two copies that both land in the prompt.
 */
const V5 = `
CREATE TABLE skill (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  slug         TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',
  version      TEXT NOT NULL DEFAULT '',
  author       TEXT NOT NULL DEFAULT '',
  license      TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL DEFAULT '',
  tags_json    TEXT NOT NULL DEFAULT '[]',
  source       TEXT NOT NULL DEFAULT 'paste',
  source_path  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX skill_workspace_slug_idx ON skill(workspace_id, slug);

ALTER TABLE bot ADD COLUMN skill_ids TEXT NOT NULL DEFAULT '[]';
`;

/*
 * v6 — a channel where more than one bot can speak.
 *
 * WHAT WAS ACTUALLY IN THE WAY
 *
 * Not the schema. `#general` could hold exactly one bot's conversation because
 * `orchestrator.ts` refused to serve a second one: a session opened for one bot
 * threw CONFLICT for another, and `thread.bot_id NOT NULL` looked like the
 * reason. It was not. The column records which bot the thread was OPENED for,
 * which is true and useful — a DM resumes with it and nobody has to be
 * addressed. Exclusivity was a rule the orchestrator applied on top of it.
 *
 * So the column stays exactly as it is, and the rule goes. Who answers is
 * decided per message by who was addressed, bounded by channel membership.
 *
 * The first version of this migration rebuilt `thread` to relax the NOT NULL.
 * The store's own migration tests caught what that costs: migrations run inside
 * `db.transaction()`, and `PRAGMA foreign_keys` is a NO-OP inside a
 * transaction, so the OFF/ON dance around it did nothing and `DROP TABLE
 * thread` cascaded through `message`, `run` and `approval`. A schema change
 * that silently empties three tables on upgrade is the worst thing in this
 * file, and the only reason it is not in it is that those tests exist.
 *
 * TRIGGER DEPTH IS THE LOOP BRAKE, AND IT IS PERSISTED ON PURPOSE
 *
 * `MAX_HANDOFF_DEPTH` already guarded `handoff_to_bot`, but it lived on an
 * in-memory `ActiveRun` and covered only that one tool. Once a bot can address
 * another bot, A -> B -> A is reachable with nothing to stop it: a
 * message-triggered run would start at depth 0 every time, and the only backstop
 * is a per-bot monthly budget, which is money already spent.
 *
 * So the depth rides on the MESSAGE, in the database. A human's message is 0. A
 * bot message produced by a run that a depth-N message triggered is N+1. The
 * dispatcher refuses at the cap. Persisting it is the point: an in-memory
 * counter resets when the daemon restarts, and a restart mid-exchange would
 * hand a runaway conversation a fresh allowance.
 *
 * PARENT_ID IS THREADING, AND IT IS DELIBERATELY NOT LOAD-BEARING YET
 *
 * A reply chain is what stops a busy channel becoming unreadable. The column
 * lands now, nullable, so replies can be recorded from the first message rather
 * than backfilled later against messages that never carried one.
 *
 * Two ALTER TABLE ADD COLUMN and two indexes. Nothing is rebuilt, nothing is
 * dropped, and no existing row is rewritten.
 */
const V6 = `
ALTER TABLE message ADD COLUMN parent_id TEXT REFERENCES message(id) ON DELETE SET NULL;
ALTER TABLE message ADD COLUMN trigger_depth INTEGER NOT NULL DEFAULT 0;
CREATE INDEX message_parent_idx ON message(parent_id);

-- Two bots may now hold sessions in one thread, so a run is looked up by the
-- pair rather than by the thread alone.
CREATE INDEX run_thread_bot_idx ON run(thread_id, bot_id);
`;

/**
 * WHAT A BOT DID TO ANOTHER BOT, AS A FACT RATHER THAN AS A SENTENCE
 *
 * Both of these already happened; neither was written down anywhere a query or
 * a component could reach.
 *
 * `asked_bot_id` — `ask_teammate` posts "**@Ben** could you check this" and
 * dispatches. The only record that Ana spoke to Ben was Ben's name inside
 * Ana's prose, which is indistinguishable from Ana merely mentioning him. A
 * handoff has had `handoff_from_bot_id` and a chip in the thread since the
 * beginning; the tool the product is named for had nothing.
 *
 * `refusal_reason` / `refusal_bot_id` — every dispatcher cap already wrote a
 * system message into the thread, deliberately, so that a brake engaging does
 * not look like a broken bot. But the reason existed only as English in a
 * message body: `self | unattended | depth | fanout | cooldown | unavailable`
 * was a TypeScript union that reached the client as an event nothing listened
 * to and was then thrown away. Nobody could count how often the fan-out cap
 * fires, or tell a refusal from any other system line.
 *
 * Three ALTER TABLE ADD COLUMN and one partial index. Nothing is rebuilt,
 * nothing is dropped, and no existing row is rewritten — an old notice simply
 * has no reason on it, which is true.
 */
const V7 = `
ALTER TABLE message ADD COLUMN asked_bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL;
ALTER TABLE message ADD COLUMN refusal_reason TEXT;
ALTER TABLE message ADD COLUMN refusal_bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL;

-- Partial, because refusals are rare by design: the index is for counting them
-- across a workspace, and there is no reason for it to carry every message.
CREATE INDEX message_refusal_idx ON message(refusal_reason) WHERE refusal_reason IS NOT NULL;
`;

/**
 * ATTACHMENTS: THE ROW IS HERE, THE BYTES ARE NOT
 *
 * A message may now carry images and text files. The table records what was
 * attached; the content lives on disk at `<workspace>/attachments/<sha256>`,
 * and this deliberately has no BLOB column.
 *
 * Three reasons, in order of how much they would hurt.
 *
 * A workspace database is copied, backed up and `VACUUM INTO`d. Putting a 5MB
 * screenshot in it makes every one of those operations carry the screenshot
 * forever, including the ones that exist to be cheap.
 *
 * Content addressing means the same image pasted into four threads is stored
 * once, and it means the filename is derived from the bytes rather than from
 * what a person called the file — so a name like `../../harness.db` never
 * reaches the filesystem, because the name never reaches the filesystem at all.
 *
 * And the row survives the bytes going missing. A file deleted out from under
 * us leaves a row that still says what was attached and when, which is what a
 * person reading the thread six months later needs; the alternative is a
 * message that silently loses the fact anything was attached to it.
 *
 * One CREATE TABLE and two indexes. Nothing is rebuilt — see the V6 warning
 * about `PRAGMA foreign_keys` inside a transaction.
 */
const V8 = `
CREATE TABLE attachment (
  id         TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  name       TEXT NOT NULL,
  media_type TEXT NOT NULL,
  bytes      INTEGER NOT NULL DEFAULT 0,
  sha256     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX attachment_message_idx ON attachment(message_id);

-- Content addressing is only worth having if you can ask "is anything still
-- pointing at these bytes?" cheaply. That question is what any future sweep of
-- orphaned files has to answer before it deletes one.
CREATE INDEX attachment_sha_idx ON attachment(sha256);
`;

/*
 * A bot can be given a repository to work in.
 *
 * `repo.id` is the directory name under `<dataDir>/repos/`, so it is opaque on
 * purpose -- a user-chosen name would put user text on a filesystem path.
 *
 * No `worktree` table. Git already tracks worktrees, `git worktree list` is the
 * authority, and a second record of the same fact here could only ever drift
 * out of agreement with the thing actually on disk.
 *
 * `bot.repo_id` is nullable and stays null for every bot that is not a coding
 * bot. ON DELETE SET NULL rather than CASCADE: removing a repository should
 * unbind the bot, never delete it.
 */
const V9 = `
CREATE TABLE repo (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  name            TEXT NOT NULL,
  remote_url      TEXT NOT NULL,
  default_branch  TEXT NOT NULL DEFAULT 'main',
  credential_key  TEXT,
  state           TEXT NOT NULL DEFAULT 'pending',
  error           TEXT,
  last_fetched_at TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX repo_name_idx ON repo(workspace_id, name);

ALTER TABLE bot ADD COLUMN repo_id TEXT REFERENCES repo(id) ON DELETE SET NULL;
`;

/*
 * Who was watching.
 *
 * `unattended` decided the most important thing in the product -- whether a
 * tool call may run with nobody there -- and was then thrown away. It lived for
 * the length of one function call and reached no row, so the question "what did
 * the bots do while nobody was looking" had no answer anywhere in the database.
 *
 * Two columns, and the second one matters as much as the first. `initiator`
 * says who set the run going. `decided_by` says whether a person or the policy
 * settled an approval -- because an auto-denied call used to write an error
 * step and an auto-approved one wrote nothing at all, so the calls decided with
 * nobody present were precisely the calls with no record.
 *
 * Both default to the interactive case, which is what every existing row was.
 */
const V10 = `
ALTER TABLE run ADD COLUMN initiator TEXT NOT NULL DEFAULT 'person';
ALTER TABLE approval ADD COLUMN initiator TEXT NOT NULL DEFAULT 'person';
ALTER TABLE approval ADD COLUMN decided_by TEXT;

-- The whole point: find the unwatched ones cheaply.
CREATE INDEX approval_initiator_idx ON approval(initiator, created_at DESC);
CREATE INDEX run_initiator_idx ON run(initiator, started_at DESC);
`;

/*
 * A skill can be distilled, not only pasted.
 *
 * `source` already distinguished a paste from a folder; `distilSkill` (Phase
 * 2.1) adds a third origin, and the thread it came from is worth keeping --
 * the same reason `routine.source_thread_id` exists. ON DELETE SET NULL, not
 * CASCADE: a thread getting archived should not delete a skill bots are still
 * using, only forget where it came from.
 */
const V11 = `
ALTER TABLE skill ADD COLUMN source_thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL;
`;

/*
 * A channel can be deleted, the way a bot can be archived.
 *
 * There was no way to remove a channel that had stopped being useful short of
 * editing the database by hand. `archived` follows the exact shape `bot`
 * already has -- a flag, not a row deletion, so the threads and messages in
 * it are not orphaned -- and the list query below excludes it the same way
 * `bots.list` already excludes an archived bot.
 */
const V12 = `
ALTER TABLE channel ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
`;

/*
 * A thread can be asked once whether it should become a skill.
 *
 * Phase 2.2 offers to save a thread that did real work, instead of waiting
 * for someone to notice the button in the header. The offer is only tolerable
 * if declining it is permanent, and "permanent" means surviving a restart --
 * so the answer is a column, not client state.
 *
 * Nullable with no default: null is "not asked, or asked and not answered",
 * which is the correct state for every thread that already exists. Nothing
 * needs backfilling.
 */
const V13 = `
ALTER TABLE thread ADD COLUMN skill_hint_dismissed_at TEXT;
`;

/*
 * V14 -- an artifact is a file in a thread.
 *
 * TWO TABLES, AND THIS IS THE LOAD-BEARING DECISION.
 *
 *   `attachment` = MODEL INPUT. Stays `image | text`. Never binary.
 *   `artifact`   = A FILE IN THE THREAD, FOR A HUMAN. Any media type.
 *
 * The obvious alternative was to widen `AttachmentKind` with a `binary` member
 * and carry everything in one table. That union is a safety invariant, not a
 * convenience: three separate sites refuse binary against it, and
 * `attachmentsFor` plus `withAttachedText` decide WHAT REACHES A MODEL by
 * reading `kind`. A third member turns every filter over that union into a
 * place binary can leak, and it only takes one of them to be wrong once.
 *
 * Two tables makes the rule structural instead. Nothing in the prompt path
 * reads `artifact`, so a 40MB mp4 row cannot become tokens by accident -- not
 * because a filter is careful, but because there is no code path.
 *
 * `message_id` is ADDED rather than replacing `run_id`. Both questions are
 * worth answering and they are different ones: `run_id` is "what did this run
 * produce" (the run drawer), `message_id` is "which bubble does this render
 * under". Nullable, so every existing row stays valid and nothing needs
 * backfilling -- the same reasoning as V13.
 *
 * ADD COLUMN does not rebuild a table, so the foreign-key-inside-a-transaction
 * warning from V6 does not apply here.
 */
const V14 = `
ALTER TABLE artifact ADD COLUMN message_id TEXT REFERENCES message(id) ON DELETE CASCADE;
ALTER TABLE artifact ADD COLUMN name       TEXT NOT NULL DEFAULT '';
ALTER TABLE artifact ADD COLUMN media_type TEXT NOT NULL DEFAULT '';
ALTER TABLE artifact ADD COLUMN bytes      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE artifact ADD COLUMN sha256     TEXT NOT NULL DEFAULT '';
CREATE INDEX artifact_message_idx ON artifact(message_id);
CREATE INDEX artifact_sha_idx     ON artifact(sha256);
`;

/**
 * V15 -- what the last connector check actually found, and when.
 *
 * `status` answers "can this be used" and was the only thing a row carried, so
 * a connector that had never been contacted read "Ready" in green beside one
 * that answered a handshake a minute ago. The outcome keeps the three answers a
 * check can give apart -- reachable, credentials refused, not reachable at all
 * -- and `checked_at` is what lets the screen say how old that answer is.
 *
 * Both nullable: null is "never checked", which is true of every existing row.
 */
const V15 = `
ALTER TABLE connector ADD COLUMN check_outcome TEXT;
ALTER TABLE connector ADD COLUMN checked_at    TEXT;
`;

/**
 * V16 -- a memory budget per workspace.
 *
 * The default lives here as well as in core's DEFAULT_MEMORY_BUDGET_CHARS so
 * every existing row gets a real number rather than a zero that would cut
 * every note. A test holds the two equal.
 */
const V16 = `
ALTER TABLE workspace ADD COLUMN memory_budget_chars INTEGER NOT NULL DEFAULT 24000;
`;

/**
 * V17 -- routines that were due while the app was closed.
 *
 * The scheduler used to fire an overdue routine on its first tick after
 * launch, unattended, once -- however many times it had been missed, and
 * without telling anybody. Missed times are now recorded here instead and
 * shown to a person, who decides.
 *
 * `routines_checked_at` is the last moment a scheduler was alive for this
 * workspace. Durable, so "since when" survives a crash as well as a quit.
 */
const V17 = `
CREATE TABLE routine_miss (
  id           TEXT PRIMARY KEY,
  routine_id   TEXT NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
  occurrences  INTEGER NOT NULL,
  first_at     TEXT NOT NULL,
  last_at      TEXT NOT NULL,
  detected_at  TEXT NOT NULL,
  resolved_at  TEXT,
  resolution   TEXT
);
CREATE INDEX routine_miss_open_idx ON routine_miss(routine_id, resolved_at);
ALTER TABLE workspace ADD COLUMN routines_checked_at TEXT;
`;

/**
 * V18 -- a tool result that looked like an instruction override.
 *
 * JSON array of `{ rule, excerpt }` from `scanForInjection`, or null. Stored on
 * the row rather than recomputed on display, so the badge is what the scan
 * said when the result arrived -- the same text the model read.
 */
const V18 = `
ALTER TABLE tool_call ADD COLUMN injection_json TEXT;
`;

/*
 * V19 -- a repository can be a folder on this machine.
 *
 * Until now every repository was an https clone, and `detectLocalRepo`
 * refused anything without an `origin` remote: "It needs to be a clone of a
 * repository that has one, not a fresh or bare working tree." So a person
 * with a folder they wanted a bot to work in -- a new project, or anything
 * never pushed anywhere -- had nowhere to start.
 *
 * `kind` decides where the checkout comes from. A `clone` cuts worktrees from
 * the app's own bare copy; a `local` cuts them from the user's repository
 * directly, so the branch is visible to them in ordinary git. Defaulting to
 * 'clone' is correct for every row that already exists, because until this
 * migration that was the only kind there was.
 */
const V19 = `
ALTER TABLE repo ADD COLUMN kind TEXT NOT NULL DEFAULT 'clone';
`;

/*
 * V20: a repo's shell gets a network allowlist, and existing repos get one too.
 *
 * WHY EXISTING ROWS ARE MIGRATED RATHER THAN LEFT NULL. Null means "no jail",
 * which is what every build has done until now -- so defaulting the column to
 * null would ship the feature to nobody who already has a repo, which is
 * everybody who would benefit. Tightening on upgrade is the right direction for
 * a boundary, and the failure mode is loud: a blocked command names the host it
 * could not reach, and the repo's own screen has the switch.
 *
 * It is also a smaller change than it looks. `netjail` needs `bwrap`, which is
 * Linux -- on Windows and macOS this alters only what the shell result REPORTS,
 * from "open" to "unavailable", and the command runs exactly as before.
 */
const V20 = `
ALTER TABLE repo ADD COLUMN network_allow TEXT;
UPDATE repo SET network_allow = '${JSON.stringify(DEFAULT_SHELL_NETWORK_ALLOW)}';
`;

/*
 * V21: triggers, and a record of every delivery.
 *
 * `trigger_event` is not a log for its own sake. Two jobs:
 *
 *   * The UNIQUE(trigger_id, delivery_id) index IS the de-duplication. GitHub
 *     retries a delivery it did not get a 2xx for, and without this a retry is a
 *     second run against one event -- two bots reviewing the same pull request,
 *     billed twice.
 *   * Attributability. "Every action is attributable, approvable and priced" has
 *     to hold for the runs nobody started, or a webhook is unauditable magic.
 *
 * No payload is stored, anywhere. The extracted facts are on the run's own system
 * message where a person reads them; keeping the body would mean a table full of
 * attacker-written prose with no expiry and no reader.
 */
const V21 = `
CREATE TABLE trigger (
  id                TEXT PRIMARY KEY,
  bot_id            TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  kind              TEXT NOT NULL,
  source            TEXT NOT NULL DEFAULT 'github',
  instruction_md    TEXT NOT NULL DEFAULT '',
  tool_allowlist    TEXT NOT NULL DEFAULT '[]',
  source_thread_id  TEXT REFERENCES thread(id) ON DELETE SET NULL,
  repo_filter       TEXT,
  actor_login       TEXT,
  secret_ref        TEXT NOT NULL,
  enabled           INTEGER NOT NULL DEFAULT 1,
  last_event_at     TEXT,
  last_run_at       TEXT,
  last_refusal_at   TEXT,
  last_refusal      TEXT,
  runs_today        INTEGER NOT NULL DEFAULT 0,
  runs_today_date   TEXT,
  created_at        TEXT NOT NULL
);
CREATE INDEX trigger_bot_idx ON trigger(bot_id);

CREATE TABLE trigger_event (
  id           TEXT PRIMARY KEY,
  trigger_id   TEXT NOT NULL REFERENCES trigger(id) ON DELETE CASCADE,
  delivery_id  TEXT NOT NULL,
  event_name   TEXT NOT NULL,
  outcome      TEXT NOT NULL,
  run_id       TEXT REFERENCES run(id) ON DELETE SET NULL,
  thread_id    TEXT REFERENCES thread(id) ON DELETE SET NULL,
  injection_json TEXT,
  received_at  TEXT NOT NULL
);
-- This index is the de-dup, not an optimisation. See the note above.
CREATE UNIQUE INDEX trigger_event_delivery_idx
  ON trigger_event(trigger_id, delivery_id);
CREATE INDEX trigger_event_recent_idx
  ON trigger_event(trigger_id, received_at DESC);
`;

/*
 * V25: who did it, on a server several people use.
 *
 * A daemon started with `--host` can be shared, and each person now connects
 * with their own token. These columns are what that buys: the trail can say
 * "Started by Maaz" and "Approved by Maaz", the daemon can refuse an approval
 * from anybody but the person who started the run, and a connector can say
 * whose account it signs in as.
 *
 * All nullable, and nothing is back-filled. A row from before this has no
 * name because nobody recorded one, and inventing "Owner" for it would be the
 * trail making something up. `approval.started_by` is copied from the run, for
 * the reason `approval.initiator` is: the audit row answers its own question.
 */
const V25 = `
ALTER TABLE run ADD COLUMN started_by TEXT;
ALTER TABLE approval ADD COLUMN started_by TEXT;
ALTER TABLE approval ADD COLUMN decided_by_name TEXT;
ALTER TABLE connector ADD COLUMN added_by TEXT;
`;

/*
 * v26: where an answer came from. `decided_via` is 'phone' when a paired phone
 * answered (approve from your phone), with the phone's name beside it so the
 * trail reads "Approved from iPhone · Safari" after the phone is long gone.
 * 'telegram' (label "Telegram") when a button in the paired Telegram chat did.
 * Null for the desktop and for the policy, which is every row before this.
 */
const V26 = `
ALTER TABLE approval ADD COLUMN decided_via TEXT;
ALTER TABLE approval ADD COLUMN decided_via_label TEXT;
`;

/*
 * v27: who a run was for, how each cost is known, and tables.
 *
 * `bill_to` on the workspace and on a bot is the client name a person typed;
 * `run.client` is the one in force when the run started, fixed there so a
 * later change to the setting does not rewrite last month's invoice.
 * `step.cost_basis` is what the engine said about each model call's price --
 * `metered` from the Gateway, `estimated`, or `unpriced` (and, since the local
 * engine, `local`: a model on this computer, a true $0) -- and is NULL for
 * every step before this, which the timeline reads as estimated.
 *
 * Tables: a table's columns live on the table as JSON (a few dozen at most,
 * always read together), and each row's cells as JSON keyed by column id, so
 * renaming a column touches one row of `data_table` and no cells.
 * `bot_table_access` is per bot and per table, the way connectors are, and goes
 * when either side does.
 */
const V27 = `
ALTER TABLE workspace ADD COLUMN bill_to TEXT;
ALTER TABLE bot ADD COLUMN bill_to TEXT;
ALTER TABLE run ADD COLUMN client TEXT;
ALTER TABLE step ADD COLUMN cost_basis TEXT;
CREATE INDEX run_started_idx ON run(started_at);

CREATE TABLE data_table (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  columns_json TEXT NOT NULL DEFAULT '[]',
  created_by   TEXT NOT NULL DEFAULT 'person',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX data_table_name_idx ON data_table(name COLLATE NOCASE);

CREATE TABLE data_row (
  id         TEXT PRIMARY KEY,
  table_id   TEXT NOT NULL REFERENCES data_table(id) ON DELETE CASCADE,
  cells_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX data_row_table_idx ON data_row(table_id);

CREATE TABLE bot_table_access (
  bot_id   TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES data_table(id) ON DELETE CASCADE,
  mode     TEXT NOT NULL,
  PRIMARY KEY (bot_id, table_id)
);
CREATE INDEX bot_table_access_table_idx ON bot_table_access(table_id);
`;

/*
 * v28: one trigger framework, and routines that know whose clock they are on.
 *
 * TRIGGERS. A trigger is now a source + a filter + a bot + a prompt template +
 * where to post + caps. `source` has existed since v21 with one value; the new
 * sources keep their settings in `config_json` (validated by
 * `normaliseTriggerConfig`, never trusted as stored) and their conditions in
 * `filter_json`. Existing rows are GitHub triggers and read exactly as before:
 * empty config, no filter, the old caps, posting to the bot's DMs.
 *
 * `inbox_id` names the lobstack.ai trigger inbox a webhook arrives through --
 * the id only; the token is in the URL, shown once, and never stored here.
 * `state_json` is what a polling source remembers between looks (a page's
 * hash, a table's high-water mark), so a restart does not fire on everything.
 *
 * `trigger_inbox_event` is where an inbox delivery is written BEFORE it is
 * acknowledged, so a crash between the two costs a repeat (which the primary
 * key refuses) and never a loss. The body is cleared once the event has been
 * handled: what it said reaches the run's prompt, and a table of bodies with
 * no expiry and no reader is what v21 declined to keep.
 *
 * ROUTINES. `timezone` so "9am" is the person's 9am across a clock change and
 * on a daemon whose clock is set elsewhere; null (every existing row) keeps
 * the daemon's own zone, which is what those rows have always meant.
 * `post_channel_id`: null is the bot's DMs, as before.
 *
 * APPROVALS. `choice` carries an extra answer given with a yes -- today only a
 * trigger card's "turn it on".
 */
const V28 = `
ALTER TABLE trigger ADD COLUMN config_json     TEXT NOT NULL DEFAULT '{}';
ALTER TABLE trigger ADD COLUMN filter_json     TEXT NOT NULL DEFAULT '{"match":"all","conditions":[]}';
ALTER TABLE trigger ADD COLUMN post_channel_id TEXT REFERENCES channel(id) ON DELETE SET NULL;
ALTER TABLE trigger ADD COLUMN max_per_minute  INTEGER NOT NULL DEFAULT 6;
ALTER TABLE trigger ADD COLUMN max_per_day     INTEGER NOT NULL DEFAULT 100;
ALTER TABLE trigger ADD COLUMN created_by      TEXT NOT NULL DEFAULT 'person';
ALTER TABLE trigger ADD COLUMN inbox_id        TEXT;
ALTER TABLE trigger ADD COLUMN last_check_at   TEXT;
ALTER TABLE trigger ADD COLUMN next_check_at   TEXT;
ALTER TABLE trigger ADD COLUMN state_json      TEXT;
CREATE INDEX trigger_inbox_idx ON trigger(inbox_id);

ALTER TABLE trigger_event ADD COLUMN summary TEXT;
ALTER TABLE trigger_event ADD COLUMN detail  TEXT;
ALTER TABLE trigger_event ADD COLUMN test    INTEGER NOT NULL DEFAULT 0;

CREATE TABLE trigger_inbox_event (
  id            TEXT PRIMARY KEY,
  inbox_id      TEXT NOT NULL,
  received_at   TEXT NOT NULL,
  content_type  TEXT NOT NULL DEFAULT '',
  headers_json  TEXT NOT NULL DEFAULT '{}',
  body          TEXT,
  stored_at     TEXT NOT NULL,
  handled_at    TEXT
);
CREATE INDEX trigger_inbox_event_open_idx ON trigger_inbox_event(handled_at, stored_at);

ALTER TABLE routine ADD COLUMN timezone        TEXT;
ALTER TABLE routine ADD COLUMN post_channel_id TEXT REFERENCES channel(id) ON DELETE SET NULL;

ALTER TABLE approval ADD COLUMN choice TEXT;
`;

/**
 * Past conversations, searchable (E2 in docs/specs/agent-workspace.md).
 *
 * `thread_session` gives every bot in a thread its own persisted engine
 * session, not only the bot the thread was opened for -- the "session table"
 * the orchestrator's comment on `runtime_session_id` asked for. Existing DM
 * sessions are copied in, so nothing resumes cold.
 *
 * `message_fts` and `thread_fts` hold their own copy of the text (rowid = the
 * row's rowid), so an update rewrites one row rather than needing the old text
 * back, which a streamed reply changes many times. A body or title that is
 * empty is not indexed.
 */
const V30 = `
CREATE TABLE thread_session (
  thread_id          TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  bot_id             TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  runtime_session_id TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  PRIMARY KEY (thread_id, bot_id)
);
INSERT INTO thread_session (thread_id, bot_id, runtime_session_id, updated_at)
  SELECT id, bot_id, runtime_session_id, last_active_at FROM thread WHERE runtime_session_id IS NOT NULL;

ALTER TABLE message ADD COLUMN decided_at TEXT;
ALTER TABLE thread ADD COLUMN cleared_at TEXT;
ALTER TABLE workspace ADD COLUMN history_retention_days INTEGER;

CREATE VIRTUAL TABLE message_fts USING fts5(body, tokenize='porter unicode61');
INSERT INTO message_fts(rowid, body) SELECT rowid, body_md FROM message WHERE body_md <> '';
CREATE TRIGGER message_fts_ai AFTER INSERT ON message WHEN new.body_md <> '' BEGIN
  INSERT INTO message_fts(rowid, body) VALUES (new.rowid, new.body_md);
END;
CREATE TRIGGER message_fts_au AFTER UPDATE OF body_md ON message BEGIN
  DELETE FROM message_fts WHERE rowid = old.rowid;
  INSERT INTO message_fts(rowid, body) SELECT new.rowid, new.body_md WHERE new.body_md <> '';
END;
CREATE TRIGGER message_fts_ad AFTER DELETE ON message BEGIN
  DELETE FROM message_fts WHERE rowid = old.rowid;
END;

CREATE VIRTUAL TABLE thread_fts USING fts5(title, tokenize='porter unicode61');
INSERT INTO thread_fts(rowid, title) SELECT rowid, title FROM thread WHERE title <> '';
CREATE TRIGGER thread_fts_ai AFTER INSERT ON thread WHEN new.title <> '' BEGIN
  INSERT INTO thread_fts(rowid, title) VALUES (new.rowid, new.title);
END;
CREATE TRIGGER thread_fts_au AFTER UPDATE OF title ON thread BEGIN
  DELETE FROM thread_fts WHERE rowid = old.rowid;
  INSERT INTO thread_fts(rowid, title) SELECT new.rowid, new.title WHERE new.title <> '';
END;
CREATE TRIGGER thread_fts_ad AFTER DELETE ON thread BEGIN
  DELETE FROM thread_fts WHERE rowid = old.rowid;
END;
`;

/**
 * Memory as items (see core/src/memory.ts). One row per line of a bot's notes
 * or the workspace's knowledge, plus items with no text behind them (thread
 * scope here; user scope in its own file, `me/memory.db`, with this same DDL).
 *
 * `memory_fts` is an external-content index over `text`, kept current by the
 * three triggers, so a search never reads a stale copy. Forgotten items stay
 * in the table (their history is the point) and are filtered out by queries.
 */
export const MEMORY_DDL = `
CREATE TABLE IF NOT EXISTS memory_item (
  id            TEXT PRIMARY KEY,
  scope         TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'fact',
  text          TEXT NOT NULL,
  pinned        INTEGER NOT NULL DEFAULT 0,
  source        TEXT NOT NULL DEFAULT 'edit',
  source_ref    TEXT,
  ord           INTEGER NOT NULL DEFAULT 0,
  created_by_kind TEXT NOT NULL DEFAULT 'person',
  created_by_id TEXT NOT NULL DEFAULT 'owner',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  expires_at    TEXT,
  forgotten_at  TEXT,
  last_used_at  TEXT,
  use_count     INTEGER NOT NULL DEFAULT 0,
  confidence    REAL,
  evidence_json TEXT
);
CREATE INDEX IF NOT EXISTS memory_item_scope_idx ON memory_item(scope, scope_id, forgotten_at, ord);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  text, content='memory_item', content_rowid='rowid', tokenize='porter unicode61'
);
CREATE TRIGGER IF NOT EXISTS memory_item_ai AFTER INSERT ON memory_item BEGIN
  INSERT INTO memory_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER IF NOT EXISTS memory_item_ad AFTER DELETE ON memory_item BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER IF NOT EXISTS memory_item_au AFTER UPDATE OF text ON memory_item BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
  INSERT INTO memory_fts(rowid, text) VALUES (new.rowid, new.text);
END;

CREATE TABLE IF NOT EXISTS memory_event (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES memory_item(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  actor_kind  TEXT NOT NULL,
  actor_id    TEXT NOT NULL,
  run_id      TEXT,
  before_text TEXT,
  after_text  TEXT,
  at          TEXT NOT NULL,
  source      TEXT,
  source_ref  TEXT
);
CREATE INDEX IF NOT EXISTS memory_event_item_idx ON memory_event(item_id, at);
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
    name: 'step_savings_baseline',
    up: (db) => {
      db.exec(V4);
    },
  },
  {
    version: 5,
    name: 'skills',
    up: (db) => {
      db.exec(V5);
    },
  },
  {
    version: 6,
    name: 'channel_conversations',
    up: (db) => {
      db.exec(V6);
    },
  },
  {
    version: 7,
    name: 'dispatch_on_the_record',
    up: (db) => {
      db.exec(V7);
    },
  },
  {
    version: 8,
    name: 'attachments',
    up: (db) => {
      db.exec(V8);
    },
  },
  {
    version: 9,
    name: 'repos',
    up: (db) => {
      db.exec(V9);
    },
  },
  {
    version: 10,
    name: 'who_was_watching',
    up: (db) => {
      db.exec(V10);
    },
  },
  {
    version: 11,
    name: 'skill_source_thread',
    up: (db) => {
      db.exec(V11);
    },
  },
  {
    version: 12,
    name: 'channel_archived',
    up: (db) => {
      db.exec(V12);
    },
  },
  {
    version: 13,
    name: 'thread_skill_hint',
    up: (db) => {
      db.exec(V13);
    },
  },
  {
    version: 14,
    name: 'artifact_files',
    up: (db) => {
      db.exec(V14);
    },
  },
  {
    version: 15,
    name: 'connector_check',
    up: (db) => {
      db.exec(V15);
    },
  },
  {
    version: 16,
    name: 'memory_budget',
    up: (db) => {
      db.exec(V16);
    },
  },
  {
    version: 17,
    name: 'routine_miss',
    up: (db) => {
      db.exec(V17);
    },
  },
  {
    version: 18,
    name: 'tool_call_injection',
    up: (db) => {
      db.exec(V18);
    },
  },
  {
    version: 19,
    name: 'repo_kind',
    up: (db) => {
      db.exec(V19);
    },
  },
  {
    version: 20,
    name: 'repo_network_allow',
    up: (db) => {
      db.exec(V20);
    },
  },
  {
    version: 21,
    name: 'triggers',
    up: (db) => {
      db.exec(V21);
    },
  },
  {
    version: 22,
    name: 'bot_avatar',
    /*
     * A picture again, eighteen versions after v3 dropped the monogram column.
     *
     * Not a revival of what v3 removed: that held two letters or an emoji, and
     * nothing reads those. v3's drop was best-effort, so a database whose drop
     * failed still has the old column -- with monograms in it that are not
     * valid avatars. Cleared rather than re-added, so both paths end with the
     * same column holding nothing, and every bot keeps its generated mark
     * until somebody chooses otherwise.
     */
    up: (db) => {
      const cols = db.prepare("SELECT name FROM pragma_table_info('bot')").all() as Array<{ name: string }>;
      if (cols.some((c) => c.name === 'avatar')) db.exec('UPDATE bot SET avatar = NULL');
      else db.exec('ALTER TABLE bot ADD COLUMN avatar TEXT');
    },
  },
  {
    version: 23,
    name: 'workspace_logo',
    /* The letterhead on exported documents. Nullable: most workspaces have none. */
    up: (db) => {
      db.exec('ALTER TABLE workspace ADD COLUMN logo TEXT');
    },
  },
  {
    version: 24,
    name: 'workspace_named_lobstack',
    /*
     * The app was called Lob Bot until 0.8.0, and a first run named its
     * workspace after the app. So every install carries a workspace called
     * "Lob Bot" that nobody chose -- that is the one renamed. A name somebody
     * typed is theirs, including "Lob Bot" typed on purpose, but the two cannot
     * be told apart and the default is overwhelmingly the likelier; anything
     * else is left exactly as it is. The registry's index caches this name and
     * the workspace manager refreshes it from here on open.
     */
    up: (db) => {
      db.prepare('UPDATE workspace SET name = ? WHERE name = ?').run('Lobstack', 'Lob Bot');
    },
  },
  {
    version: 25,
    name: 'who_did_it',
    up: (db) => {
      db.exec(V25);
    },
  },
  {
    version: 26,
    name: 'decided_via',
    up: (db) => {
      db.exec(V26);
    },
  },
  {
    version: 27,
    name: 'tables_and_clients',
    up: (db) => {
      db.exec(V27);
    },
  },
  {
    version: 28,
    name: 'trigger_sources',
    up: (db) => {
      db.exec(V28);
    },
  },
  {
    version: 29,
    name: 'memory_items',
    /*
     * Every non-blank line of every bot's notes and of the workspace's
     * knowledge becomes an item, in order, attributed to the migration. The
     * texts themselves are not touched: they stay what people read and edit,
     * and the items mirror them from here on (see core/src/memory.ts).
     */
    up: (db) => {
      db.exec(MEMORY_DDL);
      backfillMemory(db);
    },
  },
  {
    version: 30,
    name: 'history',
    up: (db) => {
      db.exec(V30);
    },
  },
  {
    version: 31,
    name: 'thinking_dial',
    /* E3: the full reasoning of a think step, a bot's default effort, and the effort a run used. */
    up: (db) => {
      db.exec(`
        ALTER TABLE step ADD COLUMN reasoning TEXT;
        ALTER TABLE bot ADD COLUMN thinking_default TEXT;
        ALTER TABLE run ADD COLUMN effort TEXT;
      `);
    },
  },
  {
    version: 32,
    name: 'jobs',
    /*
     * Delegated work (E4; core/src/jobs.ts). A job runs in a thread of its own
     * and has a card -- a message carrying its id -- in the conversation it
     * came from. Deleting either thread leaves the job, so its history and
     * cost stay findable.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE job (
          id                  TEXT PRIMARY KEY,
          title               TEXT NOT NULL,
          brief               TEXT NOT NULL,
          owner_bot_id        TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
          thread_id           TEXT REFERENCES thread(id) ON DELETE SET NULL,
          origin_thread_id    TEXT REFERENCES thread(id) ON DELETE SET NULL,
          origin_message_id   TEXT REFERENCES message(id) ON DELETE SET NULL,
          origin              TEXT NOT NULL DEFAULT 'person',
          from_bot_id         TEXT REFERENCES bot(id) ON DELETE SET NULL,
          status              TEXT NOT NULL DEFAULT 'planning',
          plan_json           TEXT,
          auto_approve_plan   INTEGER NOT NULL DEFAULT 0,
          plan_approved_at    TEXT,
          result_summary      TEXT,
          review_note         TEXT,
          created_at          TEXT NOT NULL,
          updated_at          TEXT NOT NULL,
          finished_at         TEXT
        );
        CREATE INDEX job_status_idx ON job(status, updated_at);
        CREATE INDEX job_thread_idx ON job(thread_id);
        CREATE INDEX job_origin_idx ON job(origin_thread_id);
        ALTER TABLE message ADD COLUMN job_id TEXT REFERENCES job(id) ON DELETE SET NULL;
      `);
    },
  },
  {
    version: 33,
    name: 'artifact_versions',
    /*
     * Every artifact joins a version series (E5): the same bot posting the
     * same name again, a person editing it, a revision asked for on a
     * selection. Existing rows are put into series the way Library already
     * grouped them -- same bot, same name, oldest first -- so every existing
     * artifact and version keeps its place.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE artifact ADD COLUMN series_id TEXT;
        ALTER TABLE artifact ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE artifact ADD COLUMN author TEXT NOT NULL DEFAULT 'bot';
        CREATE INDEX artifact_series_idx ON artifact(series_id, version);
      `);
      const rows = db
        .prepare(
          `SELECT a.id, a.name, r.bot_id FROM artifact a JOIN run r ON r.id = a.run_id
            ORDER BY a.created_at ASC, a.rowid ASC`,
        )
        .all() as Array<{ id: string; name: string; bot_id: string }>;
      const series = new Map<string, { id: string; n: number }>();
      const set = db.prepare('UPDATE artifact SET series_id = ?, version = ? WHERE id = ?');
      for (const r of rows) {
        const key = r.name.trim() ? `${r.bot_id}\u0000${r.name.trim().toLowerCase()}` : `id\u0000${r.id}`;
        const s = series.get(key);
        if (s) {
          s.n += 1;
          set.run(s.id, s.n, r.id);
        } else {
          series.set(key, { id: r.id, n: 1 });
          set.run(r.id, 1, r.id);
        }
      }
      // Artifacts with no run row (none should exist) still get a series of their own.
      db.exec('UPDATE artifact SET series_id = id WHERE series_id IS NULL');
    },
  },
  {
    version: 34,
    name: 'message_route',
    /*
     * The router (E6): how a person's message was read -- chat, delegate or
     * create -- kept on the message so the chip can show it and a change made
     * with the chip is a record, not a guess (feedback for E7). And whether
     * the workspace lets the light model route what the rules are unsure of.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE message ADD COLUMN route_json TEXT;
        ALTER TABLE workspace ADD COLUMN route_with_model INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 35,
    name: 'taste',
    /*
     * Taste (E7): what the person did -- edits with their before and after,
     * thumbs, deny reasons, corrections, reviews, reroutes -- and the
     * preferences proposed from it, which are kept only when the person says
     * so (a kept one becomes a memory item of kind `taste`).
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE feedback_event (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          bot_id TEXT,
          message_id TEXT,
          artifact_id TEXT,
          job_id TEXT,
          text TEXT NOT NULL DEFAULT '',
          before_text TEXT,
          after_text TEXT,
          created_at TEXT NOT NULL,
          read_at TEXT
        );
        CREATE INDEX feedback_event_bot_idx ON feedback_event(bot_id, read_at, created_at);
        CREATE TABLE taste_proposal (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
          bot_id TEXT,
          text TEXT NOT NULL,
          evidence_json TEXT NOT NULL DEFAULT '[]',
          source TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'proposed',
          memory_id TEXT,
          created_at TEXT NOT NULL,
          decided_at TEXT
        );
        CREATE INDEX taste_proposal_bot_idx ON taste_proposal(bot_id, status);
      `);
    },
  },
  {
    version: 36,
    name: 'computer_use',
    /*
     * Computer and browser use (E8). A picture of the browser after each step
     * that acted on it; an audit row for every desktop action (what, on which
     * app, the screen before and after, the approval that allowed it); and the
     * workspace's Labs switch for desktop control, off.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE step ADD COLUMN screenshot_sha TEXT;
        ALTER TABLE workspace ADD COLUMN labs_desktop INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE workspace ADD COLUMN desktop_apps_json TEXT NOT NULL DEFAULT '[]';
        CREATE TABLE computer_action (
          id TEXT PRIMARY KEY,
          run_id TEXT,
          bot_id TEXT,
          tool TEXT NOT NULL,
          app TEXT NOT NULL DEFAULT '',
          detail_json TEXT NOT NULL DEFAULT '{}',
          outcome TEXT NOT NULL,
          error TEXT,
          approval_id TEXT,
          before_sha TEXT,
          after_sha TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX computer_action_run_idx ON computer_action(run_id, created_at);
      `);
    },
  },
  {
    version: 37,
    name: 'usage_ledger',
    /*
     * Spend that matches the vendor's dashboard (2026-10-01: the app showed
     * $0.17 for a month the key's provider billed $2.88).
     *
     * - `tokens_cache_write` on step and run: input written into the prompt
     *   cache, billed above the input rate and never recorded before.
     * - `model_call`: one row per model request, whatever made it -- a bot's
     *   turn, or the app's own side jobs (routing a message, learning taste),
     *   which had no run to hang off and so were never counted. No foreign
     *   keys: a request was billed whether or not its bot, run or thread
     *   still exists. `incomplete` marks a request that stopped part-way and
     *   was counted anyway, because the vendor bills what it read.
     * - Backfilled from the model-call steps already recorded, so this month's
     *   Spend does not restart at zero.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE step ADD COLUMN tokens_cache_write INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE run ADD COLUMN tokens_cache_write INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE model_call (
          id TEXT PRIMARY KEY,
          source TEXT NOT NULL DEFAULT 'turn',
          bot_id TEXT,
          run_id TEXT,
          step_id TEXT,
          model TEXT NOT NULL DEFAULT '',
          tokens_in INTEGER NOT NULL DEFAULT 0,
          tokens_out INTEGER NOT NULL DEFAULT 0,
          tokens_cached INTEGER NOT NULL DEFAULT 0,
          tokens_cache_write INTEGER NOT NULL DEFAULT 0,
          cost_usd REAL NOT NULL DEFAULT 0,
          cost_basis TEXT NOT NULL DEFAULT 'estimated',
          incomplete INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX model_call_created_idx ON model_call(created_at);
        CREATE INDEX model_call_bot_idx ON model_call(bot_id, created_at);
        INSERT INTO model_call (id, source, bot_id, run_id, step_id, model, tokens_in, tokens_out,
                                tokens_cached, tokens_cache_write, cost_usd, cost_basis, incomplete, created_at)
        SELECT 'mc_' || s.id, 'turn', r.bot_id, s.run_id, s.id, s.model, s.tokens_in, s.tokens_out,
               s.tokens_cached, 0, s.cost_usd, COALESCE(s.cost_basis, 'estimated'), 0, s.created_at
          FROM step s JOIN run r ON r.id = s.run_id
         WHERE s.model IS NOT NULL AND s.model <> '';
      `);
    },
  },
  {
    version: 38,
    name: 'workflows',
    /*
     * Automations in the canvas (core/src/canvas.ts).
     *
     * - `routine.catch_up`: what to do about times missed while the computer
     *   slept. 'ask' is how every routine behaved before, so it is the default.
     * - `routine.steps_json`: a workflow's steps. NULL is a one-step routine,
     *   which is every routine before this.
     * - `workflow_run`: one run of a workflow, with the steps as they were when
     *   it started (later edits do not rewrite history) and each step's state.
     * - `run.workflow_run_id`: the workflow run a step's run belongs to. SET
     *   NULL like `routine_id`: a run happened whether or not its record does.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE routine ADD COLUMN catch_up TEXT NOT NULL DEFAULT 'ask';
        ALTER TABLE routine ADD COLUMN steps_json TEXT;
        CREATE TABLE workflow_run (
          id          TEXT PRIMARY KEY,
          routine_id  TEXT NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
          thread_id   TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
          status      TEXT NOT NULL DEFAULT 'running',
          dry_run     INTEGER NOT NULL DEFAULT 0,
          steps_json  TEXT NOT NULL DEFAULT '[]',
          state_json  TEXT NOT NULL DEFAULT '[]',
          started_at  TEXT NOT NULL,
          ended_at    TEXT
        );
        CREATE INDEX workflow_run_routine_idx ON workflow_run(routine_id, started_at DESC);
        CREATE INDEX workflow_run_status_idx ON workflow_run(status);
        CREATE INDEX workflow_run_thread_idx ON workflow_run(thread_id);
        ALTER TABLE run ADD COLUMN workflow_run_id TEXT REFERENCES workflow_run(id) ON DELETE SET NULL;
        CREATE INDEX run_workflow_idx ON run(workflow_run_id);
        CREATE INDEX run_routine_started_idx ON run(routine_id, started_at DESC);
      `);
    },
  },
  {
    version: 39,
    name: 'dry_run',
    /*
     * Dry runs (canvas.ts): a run whose reads are real and whose acting calls
     * are only described. `run.dry_run` marks the run; `tool_call.simulated`
     * marks each call that was not made, whose result says what it would have
     * done. Both default to 0, which is what every run before this was.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE run ADD COLUMN dry_run INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE tool_call ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 40,
    name: 'agent_payments',
    /*
     * Agent payments (docs/specs/agent-payments.md), a Labs feature.
     *
     * `bot_wallet`: a bot's own wallet on one network -- its ADDRESS and its
     * spending rules. The key is not here: it is in the vault under
     * `wallet:<bot>:<network>`, and nothing that reads this table can sign.
     *
     * `chain_payment`: every payment a bot planned, from the plan to what the
     * receipt said. The plan (simulation, verdict) and the verification are
     * kept as written at the time, so the record says what the person was
     * shown, not what a later reading would say.
     *
     * `workspace.labs_payments`: the Labs switch. Off by default.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE bot_wallet (
          bot_id      TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
          network     TEXT NOT NULL,
          address     TEXT NOT NULL,
          rules_json  TEXT NOT NULL DEFAULT '{}',
          created_at  TEXT NOT NULL,
          updated_at  TEXT NOT NULL,
          PRIMARY KEY (bot_id, network)
        );
        CREATE TABLE chain_payment (
          id           TEXT PRIMARY KEY,
          bot_id       TEXT NOT NULL,
          run_id       TEXT,
          kind         TEXT NOT NULL,
          network      TEXT NOT NULL,
          asset        TEXT NOT NULL,
          amount       TEXT NOT NULL,
          amount_usd   REAL NOT NULL,
          from_address TEXT NOT NULL,
          pay_to       TEXT NOT NULL,
          host         TEXT,
          unattended   INTEGER NOT NULL DEFAULT 0,
          status       TEXT NOT NULL,
          plan_json    TEXT NOT NULL,
          tx_hash      TEXT,
          verification TEXT,
          created_at   TEXT NOT NULL,
          updated_at   TEXT NOT NULL
        );
        CREATE INDEX chain_payment_bot_idx ON chain_payment(bot_id, created_at DESC);
        CREATE INDEX chain_payment_run_idx ON chain_payment(run_id);
        ALTER TABLE workspace ADD COLUMN labs_payments INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 41,
    name: 'github_connector_http',
    /*
     * The GitHub connector moved from `npx @modelcontextprotocol/server-github`
     * (deprecated, and a download plus a working Node on first start) to
     * GitHub's own hosted server over HTTPS (#167). The spec is rebuilt from
     * the kind and the vaulted token on every run, so the same token keeps
     * working with nothing to re-enter; only the row's recorded transport,
     * which the window reads, has to follow. The old stdio check verdict says
     * nothing about the new server, so it is cleared to "not tested yet".
     */
    up: (db) => {
      db.exec(`
        UPDATE connector
           SET transport = 'http', check_outcome = NULL, checked_at = NULL,
               status = 'ready',
               status_message = 'Now connects through GitHub’s own server. Not tested yet.'
         WHERE kind = 'github' AND transport = 'stdio';
      `);
    },
  },
  {
    version: 42,
    name: 'run_outcomes',
    /*
     * Bots that learn, phase 1 (docs/specs/bots-that-learn.md): how each run
     * turned out, and a scorecard per bot per day.
     *
     * - `run.outcome`: core/src/outcomes.ts `classifyOutcome`. NULL while a
     *   run is going or waiting on an answer.
     * - `feedback_event.run_id`: the run a piece of feedback is about, so an
     *   edit or a correction can change that run's outcome.
     * - `bot_score_day`: one row per bot per local day, worked out again from
     *   the rows above whenever one of them changes. A cache, not a record:
     *   every number in it can be rebuilt (repos/scores.ts `rebuild`), which
     *   is what the open that applies this migration does.
     * - `workspace.labs_learning`: Settings → Labs → "Bots that learn". On.
     *
     * No backfill in SQL here: the rules are in TypeScript, and a migration
     * that copied them would be a second definition of "finished" that only
     * old databases ever ran.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE run ADD COLUMN outcome TEXT;
        CREATE INDEX run_bot_ended_idx ON run(bot_id, ended_at);
        ALTER TABLE feedback_event ADD COLUMN run_id TEXT;
        CREATE INDEX feedback_event_run_idx ON feedback_event(run_id);
        CREATE INDEX feedback_event_created_idx ON feedback_event(bot_id, created_at);
        CREATE TABLE bot_score_day (
          bot_id                 TEXT NOT NULL,
          day                    TEXT NOT NULL,
          runs                   INTEGER NOT NULL DEFAULT 0,
          finished               INTEGER NOT NULL DEFAULT 0,
          finished_with_changes  INTEGER NOT NULL DEFAULT 0,
          denied                 INTEGER NOT NULL DEFAULT 0,
          failed                 INTEGER NOT NULL DEFAULT 0,
          stopped                INTEGER NOT NULL DEFAULT 0,
          abandoned              INTEGER NOT NULL DEFAULT 0,
          approvals              INTEGER NOT NULL DEFAULT 0,
          approved_unedited      INTEGER NOT NULL DEFAULT 0,
          corrections            INTEGER NOT NULL DEFAULT 0,
          thumbs_up              INTEGER NOT NULL DEFAULT 0,
          thumbs_down            INTEGER NOT NULL DEFAULT 0,
          cost_usd               REAL NOT NULL DEFAULT 0,
          active_minutes         REAL NOT NULL DEFAULT 0,
          PRIMARY KEY (bot_id, day)
        );
        ALTER TABLE workspace ADD COLUMN labs_learning INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    version: 43,
    name: 'improvements',
    /*
     * Bots that learn, step 2 (docs/specs/bots-that-learn.md): review after
     * work, the Improvements list, and memory that holds up.
     *
     * - `improvement`: every change to how a bot behaves, as a proposal with
     *   evidence that a person keeps, edits or rejects (core/src/improvements.ts).
     *   Taste's proposals move in as `kind = 'taste'`, and `taste_proposal`
     *   stays one more release as a read-only view over them.
     * - `tool_call.trust`: 'external' for a result from outside this app
     *   (core/src/review.ts `toolTrust`), backfilled by tool name. A review never
     *   learns from external content alone.
     * - `memory_item.confidence` and `evidence_json`: what a kept improvement
     *   was learned from; `memory_event.source` and `source_ref`: what made a
     *   change ('improvement' and its id), which is how Undo finds it. The `client` and `repo` scopes and the `episode` kind
     *   need no change here: scope and kind are checked in TypeScript, not by
     *   CHECK constraints.
     * - Per bot: learning on or off, a daily learning budget ($0.05), and when
     *   it last reviewed. Per workspace: Labs → "Suggest improvements", on.
     *
     * Step 3 of the same feature takes migration 44.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE improvement (
          id            TEXT PRIMARY KEY,
          bot_id        TEXT,
          scope         TEXT NOT NULL,
          scope_id      TEXT,
          kind          TEXT NOT NULL,
          target_id     TEXT,
          before_text   TEXT,
          after_text    TEXT NOT NULL,
          rationale     TEXT NOT NULL DEFAULT '',
          evidence_json TEXT NOT NULL DEFAULT '[]',
          confidence    REAL NOT NULL DEFAULT 0.5,
          source        TEXT NOT NULL,
          status        TEXT NOT NULL DEFAULT 'proposed',
          created_at    TEXT NOT NULL,
          decided_at    TEXT,
          decided_by    TEXT,
          applied_ref   TEXT,
          replay_json   TEXT
        );
        CREATE INDEX improvement_bot_status_idx ON improvement(bot_id, status);
        CREATE INDEX improvement_status_created_idx ON improvement(status, created_at);

        ALTER TABLE tool_call ADD COLUMN trust TEXT NOT NULL DEFAULT 'internal';

        ALTER TABLE bot ADD COLUMN learning_enabled INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE bot ADD COLUMN learning_budget_usd REAL NOT NULL DEFAULT 0.05;
        ALTER TABLE bot ADD COLUMN last_review_at TEXT;
        ALTER TABLE workspace ADD COLUMN labs_learning_improvements INTEGER NOT NULL DEFAULT 1;
      `);
      /* The same rule as capture (core/src/review.ts toolTrust), by name. */
      const untrusted = [...UNTRUSTED_LOCAL_TOOLS];
      db.prepare(
        `UPDATE tool_call SET trust = 'external'
          WHERE server <> 'harness' OR tool IN (${untrusted.map(() => '?').join(',')})`,
      ).run(...untrusted);
      ensureMemoryColumns(db);
      moveTasteToImprovements(db);
      db.exec(`
        DROP TABLE taste_proposal;
        CREATE VIEW taste_proposal AS
          SELECT id, scope, bot_id, after_text AS text, evidence_json, rationale AS source,
                 CASE status WHEN 'rejected' THEN 'dismissed' WHEN 'edited' THEN 'kept' ELSE status END AS status,
                 applied_ref AS memory_id, created_at, decided_at
            FROM improvement WHERE kind = 'taste';
      `);
    },
  },
  {
    version: 44,
    name: 'skill_versions',
    /*
     * Bots that learn, step 3 (#90): every skill keeps its history, and the
     * replay test keeps its reports.
     *
     * - `skill_version`: one row per saved state of a skill's words. Written
     *   by the skill repo on every change of title, description or body, so no
     *   save path can skip it. Never updated: a restore is a new row. Local
     *   only; shared workspaces sync the current body, not this.
     * - `skill.current_version`: the `n` whose words are in `skill.body`.
     * - Backfill: version 1 of every existing skill, `source = 'import'`.
     * - `replay_report`: what a replay found (core/src/replay.ts). Its cases
     *   hold the outputs, because the scratch threads they ran in are deleted.
     *
     * 44, not 43: step 2 of bots that learn takes 43 in parallel. The runner
     * applies any version it has not recorded, so they land in either order.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE skill_version (
          id             TEXT PRIMARY KEY,
          skill_id       TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
          n              INTEGER NOT NULL,
          title          TEXT NOT NULL DEFAULT '',
          description    TEXT NOT NULL DEFAULT '',
          body           TEXT NOT NULL DEFAULT '',
          created_at     TEXT NOT NULL,
          created_by     TEXT,
          source         TEXT NOT NULL,
          improvement_id TEXT
        );
        CREATE UNIQUE INDEX skill_version_n_idx ON skill_version(skill_id, n);
        ALTER TABLE skill ADD COLUMN current_version INTEGER;
        INSERT INTO skill_version (id, skill_id, n, title, description, body, created_at, created_by, source, improvement_id)
          SELECT 'skv_' || substr(id, 5), id, 1, title, description, body, updated_at, NULL, 'import', NULL FROM skill;
        UPDATE skill SET current_version = 1;
        CREATE TABLE replay_report (
          id          TEXT PRIMARY KEY,
          bot_id      TEXT NOT NULL,
          change_json TEXT NOT NULL,
          cases_json  TEXT NOT NULL DEFAULT '[]',
          better      INTEGER NOT NULL DEFAULT 0,
          worse       INTEGER NOT NULL DEFAULT 0,
          ties        INTEGER NOT NULL DEFAULT 0,
          cost_usd    REAL NOT NULL DEFAULT 0,
          note        TEXT,
          created_at  INTEGER NOT NULL
        );
        CREATE INDEX replay_report_bot_idx ON replay_report(bot_id, created_at);
      `);
    },
  },
  {
    version: 45,
    name: 'earned_autonomy',
    /*
     * Bots that learn, step 4 (docs/specs/earned-autonomy.md): a bot that keeps
     * getting a clean yes for the same call offers to stop asking.
     *
     * - `trust_record`: one row per bot per call shape -- the "Always allow"
     *   key (core/src/autonomy.ts `shapeOf`) -- with how it has gone. A cache:
     *   worked out again from `approval`, `feedback_event` and `run` whenever
     *   one of them changes (repos/trust.ts), and rebuilt in full by the open
     *   that applies this migration.
     * - `autonomy_grant`: a permission a person kept. Never synced: grants are
     *   local to the machine that kept them, like proposals.
     * - `workspace.labs_learning_autonomy`, `bot.autonomy_enabled`: the
     *   switches. On.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE trust_record (
          bot_id            TEXT NOT NULL,
          fingerprint       TEXT NOT NULL,
          kind              TEXT NOT NULL,
          server            TEXT,
          target            TEXT NOT NULL,
          action_class      TEXT NOT NULL,
          label             TEXT NOT NULL,
          approved          INTEGER NOT NULL DEFAULT 0,
          approved_unedited INTEGER NOT NULL DEFAULT 0,
          edited            INTEGER NOT NULL DEFAULT 0,
          denied            INTEGER NOT NULL DEFAULT 0,
          corrected         INTEGER NOT NULL DEFAULT 0,
          failed_after      INTEGER NOT NULL DEFAULT 0,
          days              INTEGER NOT NULL DEFAULT 0,
          streak            INTEGER NOT NULL DEFAULT 0,
          streak_days       INTEGER NOT NULL DEFAULT 0,
          streak_ids_json   TEXT NOT NULL DEFAULT '[]',
          last_at           TEXT,
          last_problem_at   TEXT,
          updated_at        TEXT NOT NULL,
          PRIMARY KEY (bot_id, fingerprint)
        );
        CREATE TABLE autonomy_grant (
          id             TEXT PRIMARY KEY,
          bot_id         TEXT NOT NULL,
          fingerprint    TEXT NOT NULL,
          action_class   TEXT NOT NULL,
          label          TEXT NOT NULL,
          attended_only  INTEGER NOT NULL DEFAULT 0,
          granted_at     TEXT NOT NULL,
          granted_by     TEXT,
          expires_at     TEXT,
          improvement_id TEXT,
          revoked_at     TEXT,
          revoked_reason TEXT,
          uses           INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX autonomy_grant_bot_idx ON autonomy_grant(bot_id, fingerprint);
        CREATE INDEX approval_bot_target_idx ON approval(bot_id, kind, target);
        ALTER TABLE workspace ADD COLUMN labs_learning_autonomy INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE bot ADD COLUMN autonomy_enabled INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    version: 46,
    name: 'trigger_inbox',
    /*
     * The inbox is the durable hand-off between lobstack.ai and the local
     * trigger poller.  It originally shipped alongside the trigger columns in
     * v28; keep this explicit migration for databases created during the
     * interim rollout where those columns were present but the inbox table was
     * not.  IF NOT EXISTS makes it safe for databases that already received
     * the v28 table.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS trigger_inbox_event (
          id            TEXT PRIMARY KEY,
          inbox_id      TEXT NOT NULL,
          received_at   TEXT NOT NULL,
          content_type  TEXT NOT NULL DEFAULT '',
          headers_json  TEXT NOT NULL DEFAULT '{}',
          body          TEXT,
          stored_at     TEXT NOT NULL,
          handled_at    TEXT
        );
        CREATE INDEX IF NOT EXISTS trigger_inbox_event_open_idx
          ON trigger_inbox_event(handled_at, stored_at);
      `);
    },
  },
  {
    version: 47,
    name: 'job_decision',
    /*
     * Performance (core/src/metrics.ts): every answer a person gives a
     * delegated job -- to its plan (approve, edit, cancel) and to its result
     * (accept, request changes, discard) -- one row each, never rewritten.
     *
     * Reviews were already heard as feedback (`accept`, `reject`,
     * `correction` with a job id), so those are copied in and the history
     * starts where it really does. Plans left no record before this, so their
     * counts start now; nothing is guessed for them.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE job_decision (
          id          TEXT PRIMARY KEY,
          job_id      TEXT NOT NULL,
          bot_id      TEXT NOT NULL,
          stage       TEXT NOT NULL,
          action      TEXT NOT NULL,
          created_at  TEXT NOT NULL
        );
        CREATE INDEX job_decision_bot_idx ON job_decision(bot_id, created_at);
        CREATE INDEX job_decision_created_idx ON job_decision(created_at);
        INSERT INTO job_decision (id, job_id, bot_id, stage, action, created_at)
          SELECT 'jdc_' || f.id, f.job_id, COALESCE(f.bot_id, j.owner_bot_id), 'review',
                 CASE f.kind WHEN 'accept' THEN 'accept' WHEN 'reject' THEN 'discard' ELSE 'changes' END,
                 f.created_at
            FROM feedback_event f LEFT JOIN job j ON j.id = f.job_id
           WHERE f.job_id IS NOT NULL AND f.kind IN ('accept', 'reject', 'correction')
             AND COALESCE(f.bot_id, j.owner_bot_id) IS NOT NULL;
      `);
    },
  },
  {
    version: 48,
    name: 'approval_rules',
    /*
     * Clearer permissions (core/src/approvalRules.ts): an agent's own approval
     * rules, in order, and the connector tools turned off for it. Both JSON
     * lists on the bot, empty by default, so every existing agent has no
     * rules and every tool it had, and decides exactly as it did before.
     * `approval_policy` stays as it is: the three settings are the presets the
     * rules sit on.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE bot ADD COLUMN approval_rules TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE bot ADD COLUMN tools_off TEXT NOT NULL DEFAULT '[]';
      `);
    },
  },
  {
    version: 49,
    name: 'model_routing',
    /*
     * Clearer and deeper model routing (modelRouting.ts). Three JSON columns,
     * each null by default, and null is exactly how everything ran before:
     *
     * - `bot.routing_json`: the agent's preset and its own limits.
     * - `workspace.routing_json`: the limits every agent starts from.
     * - `run.route_json`: which model wrote the reply and why, from the
     *   engine's own report of the last model call.
     *
     * 49 sits after 48 (approval rules); `migrate` runs every unrecorded
     * migration whatever order they land in.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE bot ADD COLUMN routing_json TEXT;
        ALTER TABLE workspace ADD COLUMN routing_json TEXT;
        ALTER TABLE run ADD COLUMN route_json TEXT;
      `);
    },
  },
  {
    version: 50,
    name: 'message_relay',
    /*
     * A person's message to several agents runs them in turn (core `Relay`,
     * server relay.ts). The plan and where each step is, as JSON on that
     * message. Null for every message that addressed one agent, which is how
     * all of them ran before.
     */
    up: (db) => {
      db.exec('ALTER TABLE message ADD COLUMN relay_json TEXT');
    },
  },
  {
    version: 51,
    name: 'message_ask',
    /*
     * An agent's question with choices (`ask_human`), as JSON on the agent's
     * own reply, so the chat can show the choices as buttons. It used to be a
     * separate system message ("<name> needs an answer") under a reply that
     * said it was waiting; Brandon, 2026-10-29: ask like a person, in the
     * conversation, with the answers as options when there are some.
     */
    up: (db) => {
      db.exec('ALTER TABLE message ADD COLUMN ask_json TEXT');
    },
  },
  {
    version: 52,
    name: 'channel_team',
    /*
     * A channel as a team (tasks/2026-10-29-agent-channels.md): what it is
     * for, its shared brief, its lead, whether members speak up, and its daily
     * summary routine. Defaults are how every channel behaved before: no
     * purpose, no brief, the first member leads, nobody offers, no summary.
     *
     * `message.part_of`: a member's part of a team run, pointing at the lead's
     * message it belongs to. Null for every message before it. Both in one
     * migration because they are one piece of work.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE channel ADD COLUMN purpose TEXT NOT NULL DEFAULT '';
        ALTER TABLE channel ADD COLUMN brief_json TEXT;
        ALTER TABLE channel ADD COLUMN lead_bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL;
        ALTER TABLE channel ADD COLUMN proactive INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE channel ADD COLUMN digest_routine_id TEXT;
        ALTER TABLE message ADD COLUMN part_of TEXT;
      `);
    },
  },
  {
    version: 53,
    name: 'folder_grant',
    /*
     * "Allow this folder for <agent>" on a card asking to read a file on the
     * person's computer (core localFiles.ts): the folder, for that agent,
     * until Settings › Permissions takes it back. The path is the real one,
     * symlinks resolved, as the card showed it.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE folder_grant (
          id         TEXT PRIMARY KEY,
          bot_id     TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
          path       TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (bot_id, path)
        );
        CREATE INDEX folder_grant_bot_idx ON folder_grant(bot_id);
      `);
    },
  },
  {
    version: 54,
    name: 'milestone',
    /*
     * Install-to-first-answer (core firstAnswer.ts). One row per moment, the
     * key its primary key and written only with INSERT OR IGNORE, so a moment
     * once recorded is never overwritten.
     *
     * A fresh database has no workspace yet when this runs: `ensureWorkspace`
     * writes `workspace_created` beside the row it makes, and the orchestrator
     * writes `first_answer`. An older database is backfilled from what it
     * already has, marked `backfill` so the figure is shown but never sent:
     * the workspace's own created_at, and the end of the first run that
     * counts as an answer (`countsAsFirstAnswer`, in SQL) and whose reply was
     * not given a thumbs-down.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE milestone (
          key    TEXT PRIMARY KEY,
          at     TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'live',
          ref    TEXT
        );
        INSERT OR IGNORE INTO milestone (key, at, source)
          SELECT 'workspace_created', created_at, 'backfill' FROM workspace ORDER BY created_at ASC LIMIT 1;
        INSERT OR IGNORE INTO milestone (key, at, source, ref)
          SELECT 'first_answer', r.ended_at, 'backfill', m.id
            FROM run r JOIN message m ON m.id = r.message_id
           WHERE r.status = 'done' AND r.initiator = 'person' AND r.dry_run = 0
             AND r.ended_at IS NOT NULL
             AND TRIM(m.body_md) <> '' AND m.body_md <> '_No reply._'
             AND m.ask_json IS NULL
             AND NOT EXISTS (SELECT 1 FROM feedback_event f WHERE f.message_id = m.id AND f.kind = 'thumb_down')
           ORDER BY r.ended_at ASC, r.rowid ASC LIMIT 1;
      `);
    },
  },
  {
    version: 55,
    name: 'approval_irreversible',
    /*
     * Whether a yes cannot be taken back (core irreversible.ts), decided by
     * the daemon when the request is made, so the card's "This can't be
     * undone." is never a guess from the tool's name. NULL on every row
     * written before: unknown, and the window falls back to the name.
     */
    up: (db) => {
      db.exec('ALTER TABLE approval ADD COLUMN irreversible INTEGER');
    },
  },
  {
    version: 56,
    name: 'tool_call_arg_check',
    /*
     * What checking a call's arguments took (core runtime.ts `ArgCheck`):
     * 'repaired', 'invalid' (never run) or 'retried'. NULL when they were
     * right first time, and on every row written before. There so how often
     * models get tool arguments wrong is one query, not a guess:
     *   SELECT arg_check, COUNT(*) FROM tool_call GROUP BY arg_check;
     */
    up: (db) => {
      db.exec('ALTER TABLE tool_call ADD COLUMN arg_check TEXT');
    },
  },
  {
    version: 57,
    name: 'thread_session_taint',
    /*
     * What an engine session has read from outside (core taint.ts): the one
     * line an approval card shows, or NULL while it has read nothing. Kept
     * with the session id because the content stays in the session's context
     * for as long as the session lives, across runs and restarts, and is
     * forgotten with it: a new session id, or the row deleted, starts clean.
     */
    up: (db) => {
      db.exec('ALTER TABLE thread_session ADD COLUMN taint TEXT');
    },
  },
  {
    version: 58,
    name: 'account_sync_tables',
    /*
     * Account sync's local state (phase 1 spec §5.1, repos/sync.ts). Nothing
     * here leaves the computer: these are the bookkeeping of what to push and
     * what was seen, not the items themselves.
     *
     * - `sync_outbox`: one row per item with a change not yet pushed. Marking
     *   an item again keeps one row and its place in the queue, sets a new
     *   `rev` (from a counter in sync_meta that never goes back, so a push that
     *   read older state never clears a newer change), and clears the failure
     *   count. `next_attempt_at` holds a failing item back; NULL is due now.
     * - `sync_item`: per item, its blinded id and the newest version, epoch,
     *   body hash and field versions seen. A lower version is never recorded
     *   (rollback, spec §1 guarantee 3). A deleted item keeps its row, flagged,
     *   at the tombstone's version, so an older live version is still refused.
     *   `sid` is unique: two local items never share a blinded id.
     * - `sync_meta`: the feed cursor, the outbox rev counter and the like.
     *   Keys live in the vault.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE sync_outbox (
          kind            TEXT NOT NULL,
          local_id        TEXT NOT NULL,
          dirty_at        TEXT NOT NULL,
          rev             INTEGER NOT NULL,
          attempts        INTEGER NOT NULL DEFAULT 0,
          last_error      TEXT,
          next_attempt_at TEXT,
          PRIMARY KEY (kind, local_id)
        );
        CREATE INDEX sync_outbox_queue_idx ON sync_outbox(attempts, dirty_at);
        CREATE TABLE sync_item (
          kind                TEXT NOT NULL,
          local_id            TEXT NOT NULL,
          sid                 TEXT NOT NULL,
          version             INTEGER NOT NULL,
          epoch               INTEGER NOT NULL,
          hash                TEXT NOT NULL,
          field_versions_json TEXT NOT NULL DEFAULT '{}',
          deleted             INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (kind, local_id)
        );
        CREATE UNIQUE INDEX sync_item_sid_idx ON sync_item(sid);
        CREATE TABLE sync_meta (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 59,
    name: 'account_sync_engine',
    /*
     * What the account sync engine (A3, server/src/accountSync) keeps beside
     * migration 58's tables. Forward only; nothing existing changes.
     *
     * - `sync_item.writer`: the device that first wrote an append-only item
     *   (a message, an artifact). Only it may write the item over a newer
     *   version; any other device takes theirs (phase 1 spec §5.3).
     * - `run.synced_from`: the device a run came from when it ran on another
     *   computer. NULL for a run that ran here. Such a run is shown, but is
     *   not this computer's work: it is not active here, and it is not in
     *   this computer's spend.
     * - `sync_parked`: items that arrived before what they refer to (a thread
     *   before its channel) or while a change of their own was waiting here.
     *   One row per item (the newest version), the envelope as it came:
     *   still sealed, so nothing readable is kept. A row goes only once the
     *   item has been dealt with.
     */
    up: (db) => {
      db.exec(`
        ALTER TABLE sync_item ADD COLUMN writer TEXT;
        ALTER TABLE run ADD COLUMN synced_from TEXT;
        CREATE TABLE sync_parked (
          sid           TEXT PRIMARY KEY,
          version       INTEGER NOT NULL,
          envelope_json TEXT NOT NULL,
          parked_at     TEXT NOT NULL
        );
        CREATE INDEX sync_parked_at_idx ON sync_parked(parked_at);
      `);
    },
  },
  {
    version: 60,
    name: 'bot_runtime',
    /*
     * What runs an agent gets a field of its own (core agentRuntime.ts,
     * docs/design/run-any-agent.md). Until now another agent program (Claude
     * Code, Codex, ...) was picked as the agent's model: `model_policy`'s
     * `primary` held `acp:<id>`. That moves to `runtime`, and the policy's
     * slots go back to the default models, which are read again only if the
     * agent is moved back to the workspace's runtime. The agent runs on
     * exactly what it ran on before.
     *
     * NULL: the workspace's runtime. The sync wire still carries the old
     * spelling (core sync/items.ts), so nothing changes for another computer.
     */
    up: (db) => {
      db.exec('ALTER TABLE bot ADD COLUMN runtime TEXT');
      const rows = db.prepare('SELECT id, model_policy FROM bot').all() as Array<{ id: string; model_policy: string | null }>;
      const write = db.prepare('UPDATE bot SET runtime = ?, model_policy = ? WHERE id = ?');
      for (const r of rows) {
        let policy: unknown;
        try {
          policy = r.model_policy ? JSON.parse(r.model_policy) : null;
        } catch {
          continue;
        }
        if (!policy || typeof policy !== 'object') continue;
        const moved = normalizeBotRuntime({ modelPolicy: policy as ModelPolicy, runtime: null });
        if (moved.modelPolicy === policy && moved.runtime === null) continue;
        write.run(moved.runtime ?? null, JSON.stringify(moved.modelPolicy), r.id);
      }
    },
  },
  {
    version: 61,
    name: 'outside_access',
    /*
     * "Use this agent from another app" (server outsideMcp.ts). One row per
     * agent. It follows 60 (`bot_runtime`).
     *
     * - `key_hash`: SHA-256 of the key, hex. The key itself is shown once and
     *   never stored. NULL is off: the door refuses this agent.
     * - `key_hint`: its last four characters, so a person can tell keys apart.
     * - `threads_json`: the conversations each outside app's runs go in, by the
     *   name it gives, so Claude Code's work lands in the same place each time.
     *
     * Never synced: account sync reads allow-listed tables only.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE outside_access (
          bot_id       TEXT PRIMARY KEY REFERENCES bot(id) ON DELETE CASCADE,
          key_hash     TEXT,
          key_hint     TEXT,
          created_at   TEXT,
          last_used_at TEXT,
          last_client  TEXT,
          threads_json TEXT NOT NULL DEFAULT '{}'
        );
      `);
    },
  },
  {
    version: 62,
    name: 'folder_grant_uses',
    /*
     * Settings › Permissions › Without asking says "used N times" for each
     * standing yes (core standing.ts). An earned permission counts its own
     * (autonomy_grant.uses); a folder allowed for an agent did not. One
     * counter, raised each time a read goes ahead because of the folder.
     */
    up: (db) => {
      db.exec('ALTER TABLE folder_grant ADD COLUMN uses INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: 63,
    name: 'astac_runs_days',
    /* How long an Astac agent's past runs are kept (core history.ts): 30 days unless changed, 0 for none, -1 until cleared. */
    up: (db) => {
      db.exec('ALTER TABLE workspace ADD COLUMN astac_runs_days INTEGER NOT NULL DEFAULT 30');
    },
  },
  {
    version: 64,
    name: 'agent_access_and_pause',
    /* Agents › Access and Pause (core agentAccess.ts). Null reads as what every agent already had. */
    up: (db) => {
      db.exec('ALTER TABLE bot ADD COLUMN access_json TEXT');
      db.exec('ALTER TABLE bot ADD COLUMN paused INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: 65,
    name: 'folder_grant_level',
    /*
     * Files, "Agents who can see it": read, read and save, or a file kept out
     * of a folder an agent may otherwise read (core localFiles.ts
     * `FileLevel`). Every row there was is a read, which is what it was.
     */
    up: (db) => {
      db.exec("ALTER TABLE folder_grant ADD COLUMN level TEXT NOT NULL DEFAULT 'read' CHECK (level IN ('none', 'read', 'save'))");
    },
  },
  {
    version: 66,
    name: 'desktop_spaces',
    /*
     * The desktop's workspaces (core space.ts), and which one a conversation
     * was started in. A conversation with no row is judged by its agent
     * (`homeSpaceOf`), so work from before this says what it always did.
     * Kept when a workspace is closed: its jobs stay with it.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE space (
          id         TEXT PRIMARY KEY,
          name       TEXT NOT NULL,
          wall       TEXT NOT NULL,
          folder     TEXT,
          bot_ids    TEXT,
          budget_usd REAL NOT NULL DEFAULT 0,
          keep       INTEGER NOT NULL DEFAULT 0,
          hush       TEXT NOT NULL DEFAULT 'all',
          closed_at  TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE space_thread (
          thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
          space_id  TEXT NOT NULL REFERENCES space(id)
        );
        CREATE INDEX space_thread_idx ON space_thread(space_id);
      `);
      db.prepare("INSERT INTO space (id, name, wall, created_at) VALUES ('main', 'Everyday', 'fold', ?)").run(new Date().toISOString());
    },
  },
  {
    version: 67,
    name: 'channel_plays',
    /*
     * The jobs a team knows how to run (core teams.ts `TeamPlay`), as the
     * person left them. Null on every team made before this: the team page
     * offers the ones its template has.
     */
    up: (db) => {
      db.exec('ALTER TABLE channel ADD COLUMN plays_json TEXT');
    },
  },
  {
    version: 68,
    name: 'alarm',
    /* Alarms, reminders and follow-ups (core alarms.ts). They go with the agent or the conversation they were set in. */
    up: (db) => {
      db.exec(`
        CREATE TABLE alarm (
          id         TEXT PRIMARY KEY,
          label      TEXT NOT NULL,
          at         TEXT NOT NULL,
          repeat     TEXT NOT NULL DEFAULT 'once',
          timezone   TEXT NOT NULL,
          bot_id     TEXT REFERENCES bot(id) ON DELETE CASCADE,
          thread_id  TEXT REFERENCES thread(id) ON DELETE CASCADE,
          then_md    TEXT,
          state      TEXT NOT NULL DEFAULT 'set',
          seen       INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 69,
    name: 'careful_mark',
    /*
     * Conversations, notes and tables with words from Gmail, Google Calendar,
     * Google Drive or QuickBooks in them (server careful.ts). Conversations
     * from before are marked by the calls they made.
     */
    up: (db) => {
      db.exec(`
        CREATE TABLE careful_mark (
          of_id TEXT NOT NULL,
          app   TEXT NOT NULL,
          at    TEXT NOT NULL,
          PRIMARY KEY (of_id, app)
        ) WITHOUT ROWID;
        INSERT OR IGNORE INTO careful_mark (of_id, app, at)
          SELECT DISTINCT run.thread_id, tool_call.server, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          FROM tool_call JOIN run ON run.id = tool_call.run_id
          WHERE tool_call.server IN ('gmail', 'google-calendar', 'google-drive', 'quickbooks');
      `);
    },
  },
];

/**
 * The columns migration 43 added to `memory_item`, on a database whose table
 * was made before them. Also run on the person's own memory file, which has no
 * migrations of its own (store.ts `openUserMemory`). A database made since
 * has them from MEMORY_DDL already, so each is added only when missing.
 */
export function ensureMemoryColumns(db: Database): void {
  const have = new Set((db.prepare('PRAGMA table_info(memory_item)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!have.has('confidence')) db.exec('ALTER TABLE memory_item ADD COLUMN confidence REAL');
  if (!have.has('evidence_json')) db.exec('ALTER TABLE memory_item ADD COLUMN evidence_json TEXT');
  /* What made a change: 'improvement' and its id for a kept proposal, so Undo finds exactly it. */
  const ev = new Set((db.prepare('PRAGMA table_info(memory_event)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!ev.has('source')) db.exec('ALTER TABLE memory_event ADD COLUMN source TEXT');
  if (!ev.has('source_ref')) db.exec('ALTER TABLE memory_event ADD COLUMN source_ref TEXT');
}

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

/** How long the copy made before an upgrade is kept. Short: what a person deletes should not live on in it. */
const COPY_DAYS = 7;

/**
 * Before an upgrade changes a file that has something in it, a copy goes
 * beside it (`harness.db.before-66`). The upgrade is one transaction, so this
 * is not for a failed one: it is the way back to the version before. A disk
 * too full for a copy does not stop the app from opening.
 */
export function copyBefore(db: Database, file: string, migrations: Migration[] = MIGRATIONS, now = Date.now()): string | null {
  if (file === ':memory:' || file === '') return null;
  const name = `${basename(file)}.before-`;
  for (const old of readdirSync(dirname(file)).filter((x) => x.startsWith(name) && /^\d+$/.test(x.slice(name.length)))) {
    const at = join(dirname(file), old);
    if (now - statSync(at).mtimeMs > COPY_DAYS * 86_400_000) rmSync(at, { force: true });
  }
  const from = currentVersion(db);
  const to = Math.max(...migrations.map((m) => m.version));
  if (from === 0 || from >= to) return null;
  const copy = `${file}.before-${to}`;
  if (existsSync(copy)) return copy;
  try {
    db.prepare('VACUUM INTO ?').run(copy);
    chmodSync(copy, 0o600);
    return copy;
  } catch {
    return null;
  }
}

/**
 * Apply every migration newer than the recorded version, in one transaction.
 * Returns the versions actually applied, so a caller (and the test) can assert
 * that reopening the same database is a no-op.
 */
export function migrate(db: Database, migrations: Migration[] = MIGRATIONS): number[] {
  /*
   * Every migration not yet recorded -- not only those above the highest one.
   * Two branches built at once take neighbouring numbers (bots that learn,
   * steps 2 and 3: 43 and 44); with "above the max", whichever merged second
   * would never run on a machine that had already opened the first. Each
   * migration only touches its own tables, so the order they land in is safe.
   */
  currentVersion(db);
  const done = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version),
  );
  const pending = migrations
    .filter((m) => !done.has(m.version))
    .sort((a, b) => a.version - b.version);
  if (pending.length === 0) return [];

  const record = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );
  const run = db.transaction((steps: Migration[]) => {
    for (const step of steps) {
      step.up(db);
      record.run(step.version, step.name, new Date().toISOString());
    }
  });
  run(pending);
  return pending.map((m) => m.version);
}
