import {
  botTemplate,
  DEFAULT_MODEL_POLICY,
  parseSkillFile,
  SEED_SKILL_SLUGS,
  SEED_TEMPLATE_IDS,
  starterSkill,
  stripStarterKnowledge,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { Skill } from '@harness/core';
import type { EventBus } from './bus.js';
import { log } from './logger.js';

/**
 * First-run content.
 *
 * A workspace with no bots is a dead end, so a fresh database gets a few that
 * demonstrate the shape of the product without pretending to be configured.
 * Each one is deliberately generic: the user renames them, and none of them
 * carries a brand.
 *
 * WHY THERE IS NO LIST OF BOTS IN THIS FILE
 *
 * There used to be, and the create screen had a different one. The two drifted
 * -- the daemon seeded "Triage" while the client offered "Inbox triage" with a
 * different prompt -- and a user who created a bot ended up looking at four
 * bots that read as one list of fixed roles with two entries duplicated. Both
 * now read `BOT_TEMPLATES` in `@harness/core`, and `SEED_TEMPLATE_IDS` says
 * which of them a new workspace starts with and argues for that choice.
 *
 * They start with no connectors. They can search and read the web (built in,
 * see `builtinBrowserSpec`), but reach none of the user's tools until one is
 * attached.
 *
 * AND WHY THERE IS NO LIST OF SKILLS EITHER
 *
 * The same rule, for the same reason. `STARTER_SKILLS` in `@harness/core` holds
 * the SKILL.md files and `SEED_SKILL_SLUGS` says which of them a new workspace
 * installs; this file resolves them and stores them, and declares nothing.
 * They are installed and left unbound -- see the note above `STARTER_SKILLS`
 * for why binding four skills to three bots is a cost nobody asked for.
 */

/**
 * Install one starter skill by slug: the seeder's path, and the library's.
 *
 * `skill.addFromLibrary` calls this rather than a copy of it, so a skill added
 * from the library and one a new workspace was seeded with cannot differ in
 * what got parsed or how it was labelled.
 *
 * Idempotent by slug. A skill already here -- seeded, pasted under the same
 * name, or added from the library a moment ago -- is returned as it is and not
 * overwritten, because it may have been edited since and `upsert` would put
 * the shipped text back over those edits without a word.
 *
 * Undefined for a slug `core` does not have; the caller decides whether that
 * is a thrown mistake (seeding) or a refused request (the library).
 */
export function installStarterSkill(
  store: Store,
  slug: string,
): { skill: Skill; added: boolean } | undefined {
  const starter = starterSkill(slug);
  if (!starter) return undefined;

  const existing = store.skills.bySlug(starter.slug);
  if (existing) return { skill: existing, added: false };

  const parsed = parseSkillFile(starter.file, starter.slug);
  const { skill } = store.skills.upsert({
    slug: parsed.slug,
    title: parsed.title,
    description: parsed.description,
    body: parsed.body,
    version: parsed.version,
    author: parsed.author,
    license: parsed.license,
    category: parsed.category,
    tags: parsed.tags,
    source: 'starter',
    sourcePath: null,
  });
  return { skill, added: true };
}

export function seedIfEmpty(store: Store, bus: EventBus, opts: { agents?: boolean } = {}): boolean {
  const agents = opts.agents !== false;
  if (store.bots.list({ includeArchived: true }).length > 0) return false;
  /*
   * Without agents, "empty" also means no skills yet: otherwise a person who
   * deleted the starter skills would get them back on every open.
   */
  if (!agents && store.skills.list().length > 0) return false;

  store.tx(() => {
    for (const id of agents ? SEED_TEMPLATE_IDS : []) {
      // Throw rather than skip: a seed id with no template is a mistake in
      // core, and a workspace quietly starting with two bots instead of three
      // is the kind of thing nobody notices for a release.
      const seed = botTemplate(id);
      if (!seed) throw new Error(`seed template not found: ${id}`);
      const bot = store.bots.create({
        name: seed.name,
        role: seed.role,
        systemPrompt: seed.systemPrompt,
        approvalPolicy: seed.approvalPolicy,
        connectorIds: [],
        modelPolicy: { ...DEFAULT_MODEL_POLICY },
      });
      store.channels.dmFor(bot.id, bot.name);
    }

    if (agents) {
      const all = store.bots.list();
      store.channels.create({
        kind: 'channel',
        name: 'general',
        memberBotIds: all.map((b) => b.id),
      });
    }

    /*
     * The starter skills go in through the same parser a paste does.
     *
     * `parseSkillFile` is the one reader of the format, so a starter skill and a
     * pasted one cannot end up differing in what got kept -- and if these four
     * parse to the wrong slug, so does everything a user pastes.
     *
     * `upsert` keys on slug, not on id, and this runs only on a workspace with no
     * bots in it, so there is nothing here to collide with. Nothing is bound: no
     * `skillIds` is passed to any bot above, and a bound skill is prompt content
     * billed on every turn until somebody unbinds it.
     */
    for (const slug of SEED_SKILL_SLUGS) {
      // Throw rather than skip, exactly as above: a slug with no file is a
      // mistake in core, and a workspace quietly starting with three skills
      // instead of four is the kind of thing nobody notices for a release.
      if (!installStarterSkill(store, slug)) throw new Error(`starter skill not found: ${slug}`);
    }

    /*
     * No starter text in the knowledge. It used to hold instructions about the
     * box itself, which every agent then read -- and was billed for -- on
     * every request, and which an export showed as if it were a fact. The
     * guidance is the editor's placeholder now (Settings › Memory).
     */
  });

  for (const bot of store.bots.list()) bus.emit('bot.updated', { bot });
  // The same event `skill.add` emits, for the same reason: a client already
  // holding a bootstrap learns about these without being told to reload.
  for (const skill of store.skills.list()) bus.emit('skill.updated', { skill });
  bus.emit('presence.updated', { presence: store.presence() });
  log().info('seed', agents ? 'created starter bots, skills and #general' : 'created starter skills', {
    bots: agents ? SEED_TEMPLATE_IDS.length : 0,
    skills: SEED_SKILL_SLUGS.length,
  });
  return true;
}

/**
 * Take the old starter guidance out of a workspace's knowledge, once, when it
 * is still there. Idempotent: a workspace without it is not touched, and the
 * person's own lines are kept exactly as they were (core `stripStarterKnowledge`).
 */
export function dropStarterKnowledge(store: Store): boolean {
  const md = store.workspace.get().knowledgeMd;
  const next = stripStarterKnowledge(md);
  if (next === md) return false;
  store.workspace.update({ knowledgeMd: next });
  return true;
}

/** `pnpm seed` — force a reseed into an explicit database, for demos and tests. */
if (process.argv[1]?.endsWith('seed.ts')) {
  const { openStore } = await import('@harness/store');
  const { loadConfig } = await import('./config.js');
  const { EventBus } = await import('./bus.js');
  const config = loadConfig();
  const store = openStore({ file: config.dbFile, workspaceName: config.product.displayName });
  const created = seedIfEmpty(store, new EventBus());
  console.log(created ? 'Seeded.' : 'Already has agents — nothing to do.');
  store.close();
}
