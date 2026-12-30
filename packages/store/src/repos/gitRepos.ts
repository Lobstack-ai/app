import type { Database } from 'better-sqlite3';
import {
  DEFAULT_SHELL_NETWORK_ALLOW,
  newId,
  nowIso,
  type Id,
  type Repo,
  type RepoState,
} from '@harness/core';
import { fromRepo, toRepo, type RepoRow } from '../rows.js';
import type { RepoRepo } from '../types.js';

/**
 * Repositories a bot can work in.
 *
 * Named `gitRepos` because this directory is full of repositories in the other
 * sense, and `repos/repos.ts` would be a sentence nobody can read.
 *
 * `name` is unique per workspace and is what a person types; `id` is what the
 * filesystem sees. Keeping those apart is the reason a repo called "Sam's
 * work/notes" cannot escape `<dataDir>/repos/`.
 */
export function makeRepoRepo(db: Database, workspaceId: string): RepoRepo {
  const selectAll = db.prepare(
    'SELECT * FROM repo WHERE workspace_id = ? ORDER BY name COLLATE NOCASE ASC',
  );
  const selectOne = db.prepare('SELECT * FROM repo WHERE id = ?');
  const selectByName = db.prepare('SELECT * FROM repo WHERE workspace_id = ? AND name = ?');
  const insert = db.prepare(
    `INSERT INTO repo (id, workspace_id, name, kind, remote_url, default_branch, credential_key,
                       state, error, last_fetched_at, network_allow, created_at, updated_at)
     VALUES (@id, @workspace_id, @name, @kind, @remote_url, @default_branch, @credential_key,
             @state, @error, @last_fetched_at, @network_allow, @created_at, @updated_at)`,
  );
  const updateStmt = db.prepare(
    `UPDATE repo SET name = @name, remote_url = @remote_url, default_branch = @default_branch,
                     credential_key = @credential_key, state = @state, error = @error,
                     last_fetched_at = @last_fetched_at, network_allow = @network_allow,
                     updated_at = @updated_at
     WHERE id = @id RETURNING *`,
  );
  const removeStmt = db.prepare('DELETE FROM repo WHERE id = ?');

  function get(id: Id): Repo | undefined {
    const row = selectOne.get(id) as RepoRow | undefined;
    return row ? toRepo(row) : undefined;
  }

  return {
    list: () => (selectAll.all(workspaceId) as RepoRow[]).map(toRepo),
    get,
    findByName: (name: string) => {
      const row = selectByName.get(workspaceId, name) as RepoRow | undefined;
      return row ? toRepo(row) : undefined;
    },

    create(input) {
      const now = nowIso();
      const repo: Repo = {
        id: newId('repo'),
        workspaceId,
        name: input.name,
        /* Defaults to the only kind that existed before folders did. */
        kind: input.kind ?? 'clone',
        remoteUrl: input.remoteUrl,
        defaultBranch: input.defaultBranch || 'main',
        credentialKey: input.credentialKey ?? null,
        // Never `ready` on insert. The row exists before the clone does, and a
        // state that claims otherwise would have the shell tool handing a bot a
        // directory that is not there yet.
        state: 'pending',
        error: null,
        lastFetchedAt: null,
        /*
         * A new repo starts jailed, with the registries a build actually needs.
         * `undefined` from the caller means "the default"; an explicit `null`
         * means "no jail" and is respected, because a caller that says so is
         * making a choice and `??` would silently overrule it.
         */
        networkAllow:
          input.networkAllow === undefined
            ? [...DEFAULT_SHELL_NETWORK_ALLOW]
            : input.networkAllow,
        createdAt: now,
        updatedAt: now,
      };
      insert.run(fromRepo(repo));
      return repo;
    },

    update(id: Id, patch: Partial<Omit<Repo, 'id' | 'workspaceId' | 'createdAt'>>): Repo {
      const current = get(id);
      if (!current) throw new Error(`No repository ${id}`);
      const next: Repo = {
        ...current,
        ...patch,
        // Clearing the error is part of leaving the error state, never a
        // separate act somebody has to remember.
        error: patch.state && patch.state !== 'error' ? null : (patch.error ?? current.error),
        updatedAt: nowIso(),
      };
      const row = updateStmt.get(fromRepo(next)) as RepoRow;
      return toRepo(row);
    },

    setState(id: Id, state: RepoState, error: string | null = null) {
      return this.update(id, { state, error });
    },

    remove(id: Id) {
      removeStmt.run(id);
    },
  };
}
