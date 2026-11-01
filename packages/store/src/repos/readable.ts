/**
 * The conversations an agent may read files from besides its own work: the
 * Library tools' boundary (server/src/libraryTools.ts), as one SQL fragment so
 * the artifact list, the attachment list and the version check cannot drift.
 *
 * Takes two named parameters, `@bot` and `@thread`, and selects thread ids:
 *
 *   - the conversation the agent is in now, always;
 *   - every OPEN conversation of a team (`kind = 'channel'`, not archived) the
 *     agent is a member of. An archived conversation is one a person put away;
 *     an agent's DM is never a team, so another agent's DM stays out of reach;
 *   - but not one a webhook started (`initiator = 'event'` on its first run).
 *     Those were set going by whoever sent the event and nobody read them, so
 *     a file in one may hold a stranger's words; the agent sees it only when
 *     it is working in that conversation itself.
 *
 * One query instead of a list per team: the old way ran a query per team
 * conversation on every call, which grows with every conversation a team has.
 */
export const READABLE_THREADS_SQL = `
  SELECT t.id FROM thread t JOIN channel c ON c.id = t.channel_id
   WHERE c.kind = 'channel' AND c.archived = 0 AND t.status = 'open'
     AND EXISTS (SELECT 1 FROM json_each(c.member_bot_ids) m WHERE m.value = @bot)
     AND COALESCE((SELECT r0.initiator FROM run r0 WHERE r0.thread_id = t.id
                    ORDER BY r0.started_at ASC, r0.rowid ASC LIMIT 1), 'person') <> 'event'
  UNION SELECT @thread`;
