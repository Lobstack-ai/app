import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Skill, type Id, type SkillVersion, type SkillVersionSource } from '@harness/core';
import { fromSkill, toSkill, toSkillVersion, type SkillRow, type SkillVersionRow } from '../rows.js';
import type { SkillRepo, SkillVersionMeta } from '../types.js';

/**
 * Skills are stored by slug, and the slug is the identity.
 *
 * `upsert` rather than `create` because the natural act is re-pasting: a skill
 * gets a new version upstream, you copy it again, and you expect the one you
 * already had to be updated rather than to end up with two that both go into
 * the prompt. Every bot that had it bound keeps it bound, because the id does
 * not change on replacement — which is the reason this is an UPDATE on conflict
 * and not a DELETE followed by an INSERT.
 *
 * HISTORY LIVES HERE, NOT IN THE CALLERS
 *
 * Every write that changes a skill's title, description or body appends a
 * `skill_version` row and moves `skill.current_version`, in the same
 * transaction (bots that learn, step 3). It is done in the repo rather than in
 * skillService because seven different paths write skills -- the editor, the
 * `save_skill` tool, Save as skill, a paste, a starter install, a pack import
 * and shared-workspace sync -- and a history that one of them could skip is a
 * history nobody can trust. Callers only say who and why (`SkillVersionMeta`).
 */
export function makeSkillRepo(db: Database, workspaceId: string): SkillRepo {
  const selectAll = db.prepare(
    'SELECT * FROM skill WHERE workspace_id = ? ORDER BY title COLLATE NOCASE ASC',
  );
  const selectOne = db.prepare('SELECT * FROM skill WHERE id = ?');
  const selectBySlug = db.prepare('SELECT * FROM skill WHERE workspace_id = ? AND slug = ?');
  const insert = db.prepare(
    `INSERT INTO skill (id, workspace_id, slug, title, description, body, version, author,
                        license, category, tags_json, source, source_path, source_thread_id,
                        current_version, created_at, updated_at)
     VALUES (@id, @workspace_id, @slug, @title, @description, @body, @version, @author,
             @license, @category, @tags_json, @source, @source_path, @source_thread_id,
             @current_version, @created_at, @updated_at)`,
  );
  const latestVersion = db.prepare('SELECT * FROM skill_version WHERE skill_id = ? ORDER BY n DESC LIMIT 1');
  const insertVersion = db.prepare(
    `INSERT INTO skill_version (id, skill_id, n, title, description, body, created_at, created_by, source, improvement_id)
     VALUES (@id, @skill_id, @n, @title, @description, @body, @created_at, @created_by, @source, @improvement_id)`,
  );
  const setCurrent = db.prepare('UPDATE skill SET current_version = ? WHERE id = ? RETURNING *');
  const listVersions = db.prepare('SELECT * FROM skill_version WHERE skill_id = ? ORDER BY n DESC');
  const oneVersion = db.prepare('SELECT * FROM skill_version WHERE skill_id = ? AND n = ?');
  const versionAt = db.prepare(
    'SELECT * FROM skill_version WHERE skill_id = ? AND created_at <= ? ORDER BY n DESC LIMIT 1',
  );
  const update = db.prepare(
    `UPDATE skill SET title = @title, description = @description, body = @body,
                      version = @version, author = @author, license = @license,
                      category = @category, tags_json = @tags_json, source = @source,
                      source_path = @source_path, source_thread_id = @source_thread_id,
                      updated_at = @updated_at
     WHERE id = @id RETURNING *`,
  );
  const renameStmt = db.prepare(
    'UPDATE skill SET slug = ?, title = ?, updated_at = ? WHERE id = ? RETURNING *',
  );
  const removeStmt = db.prepare('DELETE FROM skill WHERE id = ?');

  function get(id: Id): Skill | undefined {
    const row = selectOne.get(id) as SkillRow | undefined;
    return row ? toSkill(row) : undefined;
  }

  /**
   * Append a version if the words changed, and point the skill at it. A write
   * that changed nothing a version holds (tags, a re-paste of the same file)
   * appends nothing: history is a record of changes, not of saves.
   */
  function record(skill: Skill, meta: SkillVersionMeta): Skill {
    const last = latestVersion.get(skill.id) as SkillVersionRow | undefined;
    const same =
      last && last.title === skill.title && last.description === skill.description && last.body === skill.body;
    if (same) {
      if (skill.currentVersion === last.n) return skill;
      return toSkill(setCurrent.get(last.n, skill.id) as SkillRow);
    }
    const n = (last?.n ?? 0) + 1;
    insertVersion.run({
      id: newId('skv'),
      skill_id: skill.id,
      n,
      title: skill.title,
      description: skill.description,
      body: skill.body,
      created_at: nowIso(),
      created_by: meta.createdBy ?? null,
      source: meta.source,
      improvement_id: meta.improvementId ?? null,
    });
    return toSkill(setCurrent.get(n, skill.id) as SkillRow);
  }

  /** What a write means when the caller did not say: a paste is a person's, Save as skill is distilled. */
  const sourceFor = (s: Skill['source']): SkillVersionSource =>
    s === 'thread' ? 'distill' : s === 'starter' ? 'import' : 'user';

  return {
    list() {
      return (selectAll.all(workspaceId) as SkillRow[]).map(toSkill);
    },
    get,
    require(id) {
      const skill = get(id);
      if (!skill) throw new Error(`skill not found: ${id}`);
      return skill;
    },
    bySlug(slug) {
      const row = selectBySlug.get(workspaceId, slug) as SkillRow | undefined;
      return row ? toSkill(row) : undefined;
    },
    upsert(input) {
      return db.transaction(() => upsertNow(input))();
    },
    rename(id, slug, title, meta) {
      return db.transaction(() => {
        const row = renameStmt.get(slug, title, nowIso(), id) as SkillRow | undefined;
        if (!row) throw new Error(`skill not found: ${id}`);
        return record(toSkill(row), meta ?? { source: 'user' });
      })();
    },
    edit(id, patch, meta) {
      return db.transaction(() => editNow(id, patch, meta ?? { source: 'user' }))();
    },
    remove(id) {
      removeStmt.run(id);
    },
    versions(skillId) {
      return (listVersions.all(skillId) as SkillVersionRow[]).map(toSkillVersion);
    },
    version(skillId, n) {
      const row = oneVersion.get(skillId, n) as SkillVersionRow | undefined;
      return row ? toSkillVersion(row) : undefined;
    },
    versionAt(skillId, at) {
      const row = versionAt.get(skillId, at) as SkillVersionRow | undefined;
      return row ? toSkillVersion(row) : undefined;
    },
  };

  function upsertNow(input: Parameters<SkillRepo['upsert']>[0]): { skill: Skill; replaced: boolean } {
    const meta: SkillVersionMeta = input.versionMeta ?? { source: sourceFor(input.source) };
    const now = nowIso();
    const existing = selectBySlug.get(workspaceId, input.slug) as SkillRow | undefined;

    if (existing) {
      const next: Skill = {
        ...toSkill(existing),
        title: input.title,
        description: input.description,
        body: input.body,
        version: input.version,
        author: input.author,
        license: input.license,
        category: input.category,
        tags: input.tags,
        source: input.source,
        sourcePath: input.sourcePath ?? null,
        sourceThreadId: input.sourceThreadId ?? null,
        updatedAt: now,
      };
      const row = update.get(fromSkill(next)) as SkillRow;
      return { skill: record(toSkill(row), meta), replaced: true };
    }

    const skill: Skill = {
      id: newId('skl'),
      workspaceId,
      slug: input.slug,
      title: input.title,
      description: input.description,
      body: input.body,
      version: input.version,
      author: input.author,
      license: input.license,
      category: input.category,
      tags: input.tags,
      source: input.source,
      sourcePath: input.sourcePath ?? null,
      sourceThreadId: input.sourceThreadId ?? null,
      currentVersion: null,
      createdAt: now,
      updatedAt: now,
    };
    insert.run(fromSkill(skill));
    return { skill: record(skill, meta), replaced: false };
}

function editNow(id: Id, patch: Parameters<SkillRepo['edit']>[1], meta: SkillVersionMeta): Skill {
    /*
     * Read, merge, write -- reusing the same `update` statement `upsert` uses
     * on a replacement, so there is one UPDATE against this table and one set
     * of columns to keep in step with the row type.
     *
     * `??` and not `||`: an edit that clears a description to the empty string
     * is a thing people do, and `||` would silently keep the old one. The
     * whole point of this method is that a person can correct what a bot
     * believes, and a field that refuses to be emptied is not correctable.
     */
    const current = get(id);
    if (!current) throw new Error(`skill not found: ${id}`);
    const next: Skill = {
      ...current,
      title: patch.title ?? current.title,
      description: patch.description ?? current.description,
      body: patch.body ?? current.body,
      version: patch.version ?? current.version,
      author: patch.author ?? current.author,
      license: patch.license ?? current.license,
      category: patch.category ?? current.category,
      tags: patch.tags ?? current.tags,
      updatedAt: nowIso(),
    };
    const row = update.get(fromSkill(next)) as SkillRow;
    return record(toSkill(row), meta);
  }
}
