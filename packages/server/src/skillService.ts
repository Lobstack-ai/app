/**
 * Adding, editing and removing a skill, and binding one to a bot: the one
 * implementation the Skills screen (`skill.add`, `skill.update`, `skill.remove`)
 * and a bot's `save_skill`, `attach_skill`, `detach_skill` and `delete_skill`
 * all call, so a size limit or an unbinding rule cannot hold on one door and
 * not the other.
 */

import {
  ErrorCodes,
  parseSkillFile,
  ProtocolError,
  unifiedDiff,
  type Bot,
  type Id,
  type Skill,
  type SkillVersion,
  type SkillVersionSource,
} from '@harness/core';
import type { SkillVersionMeta, Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { MAX_SKILL_CHARS } from './skills-distill.js';

export interface SkillServiceDeps {
  store: Store;
  bus: Pick<EventBus, 'emit'>;
}

/** A skill file's text, parsed and stored; replacing the one with the same name. */
export function addSkill(
  deps: SkillServiceDeps,
  input: { text: string; slugHint?: string | null; sourcePath?: string | null },
  /** Who and why, for the version this appends. Absent: a person pasting it. */
  meta?: SkillVersionMeta,
): { skill: Skill; replaced: boolean; warnings: string[] } {
  const text = input.text ?? '';
  if (!text.trim()) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing to add — the text is empty.');
  }
  // A skill is prompt content, and prompt content is billed on every turn of
  // every bot it is bound to. A runaway paste is a standing cost, not a
  // one-off, so it is refused at the door with the size named.
  if (text.length > MAX_SKILL_CHARS) {
    throw new ProtocolError(
      ErrorCodes.BAD_REQUEST,
      `That skill is ${Math.round(text.length / 1000)}k characters. The limit is ` +
        `${MAX_SKILL_CHARS / 1000}k, because a skill goes into the prompt on every ` +
        `turn of every agent that uses it.`,
    );
  }
  const parsed = parseSkillFile(text, input.slugHint ?? undefined);
  const { skill, replaced } = deps.store.skills.upsert({
    slug: parsed.slug,
    title: parsed.title,
    description: parsed.description,
    body: parsed.body,
    version: parsed.version,
    author: parsed.author,
    license: parsed.license,
    category: parsed.category,
    tags: parsed.tags,
    source: input.sourcePath ? 'folder' : 'paste',
    sourcePath: input.sourcePath ?? null,
    ...(meta ? { versionMeta: meta } : {}),
  });
  deps.bus.emit('skill.updated', { skill });
  return { skill, replaced, warnings: parsed.warnings };
}

export interface SkillPatch {
  title?: string;
  description?: string;
  body?: string;
  version?: string;
  author?: string;
  license?: string;
  category?: string;
  tags?: string[];
}

/**
 * Edit a skill in place. The size check is `addSkill`'s, on the same constant:
 * a limit enforced on only one of the two doors that write a body is not a
 * limit.
 */
export function updateSkill(deps: SkillServiceDeps, skillId: Id, p: SkillPatch, meta?: SkillVersionMeta): Skill {
  const existing = deps.store.skills.require(skillId);
  if (p.body !== undefined) checkBodySize(p.body);
  if (p.title !== undefined && !p.title.trim()) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A skill needs a title.');
  }
  /* Only the fields that were sent. */
  const patch: Parameters<typeof deps.store.skills.edit>[1] = {};
  if (p.title !== undefined) patch.title = p.title.trim();
  if (p.description !== undefined) patch.description = p.description.trim();
  if (p.body !== undefined) patch.body = p.body;
  if (p.version !== undefined) patch.version = p.version.trim();
  if (p.author !== undefined) patch.author = p.author.trim();
  if (p.license !== undefined) patch.license = p.license.trim();
  if (p.category !== undefined) patch.category = p.category.trim();
  if (p.tags !== undefined) patch.tags = p.tags.map((t) => t.trim()).filter(Boolean);
  const skill = deps.store.skills.edit(existing.id, patch, meta ?? { source: 'user' });
  deps.bus.emit('skill.updated', { skill });
  return skill;
}

function checkBodySize(body: string): void {
  if (body.length > MAX_SKILL_CHARS) {
    throw new ProtocolError(
      ErrorCodes.BAD_REQUEST,
      `A skill can be at most ${MAX_SKILL_CHARS.toLocaleString()} characters; this one is ` +
        `${body.length.toLocaleString()}. It is sent to the model on every turn, so the ` +
        `limit is about the bill as much as the context window.`,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Versions (bots that learn, step 3)                                  */
/* ------------------------------------------------------------------ */

/*
 * Every write of a skill's words appends a version; that happens in the store
 * (repos/skills.ts), so the paths that never come through here -- a pack, a
 * shared workspace, a starter install -- are versioned too. This is the API the
 * rest of the server uses to save, restore and compare.
 */

export interface SaveVersionInput {
  skillId: Id;
  body: string;
  title?: string;
  description?: string;
  source: SkillVersionSource;
  /** A person's name, a bot id, or null. */
  createdBy?: string | null;
  improvementId?: Id | null;
}

/**
 * Save new words for a skill as its next version, and make them current. One
 * transaction. A save whose title, description and body all match the
 * current version changes nothing and returns the current version.
 */
export function saveVersion(deps: SkillServiceDeps, input: SaveVersionInput): SkillVersion {
  const existing = deps.store.skills.require(input.skillId);
  checkBodySize(input.body);
  if (input.title !== undefined && !input.title.trim()) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A skill needs a title.');
  }
  const before = existing.currentVersion;
  const skill = deps.store.skills.edit(
    existing.id,
    {
      body: input.body,
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
    },
    { source: input.source, createdBy: input.createdBy ?? null, improvementId: input.improvementId ?? null },
  );
  if (skill.currentVersion !== before) deps.bus.emit('skill.updated', { skill });
  return currentVersionOf(deps, skill);
}

/**
 * Make an old version current again, by writing a NEW version that copies it.
 * History never rewrites: restoring 1 over 2 gives 3, equal to 1.
 */
export function restoreVersion(
  deps: SkillServiceDeps,
  input: { skillId: Id; n: number; createdBy?: string | null },
): SkillVersion {
  const old = deps.store.skills.version(input.skillId, input.n);
  if (!old) throw new ProtocolError(ErrorCodes.NOT_FOUND, `Version ${input.n} of that skill is not here.`);
  return saveVersion(deps, {
    skillId: input.skillId,
    body: old.body,
    title: old.title,
    description: old.description,
    source: 'restore',
    createdBy: input.createdBy ?? null,
  });
}

/** Newest first. */
export function listVersions(deps: Pick<SkillServiceDeps, 'store'>, skillId: Id): SkillVersion[] {
  deps.store.skills.require(skillId);
  return deps.store.skills.versions(skillId);
}

/**
 * A line diff from version `a` to version `b` of SKILL.md's body, as unified
 * diff text (the same text the approval card and Files show with DiffView).
 * Empty when they say the same thing.
 */
export function diffVersions(deps: Pick<SkillServiceDeps, 'store'>, skillId: Id, a: number, b: number): string {
  const skill = deps.store.skills.require(skillId);
  const va = deps.store.skills.version(skillId, a);
  const vb = deps.store.skills.version(skillId, b);
  if (!va || !vb) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That version of the skill is not here.');
  // As files that end in a newline, so a body typed without one does not show
  // its last line as changed, with "\ No newline at end of file", on every save.
  const asFile = (t: string) => (t.endsWith('\n') ? t : `${t}\n`);
  return unifiedDiff({ path: `${skill.slug}/SKILL.md`, before: asFile(va.body), after: asFile(vb.body) });
}

function currentVersionOf(deps: Pick<SkillServiceDeps, 'store'>, skill: Skill): SkillVersion {
  const v = skill.currentVersion !== null ? deps.store.skills.version(skill.id, skill.currentVersion) : undefined;
  if (!v) throw new ProtocolError(ErrorCodes.INTERNAL, 'The skill saved, but its version could not be read back.');
  return v;
}

/**
 * Remove a skill from the workspace. Unbound everywhere first, for the same
 * reason `connector.remove` does: a bot left pointing at a skill that no
 * longer exists silently composes a shorter prompt on every run and never
 * says why.
 */
export function removeSkill(deps: SkillServiceDeps, skillId: Id): void {
  deps.store.skills.require(skillId);
  for (const bot of deps.store.bots.list({ includeArchived: true })) {
    if (!bot.skillIds.includes(skillId)) continue;
    const updated = deps.store.bots.update(bot.id, { skillIds: bot.skillIds.filter((id) => id !== skillId) });
    deps.bus.emit('bot.updated', { bot: updated });
  }
  deps.store.skills.remove(skillId);
  deps.bus.emit('skill.removed', { skillId });
}

/** Give a bot a skill, or take one away. A no-op when it already is that way. */
export function bindSkill(deps: SkillServiceDeps, botId: Id, skillId: Id, on: boolean): Bot {
  deps.store.skills.require(skillId);
  const bot = deps.store.bots.get(botId);
  if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent does not exist.');
  const has = bot.skillIds.includes(skillId);
  if (has === on) return bot;
  const updated = deps.store.bots.update(bot.id, {
    skillIds: on ? [...bot.skillIds, skillId] : bot.skillIds.filter((id) => id !== skillId),
  });
  deps.bus.emit('bot.updated', { bot: updated });
  return updated;
}
