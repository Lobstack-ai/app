/**
 * The conversations an agent may read files from: the Library tools' boundary
 * (server/src/libraryTools.ts), as one SQL fragment so the artifact list, the
 * attachment list and the version check cannot drift.
 *
 * Takes one named parameter, `@thread` (the conversation the agent is in), and
 * selects thread ids:
 *
 *   - the conversation the agent is in now, always;
 *   - every OPEN conversation in the workspace: its own DMs, other agents'
 *     DMs, every team's conversations, and the ones a schedule or a webhook
 *     started. "Everything is readable by teammates" (Brandon, 2026-11-01) --
 *     the same reach `search_history` has over what was said
 *     (repos/history.ts), so an agent that can find "the deck Ledger made"
 *     in the history can also open it;
 *   - but not an archived conversation, one in an archived team, or one whose
 *     history the retention setting cleared: a person put those away, and
 *     `search_history` does not reach them either.
 *
 * One database holds one workspace (store.ts `ensureWorkspace`), so there is
 * no workspace to filter by. What a file from somebody else's conversation
 * says is still somebody else's words; the Library tools frame it as such.
 */
export const READABLE_THREADS_SQL = `
  SELECT t.id FROM thread t JOIN channel c ON c.id = t.channel_id
   WHERE c.archived = 0 AND t.status = 'open' AND t.cleared_at IS NULL
  UNION SELECT @thread`;
