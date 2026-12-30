import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Connector, type Id } from '@harness/core';
import { fromConnector, toConnector, toJsonText, type ConnectorRow } from '../rows.js';
import type { ConnectorRepo } from '../types.js';

export function makeConnectorRepo(db: Database, workspaceId: string): ConnectorRepo {
  const selectAll = db.prepare(
    'SELECT * FROM connector WHERE workspace_id = ? ORDER BY created_at ASC',
  );
  const selectOne = db.prepare('SELECT * FROM connector WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO connector (id, workspace_id, kind, label, transport, config_json,
                            credential_ref, status, status_message, check_outcome,
                            checked_at, added_by, created_at)
     VALUES (@id, @workspace_id, @kind, @label, @transport, @config_json,
             @credential_ref, @status, @status_message, @check_outcome,
             @checked_at, @added_by, @created_at)`,
  );
  const setStatusStmt = db.prepare(
    'UPDATE connector SET status = ?, status_message = ? WHERE id = ? RETURNING *',
  );
  const recordCheckStmt = db.prepare(
    `UPDATE connector SET status = ?, status_message = ?, check_outcome = ?, checked_at = ?
     WHERE id = ? RETURNING *`,
  );
  const updateStmt = db.prepare(
    `UPDATE connector SET label = @label, config_json = @config_json, credential_ref = @credential_ref,
                          added_by = @added_by
     WHERE id = @id RETURNING *`,
  );
  const removeStmt = db.prepare('DELETE FROM connector WHERE id = ?');

  function get(id: Id): Connector | undefined {
    const row = selectOne.get(id) as ConnectorRow | undefined;
    return row ? toConnector(row) : undefined;
  }

  function require(id: Id): Connector {
    const connector = get(id);
    if (!connector) throw new Error(`connector not found: ${id}`);
    return connector;
  }

  return {
    list() {
      return (selectAll.all(workspaceId) as ConnectorRow[]).map(toConnector);
    },
    get,
    require,
    create(input) {
      const connector: Connector = {
        id: newId('con'),
        workspaceId,
        kind: input.kind,
        label: input.label,
        transport: input.transport,
        configJson: toJsonText(input.config),
        credentialRef: input.credentialRef ?? null,
        // A fresh connector has no credential and no proven reachability yet.
        status: 'unconfigured',
        statusMessage: null,
        checkOutcome: null,
        checkedAt: null,
        addedBy: input.addedBy ?? null,
        createdAt: nowIso(),
      };
      insert.run(fromConnector(connector));
      return connector;
    },
    update(id, patch) {
      const current = require(id);
      const row = updateStmt.get({
        id,
        label: patch.label ?? current.label,
        config_json: patch.config ? toJsonText(patch.config) : current.configJson,
        credential_ref: patch.credentialRef === undefined ? current.credentialRef : patch.credentialRef,
        added_by: patch.addedBy === undefined ? (current.addedBy ?? null) : patch.addedBy,
      }) as ConnectorRow | undefined;
      if (!row) throw new Error(`connector not found: ${id}`);
      return toConnector(row);
    },
    setStatus(id, status, message) {
      const row = setStatusStmt.get(status, message ?? null, id) as ConnectorRow | undefined;
      if (!row) throw new Error(`connector not found: ${id}`);
      return toConnector(row);
    },
    recordCheck(id, check) {
      const row = recordCheckStmt.get(
        check.status,
        check.message,
        check.outcome,
        check.checkedAt ?? nowIso(),
        id,
      ) as ConnectorRow | undefined;
      if (!row) throw new Error(`connector not found: ${id}`);
      return toConnector(row);
    },
    remove(id) {
      removeStmt.run(id);
    },
  };
}
