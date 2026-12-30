import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Channel, type Id } from '@harness/core';
import { fromChannel, toChannel, toJsonText, type ChannelRow } from '../rows.js';
import type { ChannelRepo } from '../types.js';

export function makeChannelRepo(db: Database, workspaceId: string): ChannelRepo {
  const selectAll = db.prepare(
    'SELECT * FROM channel WHERE workspace_id = ? ORDER BY created_at ASC',
  );
  const selectActive = db.prepare(
    'SELECT * FROM channel WHERE workspace_id = ? AND archived = 0 ORDER BY created_at ASC',
  );
  const selectOne = db.prepare('SELECT * FROM channel WHERE id = ?');
  const selectDms = db.prepare(
    "SELECT * FROM channel WHERE workspace_id = ? AND kind = 'dm' ORDER BY created_at ASC",
  );
  const insert = db.prepare(
    `INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, archived, created_at,
                          purpose, brief_json, lead_bot_id, proactive, digest_routine_id, plays_json)
     VALUES (@id, @workspace_id, @kind, @name, @member_bot_ids, @archived, @created_at,
             @purpose, @brief_json, @lead_bot_id, @proactive, @digest_routine_id, @plays_json)`,
  );
  const setMembersStmt = db.prepare(
    'UPDATE channel SET member_bot_ids = ? WHERE id = ? RETURNING *',
  );
  const archiveStmt = db.prepare('UPDATE channel SET archived = 1 WHERE id = ?');
  /* Only what the patch names changes: each column keeps its value when its flag is 0. */
  const updateStmt = db.prepare(
    `UPDATE channel SET
       purpose           = CASE WHEN @has_purpose THEN @purpose ELSE purpose END,
       brief_json        = CASE WHEN @has_brief THEN @brief_json ELSE brief_json END,
       lead_bot_id       = CASE WHEN @has_lead THEN @lead_bot_id ELSE lead_bot_id END,
       proactive         = CASE WHEN @has_proactive THEN @proactive ELSE proactive END,
       digest_routine_id = CASE WHEN @has_digest THEN @digest_routine_id ELSE digest_routine_id END,
       plays_json        = CASE WHEN @has_plays THEN @plays_json ELSE plays_json END
     WHERE id = @id RETURNING *`,
  );

  function get(id: Id): Channel | undefined {
    const row = selectOne.get(id) as ChannelRow | undefined;
    return row ? toChannel(row) : undefined;
  }

  function require(id: Id): Channel {
    const channel = get(id);
    if (!channel) throw new Error(`channel not found: ${id}`);
    return channel;
  }

  function create(input: {
    kind: Channel['kind'];
    name: string;
    memberBotIds: Id[];
    purpose?: string;
    leadBotId?: Id | null;
    proactive?: boolean;
  }): Channel {
    const channel: Channel = {
      id: newId('ch'),
      workspaceId,
      kind: input.kind,
      name: input.name,
      memberBotIds: input.memberBotIds,
      archived: false,
      createdAt: nowIso(),
      purpose: input.purpose ?? '',
      brief: null,
      leadBotId: input.leadBotId ?? null,
      proactive: input.proactive ?? false,
      digestRoutineId: null,
      plays: [],
    };
    insert.run(fromChannel(channel));
    return channel;
  }

  return {
    list(opts) {
      const stmt = opts?.includeArchived ? selectAll : selectActive;
      return (stmt.all(workspaceId) as ChannelRow[]).map(toChannel);
    },
    get,
    require,
    create,
    setMembers(id, memberBotIds) {
      const row = setMembersStmt.get(toJsonText(memberBotIds, '[]'), id) as ChannelRow | undefined;
      if (!row) throw new Error(`channel not found: ${id}`);
      return toChannel(row);
    },
    /**
     * Idempotent: the DM for a bot is whichever dm channel already has that bot
     * as its sole member. Looked up rather than remembered on the bot row, so a
     * hand-edited database cannot end up with two.
     */
    dmFor(botId, botName) {
      const dms = (selectDms.all(workspaceId) as ChannelRow[]).map(toChannel);
      const existing = dms.find(
        (c) => c.memberBotIds.length === 1 && c.memberBotIds[0] === botId,
      );
      if (existing) return existing;
      return create({ kind: 'dm', name: botName, memberBotIds: [botId] });
    },
    update(id, patch) {
      const row = updateStmt.get({
        id,
        has_purpose: patch.purpose !== undefined ? 1 : 0,
        purpose: patch.purpose ?? '',
        has_brief: patch.brief !== undefined ? 1 : 0,
        brief_json: patch.brief ? JSON.stringify(patch.brief) : null,
        has_lead: patch.leadBotId !== undefined ? 1 : 0,
        lead_bot_id: patch.leadBotId ?? null,
        has_proactive: patch.proactive !== undefined ? 1 : 0,
        proactive: patch.proactive ? 1 : 0,
        has_digest: patch.digestRoutineId !== undefined ? 1 : 0,
        digest_routine_id: patch.digestRoutineId ?? null,
        has_plays: patch.plays !== undefined ? 1 : 0,
        plays_json: patch.plays && patch.plays.length > 0 ? JSON.stringify(patch.plays) : null,
      }) as ChannelRow | undefined;
      if (!row) throw new Error(`channel not found: ${id}`);
      return toChannel(row);
    },
    archive(id) {
      archiveStmt.run(id);
    },
  };
}
