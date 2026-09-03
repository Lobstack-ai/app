import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Channel, type Id } from '@harness/core';
import { fromChannel, toChannel, toJsonText, type ChannelRow } from '../rows.js';
import type { ChannelRepo } from '../types.js';

export function makeChannelRepo(db: Database, workspaceId: string): ChannelRepo {
  const selectAll = db.prepare(
    'SELECT * FROM channel WHERE workspace_id = ? ORDER BY created_at ASC',
  );
  const selectOne = db.prepare('SELECT * FROM channel WHERE id = ?');
  const selectDms = db.prepare(
    "SELECT * FROM channel WHERE workspace_id = ? AND kind = 'dm' ORDER BY created_at ASC",
  );
  const insert = db.prepare(
    `INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, created_at)
     VALUES (@id, @workspace_id, @kind, @name, @member_bot_ids, @created_at)`,
  );
  const setMembersStmt = db.prepare(
    'UPDATE channel SET member_bot_ids = ? WHERE id = ? RETURNING *',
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

  function create(input: { kind: Channel['kind']; name: string; memberBotIds: Id[] }): Channel {
    const channel: Channel = {
      id: newId('ch'),
      workspaceId,
      kind: input.kind,
      name: input.name,
      memberBotIds: input.memberBotIds,
      createdAt: nowIso(),
    };
    insert.run(fromChannel(channel));
    return channel;
  }

  return {
    list() {
      return (selectAll.all(workspaceId) as ChannelRow[]).map(toChannel);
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
  };
}
