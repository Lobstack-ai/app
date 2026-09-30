import type { Database } from 'better-sqlite3';
import {
  newId,
  nowIso,
  TRIGGER_CAPS,
  TRIGGER_REFUSALS,
  TRIGGER_SOURCES,
  type Id,
  type Trigger,
  type TriggerEvent,
  type TriggerFilter,
  type TriggerRefusal,
  type TriggerSource,
} from '@harness/core';
import type { InboxEventRow, TriggerRepo } from '../types.js';

/**
 * Triggers, and the deliveries that reached them.
 *
 * Modelled on `routines.ts` next door, because the two are the same shape of
 * thing -- a stored instruction plus an allowlist, fired by something that is not
 * a person. The differences are all consequences of WHO can cause a firing: a
 * cron expression is something the user wrote, and a webhook is something a
 * stranger sends whenever they like.
 *
 * Hence the two pieces of state `Routine` has no need for: `runsToday` /
 * `runsTodayDate`, which is a ceiling that has to outlive a restart, and the
 * `trigger_event` table, which makes a retry a no-op and a firing attributable.
 */
export function makeTriggerRepo(db: Database, workspaceId: string): TriggerRepo {
  /*
   * Scoped through `bot`, because `trigger` has no `workspace_id` of its own.
   *
   * Deliberate, and the reason is that a trigger without a bot is not a thing:
   * `bot_id` is NOT NULL with ON DELETE CASCADE, so archiving a workspace's bots
   * takes its triggers with them. A second copy of the workspace id would be a
   * second answer to "whose is this", and the two can disagree.
   */
  const selectAll = db.prepare(
    `SELECT t.* FROM trigger t JOIN bot b ON b.id = t.bot_id
      WHERE b.workspace_id = ? ORDER BY t.created_at ASC`,
  );
  const selectOne = db.prepare('SELECT * FROM trigger WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO trigger (id, bot_id, name, kind, source, instruction_md, tool_allowlist,
                          source_thread_id, repo_filter, actor_login, secret_ref, enabled,
                          last_event_at, last_run_at, last_refusal_at, last_refusal,
                          runs_today, runs_today_date, created_at,
                          config_json, filter_json, post_channel_id, max_per_minute, max_per_day,
                          created_by, inbox_id, last_check_at, next_check_at)
     VALUES (@id, @bot_id, @name, @kind, @source, @instruction_md, @tool_allowlist,
             @source_thread_id, @repo_filter, @actor_login, @secret_ref, @enabled,
             @last_event_at, @last_run_at, @last_refusal_at, @last_refusal,
             @runs_today, @runs_today_date, @created_at,
             @config_json, @filter_json, @post_channel_id, @max_per_minute, @max_per_day,
             @created_by, @inbox_id, @last_check_at, @next_check_at)`,
  );
  const updateStmt = db.prepare(
    `UPDATE trigger SET bot_id = @bot_id, name = @name, kind = @kind, source = @source,
                        instruction_md = @instruction_md, tool_allowlist = @tool_allowlist,
                        source_thread_id = @source_thread_id, repo_filter = @repo_filter,
                        actor_login = @actor_login, secret_ref = @secret_ref,
                        enabled = @enabled, last_event_at = @last_event_at,
                        last_run_at = @last_run_at, last_refusal_at = @last_refusal_at,
                        last_refusal = @last_refusal, runs_today = @runs_today,
                        runs_today_date = @runs_today_date,
                        config_json = @config_json, filter_json = @filter_json,
                        post_channel_id = @post_channel_id, max_per_minute = @max_per_minute,
                        max_per_day = @max_per_day, created_by = @created_by, inbox_id = @inbox_id,
                        last_check_at = @last_check_at, next_check_at = @next_check_at
     WHERE id = @id RETURNING *`,
  );
  const removeStmt = db.prepare('DELETE FROM trigger WHERE id = ?');
  const selectByInbox = db.prepare(
    `SELECT t.* FROM trigger t JOIN bot b ON b.id = t.bot_id
      WHERE b.workspace_id = ? AND t.inbox_id = ? LIMIT 1`,
  );
  const selectState = db.prepare('SELECT state_json AS s FROM trigger WHERE id = ?');
  const updateState = db.prepare('UPDATE trigger SET state_json = ? WHERE id = ?');

  const insertEvent = db.prepare(
    `INSERT INTO trigger_event (id, trigger_id, delivery_id, event_name, outcome,
                                run_id, thread_id, injection_json, received_at,
                                summary, detail, test)
     VALUES (@id, @trigger_id, @delivery_id, @event_name, @outcome,
             @run_id, @thread_id, @injection_json, @received_at,
             @summary, @detail, @test)`,
  );
  const pruneStmt = db.prepare(
    `DELETE FROM trigger_event WHERE trigger_id = @trigger_id AND id NOT IN (
       SELECT id FROM trigger_event WHERE trigger_id = @trigger_id
        ORDER BY received_at DESC, rowid DESC LIMIT @keep)`,
  );
  const insertInbox = db.prepare(
    `INSERT OR IGNORE INTO trigger_inbox_event
       (id, inbox_id, received_at, content_type, headers_json, body, stored_at)
     VALUES (@id, @inbox_id, @received_at, @content_type, @headers_json, @body, @stored_at)`,
  );
  const selectOpenInbox = db.prepare(
    `SELECT * FROM trigger_inbox_event WHERE handled_at IS NULL ORDER BY received_at ASC, rowid ASC LIMIT ?`,
  );
  const handledInbox = db.prepare(
    'UPDATE trigger_inbox_event SET handled_at = ?, body = NULL WHERE id = ?',
  );
  /* Handled rows stay a week as the de-dup record (the site keeps events 7 days), then go. */
  const pruneInbox = db.prepare(
    'DELETE FROM trigger_inbox_event WHERE handled_at IS NOT NULL AND handled_at < ?',
  );
  const selectEvents = db.prepare(
    'SELECT * FROM trigger_event WHERE trigger_id = ? ORDER BY received_at DESC LIMIT ?',
  );
  const selectDelivery = db.prepare(
    'SELECT id FROM trigger_event WHERE trigger_id = ? AND delivery_id = ?',
  );

  function toTrigger(r: Record<string, unknown>): Trigger {
    const refusal = typeof r.last_refusal === 'string' ? r.last_refusal : null;
    const source = TRIGGER_SOURCES.includes(String(r.source) as TriggerSource)
      ? (String(r.source) as TriggerSource)
      : 'github';
    return {
      id: String(r.id),
      botId: String(r.bot_id),
      name: String(r.name),
      kind: String(r.kind) as Trigger['kind'],
      source,
      instructionMd: String(r.instruction_md ?? ''),
      toolAllowlist: parseList(r.tool_allowlist),
      sourceThreadId: r.source_thread_id ? String(r.source_thread_id) : null,
      repoFilter: r.repo_filter ? String(r.repo_filter) : null,
      actorLogin: r.actor_login ? String(r.actor_login) : null,
      secretRef: String(r.secret_ref),
      enabled: r.enabled === 1 || r.enabled === true,
      lastEventAt: r.last_event_at ? String(r.last_event_at) : null,
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      lastRefusalAt: r.last_refusal_at ? String(r.last_refusal_at) : null,
      lastRefusal:
        refusal !== null && TRIGGER_REFUSALS.includes(refusal as TriggerRefusal)
          ? (refusal as TriggerRefusal)
          : null,
      runsToday: typeof r.runs_today === 'number' ? r.runs_today : 0,
      runsTodayDate: r.runs_today_date ? String(r.runs_today_date) : null,
      createdAt: String(r.created_at),
      config: parseObject(r.config_json),
      filter: parseFilter(r.filter_json),
      postChannelId: r.post_channel_id ? String(r.post_channel_id) : null,
      maxPerMinute: capped(r.max_per_minute, TRIGGER_CAPS.perMinute),
      maxPerDay: capped(r.max_per_day, TRIGGER_CAPS.perDay),
      createdBy: r.created_by === 'bot' ? 'bot' : 'person',
      inboxId: r.inbox_id ? String(r.inbox_id) : null,
      lastCheckAt: r.last_check_at ? String(r.last_check_at) : null,
      nextCheckAt: r.next_check_at ? String(r.next_check_at) : null,
    };
  }

  function fromTrigger(t: Trigger): Record<string, unknown> {
    return {
      id: t.id,
      bot_id: t.botId,
      name: t.name,
      kind: t.kind,
      source: t.source,
      instruction_md: t.instructionMd,
      tool_allowlist: JSON.stringify(t.toolAllowlist),
      source_thread_id: t.sourceThreadId,
      repo_filter: t.repoFilter,
      actor_login: t.actorLogin,
      secret_ref: t.secretRef,
      enabled: t.enabled ? 1 : 0,
      last_event_at: t.lastEventAt,
      last_run_at: t.lastRunAt,
      last_refusal_at: t.lastRefusalAt,
      last_refusal: t.lastRefusal,
      runs_today: t.runsToday,
      runs_today_date: t.runsTodayDate,
      created_at: t.createdAt,
      config_json: JSON.stringify(t.config ?? {}),
      filter_json: JSON.stringify(t.filter ?? { match: 'all', conditions: [] }),
      post_channel_id: t.postChannelId,
      max_per_minute: capped(t.maxPerMinute, TRIGGER_CAPS.perMinute),
      max_per_day: capped(t.maxPerDay, TRIGGER_CAPS.perDay),
      created_by: t.createdBy,
      inbox_id: t.inboxId,
      last_check_at: t.lastCheckAt,
      next_check_at: t.nextCheckAt,
    };
  }

  function get(id: Id): Trigger | undefined {
    const row = selectOne.get(id) as Record<string, unknown> | undefined;
    return row ? toTrigger(row) : undefined;
  }

  return {
    list: () => (selectAll.all(workspaceId) as Array<Record<string, unknown>>).map(toTrigger),
    get,
    require(id) {
      const found = get(id);
      if (!found) throw new Error(`trigger not found: ${id}`);
      return found;
    },

    create(input) {
      const trigger: Trigger = {
        id: newId('trg'),
        botId: input.botId,
        name: input.name,
        kind: input.kind,
        source: input.source ?? 'github',
        instructionMd: input.instructionMd,
        toolAllowlist: input.toolAllowlist ?? [],
        sourceThreadId: input.sourceThreadId ?? null,
        repoFilter: input.repoFilter ?? null,
        actorLogin: input.actorLogin ?? null,
        secretRef: input.secretRef,
        enabled: input.enabled ?? true,
        lastEventAt: null,
        lastRunAt: null,
        lastRefusalAt: null,
        lastRefusal: null,
        runsToday: 0,
        runsTodayDate: null,
        createdAt: nowIso(),
        config: input.config ?? {},
        filter: input.filter ?? { match: 'all', conditions: [] },
        postChannelId: input.postChannelId ?? null,
        maxPerMinute: input.maxPerMinute ?? TRIGGER_CAPS.perMinute,
        maxPerDay: input.maxPerDay ?? TRIGGER_CAPS.perDay,
        createdBy: input.createdBy ?? 'person',
        inboxId: input.inboxId ?? null,
        lastCheckAt: null,
        nextCheckAt: null,
      };
      insert.run(fromTrigger(trigger));
      return trigger;
    },

    update(id, patch) {
      const current = get(id);
      if (!current) throw new Error(`trigger not found: ${id}`);
      const row = updateStmt.get(fromTrigger({ ...current, ...patch })) as Record<string, unknown>;
      return toTrigger(row);
    },

    remove(id) {
      removeStmt.run(id);
    },

    byInbox(inboxId) {
      const row = selectByInbox.get(workspaceId, inboxId) as Record<string, unknown> | undefined;
      return row ? toTrigger(row) : undefined;
    },

    getState(id) {
      const row = selectState.get(id) as { s: string | null } | undefined;
      return parseObject(row?.s ?? null);
    },

    setState(id, state) {
      updateState.run(JSON.stringify(state), id);
    },

    /**
     * Has this delivery been seen before?
     *
     * A cheap read before the write, so the ordinary retry does not depend on
     * catching a constraint violation. The UNIQUE index is still the authority --
     * two deliveries arriving at once would both pass this check, and one of them
     * then fails the insert, which `recordEvent` reports rather than swallows.
     */
    seenDelivery: (triggerId, deliveryId) =>
      Boolean(selectDelivery.get(triggerId, deliveryId)),

    recordEvent(input) {
      const event: TriggerEvent = {
        id: newId('tev'),
        triggerId: input.triggerId,
        deliveryId: input.deliveryId,
        eventName: input.eventName,
        outcome: input.outcome,
        runId: input.runId ?? null,
        threadId: input.threadId ?? null,
        injectionJson: input.injectionJson ?? null,
        receivedAt: input.receivedAt ?? nowIso(),
        summary: input.summary ?? null,
        detail: input.detail ?? null,
        test: input.test ?? false,
      };
      try {
        insertEvent.run({
          id: event.id,
          trigger_id: event.triggerId,
          delivery_id: event.deliveryId,
          event_name: event.eventName,
          outcome: event.outcome,
          run_id: event.runId,
          thread_id: event.threadId,
          injection_json: event.injectionJson,
          received_at: event.receivedAt,
          summary: event.summary ? event.summary.slice(0, 300) : null,
          detail: event.detail ? event.detail.slice(0, 500) : null,
          test: event.test ? 1 : 0,
        });
        return event;
      } catch (err) {
        /*
         * The UNIQUE index refusing a duplicate is not an error worth throwing at
         * an HTTP handler: it means the same delivery arrived twice, which is what
         * the index is for. Null says "already recorded" and the caller answers
         * the sender 200 without starting anything.
         */
        if (String(err).includes('UNIQUE')) return null;
        throw err;
      }
    },

    listEvents: (triggerId, limit = 50) =>
      (selectEvents.all(triggerId, limit) as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        triggerId: String(r.trigger_id),
        deliveryId: String(r.delivery_id),
        eventName: String(r.event_name),
        outcome: String(r.outcome) as TriggerEvent['outcome'],
        runId: r.run_id ? String(r.run_id) : null,
        threadId: r.thread_id ? String(r.thread_id) : null,
        injectionJson: r.injection_json ? String(r.injection_json) : null,
        receivedAt: String(r.received_at),
        summary: r.summary ? String(r.summary) : null,
        detail: r.detail ? String(r.detail) : null,
        test: r.test === 1,
      })),

    pruneEvents(triggerId, keep) {
      pruneStmt.run({ trigger_id: triggerId, keep });
    },

    storeInboxEvent(input) {
      const result = insertInbox.run({
        id: input.id,
        inbox_id: input.inboxId,
        received_at: input.receivedAt,
        content_type: input.contentType.slice(0, 200),
        headers_json: JSON.stringify(input.headers),
        body: input.body,
        stored_at: nowIso(),
      });
      return result.changes > 0;
    },

    openInboxEvents(limit = 50) {
      return (selectOpenInbox.all(limit) as Array<Record<string, unknown>>).map(
        (r): InboxEventRow => ({
          id: String(r.id),
          inboxId: String(r.inbox_id),
          receivedAt: String(r.received_at),
          contentType: String(r.content_type ?? ''),
          headers: parseStringMap(r.headers_json),
          body: typeof r.body === 'string' ? r.body : '',
          storedAt: String(r.stored_at),
        }),
      );
    },

    markInboxEventHandled(id) {
      handledInbox.run(nowIso(), id);
      pruneInbox.run(new Date(Date.now() - 8 * 24 * 3_600_000).toISOString());
    },
  };
}

function capped(raw: unknown, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return max;
  return Math.min(max, Math.max(1, Math.floor(n)));
}

function parseObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseStringMap(raw: unknown): Record<string, string> {
  const obj = parseObject(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') out[k] = v;
  return out;
}

function parseFilter(raw: unknown): TriggerFilter {
  const obj = parseObject(raw) as { match?: unknown; conditions?: unknown };
  const conditions = Array.isArray(obj.conditions)
    ? (obj.conditions.filter(
        (c) => c && typeof c === 'object' && typeof (c as { field?: unknown }).field === 'string',
      ) as TriggerFilter['conditions'])
    : [];
  return { match: obj.match === 'any' ? 'any' : 'all', conditions };
}

function parseList(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
