import type { Database } from 'better-sqlite3';
import {
  newId,
  nowIso,
  TRIGGER_REFUSALS,
  type Id,
  type Trigger,
  type TriggerEvent,
  type TriggerRefusal,
} from '@harness/core';
import type { TriggerRepo } from '../types.js';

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
                          runs_today, runs_today_date, created_at)
     VALUES (@id, @bot_id, @name, @kind, @source, @instruction_md, @tool_allowlist,
             @source_thread_id, @repo_filter, @actor_login, @secret_ref, @enabled,
             @last_event_at, @last_run_at, @last_refusal_at, @last_refusal,
             @runs_today, @runs_today_date, @created_at)`,
  );
  const updateStmt = db.prepare(
    `UPDATE trigger SET name = @name, kind = @kind, source = @source,
                        instruction_md = @instruction_md, tool_allowlist = @tool_allowlist,
                        source_thread_id = @source_thread_id, repo_filter = @repo_filter,
                        actor_login = @actor_login, secret_ref = @secret_ref,
                        enabled = @enabled, last_event_at = @last_event_at,
                        last_run_at = @last_run_at, last_refusal_at = @last_refusal_at,
                        last_refusal = @last_refusal, runs_today = @runs_today,
                        runs_today_date = @runs_today_date
     WHERE id = @id RETURNING *`,
  );
  const removeStmt = db.prepare('DELETE FROM trigger WHERE id = ?');

  const insertEvent = db.prepare(
    `INSERT INTO trigger_event (id, trigger_id, delivery_id, event_name, outcome,
                                run_id, thread_id, injection_json, received_at)
     VALUES (@id, @trigger_id, @delivery_id, @event_name, @outcome,
             @run_id, @thread_id, @injection_json, @received_at)`,
  );
  const selectEvents = db.prepare(
    'SELECT * FROM trigger_event WHERE trigger_id = ? ORDER BY received_at DESC LIMIT ?',
  );
  const selectDelivery = db.prepare(
    'SELECT id FROM trigger_event WHERE trigger_id = ? AND delivery_id = ?',
  );

  function toTrigger(r: Record<string, unknown>): Trigger {
    const refusal = typeof r.last_refusal === 'string' ? r.last_refusal : null;
    return {
      id: String(r.id),
      botId: String(r.bot_id),
      name: String(r.name),
      kind: String(r.kind) as Trigger['kind'],
      source: 'github',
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
        source: 'github',
        instructionMd: input.instructionMd,
        toolAllowlist: input.toolAllowlist ?? [],
        sourceThreadId: input.sourceThreadId ?? null,
        repoFilter: input.repoFilter ?? null,
        actorLogin: input.actorLogin ?? null,
        secretRef: input.secretRef,
        enabled: true,
        lastEventAt: null,
        lastRunAt: null,
        lastRefusalAt: null,
        lastRefusal: null,
        runsToday: 0,
        runsTodayDate: null,
        createdAt: nowIso(),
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
        receivedAt: nowIso(),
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
      })),
  };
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
