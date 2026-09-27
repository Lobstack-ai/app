import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Skill, type Id } from '@harness/core';
import { fromSkill, toSkill, type SkillRow } from '../rows.js';
import type { SkillRepo } from '../types.js';

/**
 * Skills are stored by slug, and the slug is the identity.
 *
 * `upsert` rather than `create` because the natural act is re-pasting: a skill
 * gets a new version upstream, you copy it again, and you expect the one you
 * already had to be updated rather than to end up with two that both go into
 * the prompt. Every bot that had it bound keeps it bound, because the id does
 * not change on replacement — which is the reason this is an UPDATE on conflict
 * and not a DELETE followed by an INSERT.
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
                        created_at, updated_at)
     VALUES (@id, @workspace_id, @slug, @title, @description, @body, @version, @author,
             @license, @category, @tags_json, @source, @source_path, @source_thread_id,
             @created_at, @updated_at)`,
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
        return { skill: toSkill(row), replaced: true };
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
        createdAt: now,
        updatedAt: now,
      };
      insert.run(fromSkill(skill));
      return { skill, replaced: false };
    },
    rename(id, slug, title) {
      const row = renameStmt.get(slug, title, nowIso(), id) as SkillRow | undefined;
      if (!row) throw new Error(`skill not found: ${id}`);
      return toSkill(row);
    },
    edit(id, patch) {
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
      return toSkill(row);
    },
    remove(id) {
      removeStmt.run(id);
    },
  };
}
