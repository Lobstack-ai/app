import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso } from '@harness/core';
import { applyPragmas, currentVersion, migrate, MIGRATIONS } from './schema.js';

/*
 * #167: GitHub moved from an npx server to GitHub's hosted one. A row added
 * before keeps its token and its settings; only what the window reads --
 * the transport and a verdict about the old server -- follows it.
 */
describe('migration 41 moves GitHub connectors to GitHub’s own server', () => {
  it('rewrites only GitHub stdio rows, and keeps their token and settings', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    for (const m of MIGRATIONS.filter((x) => x.version <= 40)) m.up(db);
    currentVersion(db);
    db.exec(
      'INSERT INTO schema_migrations (version, name, applied_at) ' +
        MIGRATIONS.filter((x) => x.version <= 40)
          .map((x) => `SELECT ${x.version}, '${x.name}', '${nowIso()}'`)
          .join(' UNION ALL '),
    );
    const now = nowIso();
    db.prepare('INSERT INTO workspace (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('ws_1', 'W', now, now);
    const insert = db.prepare(
      `INSERT INTO connector (id, workspace_id, kind, label, transport, config_json, credential_ref, status, status_message, check_outcome, checked_at, created_at)
       VALUES (?, 'ws_1', ?, ?, ?, ?, ?, 'error', 'Could not start it: MCP error -32000: Connection closed', 'unreachable', ?, ?)`,
    );
    insert.run('con_gh', 'github', 'GitHub', 'stdio', '{"writes":"yes"}', 'ref_gh', now, now);
    insert.run('con_pg', 'postgres', 'Postgres', 'stdio', '{}', 'ref_pg', now, now);

    expect(migrate(db)).toContain(41);

    const gh = db.prepare('SELECT * FROM connector WHERE id = ?').get('con_gh') as Record<string, unknown>;
    expect(gh).toMatchObject({
      transport: 'http',
      check_outcome: null,
      checked_at: null,
      status: 'ready',
      credential_ref: 'ref_gh',
      config_json: '{"writes":"yes"}',
    });
    expect(gh.status_message).toMatch(/GitHub’s own server/);

    const pg = db.prepare('SELECT * FROM connector WHERE id = ?').get('con_pg') as Record<string, unknown>;
    expect(pg).toMatchObject({ transport: 'stdio', check_outcome: 'unreachable', status: 'error' });
    db.close();
  });
});
