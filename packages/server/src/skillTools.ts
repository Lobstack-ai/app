/**
 * A bot looking after skills: the SKILL.md procedures a bot follows.
 *
 *   list_skills    the workspace's skills (marking the ones you use) and the
 *                  library's, not yet added; `search` finds one by the job
 *   read_skill     one skill's whole SKILL.md
 *   save_skill     write a new skill, or replace one's description and body
 *   attach_skill   start using a skill (adding it from the library first if
 *                  that is where it is). In a conversation this is the skill
 *                  card ("Add the skill <title>"): one per skill per run, a no
 *                  is remembered for the conversation, and a yes reopens the
 *                  run with the skill in its instructions (2026-10-27)
 *   detach_skill   stop using one
 *   delete_skill   remove one from the workspace, and from every bot using it
 *
 * WHY THESE ASK EVERY TIME. A skill is prompt content: it goes into every turn
 * of every bot bound to it, including runs with nobody watching. Writing one,
 * binding one or removing one changes what later runs do, so every change is
 * approval kind `setup` -- it always asks, even on "Never ask", "always allow"
 * is never offered, and a run with nobody watching cannot do it. A bot binds
 * and unbinds skills on itself only; giving another bot a skill is a person's
 * job in that bot's profile.
 *
 * Every change goes through skillService.ts, the code the Skills screen uses,
 * so the size limit and the unbinding rule hold on both doors.
 */

import { renderSkillFile, skillLibrary, slugify, unifiedDiff, type Id, type LocalToolSpec, type Skill } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { installStarterSkill } from './seed.js';
import { declinedInRun, declinedInThread, UNATTENDED_SETUP_REQUEST } from './setupTools.js';
import { addSkill, bindSkill, removeSkill, updateSkill } from './skillService.js';
import { MAX_SKILL_CHARS } from './skills-distill.js';
import { redact } from './vault.js';

export interface SkillToolContext {
  store: Store;
  bus: EventBus;
  botId: Id;
  /** The conversation, for remembering a no to a skill card in it. */
  threadId?: Id;
  /** In a run (orchestrator): the setup rules attach_skill shares with request_connector. Absent: none of them. */
  setup?: {
    runId: () => Id;
    unattended: () => boolean;
    /** Setup cards this run already put to the person. */
    asked: () => Set<string>;
    /** A yes changed what the run has; it reopens with it. */
    onChanged: (gained?: string) => void;
  };
}

/** Words a search for a skill is matched on. */
function skillMatches(words: string[], hay: string): boolean {
  const h = hay.toLowerCase();
  return words.every((w) => h.includes(w));
}

export const SKILL_TOOLS = ['list_skills', 'read_skill', 'save_skill', 'attach_skill', 'detach_skill', 'delete_skill'] as const;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

class SkillToolError extends Error {}

function fileOf(s: Skill): string {
  return renderSkillFile({
    slug: s.slug,
    title: s.title,
    description: s.description,
    body: s.body,
    version: s.version,
    author: s.author,
    license: s.license,
    category: s.category,
    tags: s.tags,
  });
}

export function buildSkillTools(ctx: SkillToolContext): LocalToolSpec[] {
  const { store, bus, botId } = ctx;
  const deps = { store, bus };
  /** What this bot writes is history's "Distilled", by this bot. */
  const written = { source: 'distill', createdBy: botId } as const;

  const bot = () => store.bots.get(botId);

  /** A workspace skill, by name (its slug) or title, ignoring case. */
  function find(key: unknown): Skill | undefined {
    const k = str(key).trim();
    if (!k) return undefined;
    const bySlug = store.skills.bySlug(slugify(k));
    if (bySlug) return bySlug;
    const lower = k.toLowerCase();
    return store.skills.list().find((s) => s.title.toLowerCase() === lower);
  }

  function need(key: unknown): Skill {
    const s = find(key);
    if (!s) throw new SkillToolError(`There is no skill called "${str(key)}" in this workspace. list_skills shows them.`);
    return s;
  }

  /** A library entry not yet in the workspace, by name or title. */
  function fromLibrary(key: unknown) {
    const k = str(key).trim().toLowerCase();
    if (!k) return undefined;
    const lib = skillLibrary(store.skills.list().map((s) => s.slug));
    return lib.find((e) => !e.installed && (e.slug === slugify(k) || e.title.toLowerCase() === k));
  }

  /** What save_skill would write, checked before anyone is asked to approve it. */
  function draft(a: Record<string, unknown>): { slug: string; title: string; description: string; body: string; existing?: Skill } {
    const name = str(a.name).trim();
    if (!name) throw new SkillToolError('A skill needs a name, like "weekly-status-report".');
    const slug = slugify(name);
    const existing = store.skills.bySlug(slug);
    const body = str(a.body);
    const description = str(a.description).trim();
    if (!existing && !body.trim()) throw new SkillToolError('A new skill needs a body: the procedure, step by step.');
    if (!existing && !description) throw new SkillToolError('A new skill needs a description: what it does and when to use it, in one line.');
    if (body.length > MAX_SKILL_CHARS) {
      throw new SkillToolError(`That body is ${Math.round(body.length / 1000)}k characters; a skill can be at most ${MAX_SKILL_CHARS / 1000}k, because it goes into every turn.`);
    }
    return {
      slug,
      title: str(a.title).trim() || existing?.title || name,
      description: description || existing?.description || '',
      body: body.trim() ? body : existing?.body ?? '',
      ...(existing ? { existing } : {}),
    };
  }

  return [
    {
      name: 'list_skills',
      description:
        'List the skills in this workspace -- SKILL.md procedures agents follow -- marking the ones you use, and the ' +
        'library\'s skills not yet added here. With search, only the ones that fit a job ("invoice", "weekly report"). ' +
        'read_skill shows one in full; attach_skill puts the one that fits to the person as a card.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: { search: { type: 'string', description: 'The job, in a few words: "payout reconciliation", "release notes".' } },
      },
      handler: async (args) => {
        const mineIds = new Set(bot()?.skillIds ?? []);
        const here = store.skills.list();
        const words = str(obj(args).search).trim().toLowerCase().split(/\s+/).filter(Boolean);
        const inWorkspace = here
          .filter((s) => !words.length || skillMatches(words, `${s.slug} ${s.title} ${s.description} ${s.category} ${s.tags.join(' ')}`))
          .map((s) => ({ name: s.slug, title: s.title, description: s.description, youUseIt: mineIds.has(s.id) }));
        const inLibrary = skillLibrary(here.map((s) => s.slug))
          .filter((e) => !e.installed)
          .filter((e) => !words.length || skillMatches(words, `${e.slug} ${e.title} ${e.description} ${e.category}`))
          .map((e) => ({ name: e.slug, title: e.title, description: e.description }));
        return {
          inWorkspace,
          inLibrary,
          ...(words.length && inWorkspace.length + inLibrary.length === 0
            ? { note: `No skill fits "${words.join(' ')}". Carry on without one; do not write one unless the person asks.` }
            : {}),
        };
      },
    },

    {
      name: 'read_skill',
      description: "One skill's whole SKILL.md, from this workspace or the library.",
      readOnly: true,
      parameters: { type: 'object', properties: { skill: { type: 'string', description: 'By name or title.' } }, required: ['skill'] },
      handler: async (args) => {
        const a = obj(args);
        const s = find(a.skill);
        if (s) return { name: s.slug, inWorkspace: true, youUseIt: (bot()?.skillIds ?? []).includes(s.id), file: fileOf(s) };
        const lib = fromLibrary(a.skill);
        if (lib) return { name: lib.slug, inWorkspace: false, title: lib.title, description: lib.description, note: 'In the library, not added yet. attach_skill adds it and starts using it.' };
        throw new SkillToolError(`There is no skill called "${str(a.skill)}". list_skills shows them.`);
      },
    },

    {
      name: 'save_skill',
      description:
        'Write a skill: a reusable procedure, step by step, that an agent follows for one kind of job. With the name of an ' +
        'existing skill, replaces its description and body (only what you give). Write it so it works on any future day, ' +
        'not just today. Only when the person asks for it. Always asks the person.',
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short and lowercase, like "weekly-status-report".' },
          title: { type: 'string', description: 'Human title, like "Weekly status report".' },
          description: { type: 'string', description: 'One line: what it does and when to use it.' },
          body: { type: 'string', description: 'The procedure, in Markdown.' },
        },
        required: ['name'],
      },
      targetFor: (args) => `save_skill:${slugify(str(obj(args).name))}`,
      intentionFor: (args) => {
        const name = str(obj(args).name);
        return store.skills.bySlug(slugify(name)) ? `Change the skill ${name}` : `Add a skill called ${name}`;
      },
      detailFor: (args) => {
        const d = draft(obj(args));
        const after = renderSkillFile({ slug: d.slug, title: d.title, description: d.description, body: d.body, version: d.existing?.version ?? '', author: d.existing?.author ?? '', license: d.existing?.license ?? '', category: d.existing?.category ?? '', tags: d.existing?.tags ?? [] });
        if (!d.existing) return redact(after);
        const diff = unifiedDiff({ path: `${d.slug}/SKILL.md`, before: fileOf(d.existing), after });
        if (!diff) throw new SkillToolError('Nothing would change.');
        const users = store.bots.list().filter((b) => b.skillIds.includes(d.existing!.id)).map((b) => b.name);
        return redact(`${diff}${users.length ? `\n\nUsed by: ${users.join(', ')}` : ''}`);
      },
      handler: async (args) => {
        const d = draft(obj(args));
        if (d.existing) {
          const s = updateSkill(deps, d.existing.id, { title: redact(d.title), description: redact(d.description), body: redact(d.body) }, written);
          return { ok: true, changed: s.slug };
        }
        const { skill } = addSkill(deps, {
          text: redact(renderSkillFile({ slug: d.slug, title: d.title, description: d.description, body: d.body, version: '', author: '', license: '', category: '', tags: [] })),
        }, written);
        return { ok: true, added: skill.slug, note: 'Added to the workspace. attach_skill starts using it.' };
      },
    },

    {
      name: 'attach_skill',
      description:
        'Start using a skill yourself, from this workspace or the library (added to the workspace first). The person ' +
        'sees one card, "Add the skill <title>", and says yes or not now; after a yes the skill is in your instructions ' +
        'from the next turn of this same run. Say why in one short line before you call it. It is read at the start of ' +
        'every conversation from then on.',
      readOnly: false,
      kind: 'setup',
      parameters: { type: 'object', properties: { skill: { type: 'string', description: 'By name or title.' } }, required: ['skill'] },
      targetFor: (args) => `attach_skill:${slugify(str(obj(args).skill))}`,
      intentionFor: (args) => `Start using the skill ${str(obj(args).skill)}`,
      detailFor: (args) => {
        const a = obj(args);
        const s = find(a.skill);
        const lib = s ? undefined : fromLibrary(a.skill);
        if (s && (bot()?.skillIds ?? []).includes(s.id)) throw new SkillToolError(`You already use "${s.slug}".`);
        if (!s && !lib) throw new SkillToolError(`There is no skill called "${str(a.skill)}". list_skills shows them.`);
        const slug = s?.slug ?? lib!.slug;
        const setup = ctx.setup;
        if (setup) {
          if (setup.unattended()) throw new SkillToolError(UNATTENDED_SETUP_REQUEST);
          if (declinedInThread(store, ctx.threadId, (t) => t === `attach_skill:${slug}`)) {
            throw new SkillToolError(`The person said no to the skill "${slug}" earlier in this conversation. Do not ask again: carry on without it.`);
          }
          if (declinedInRun(store, setup.runId())) {
            throw new SkillToolError('The person already said no to a suggestion in this run. Do not suggest another: carry on with what you have.');
          }
          if (setup.asked().has(`skill:${slug}`)) {
            throw new SkillToolError('You already asked the person for this in this run. Do not ask again: carry on without it.');
          }
          setup.asked().add(`skill:${slug}`);
        }
        return s ? redact(`${s.title}\n${s.description}`) : redact(`${lib!.title} (from the library)\n${lib!.description}`);
      },
      handler: async (args) => {
        const a = obj(args);
        let s = find(a.skill);
        if (!s) {
          const lib = fromLibrary(a.skill);
          const installed = lib ? installStarterSkill(store, lib.slug) : undefined;
          if (!installed) throw new SkillToolError(`There is no skill called "${str(a.skill)}".`);
          if (installed.added) bus.emit('skill.updated', { skill: installed.skill });
          s = installed.skill;
        }
        bindSkill(deps, botId, s.id, true);
        if (ctx.setup) {
          ctx.setup.onChanged(`the skill ${s.title}`);
          return {
            ok: true,
            using: s.slug,
            text: `You use the skill ${s.title} now. It is in your instructions from the next turn of this run: end this reply with one short line.`,
          };
        }
        return { ok: true, using: s.slug };
      },
    },

    {
      name: 'detach_skill',
      description: 'Stop using a skill yourself. It stays in the workspace for other agents. Always asks the person.',
      readOnly: false,
      kind: 'setup',
      parameters: { type: 'object', properties: { skill: { type: 'string' } }, required: ['skill'] },
      targetFor: (args) => `detach_skill:${slugify(str(obj(args).skill))}`,
      intentionFor: (args) => `Stop using the skill ${str(obj(args).skill)}`,
      detailFor: (args) => {
        const s = need(obj(args).skill);
        if (!(bot()?.skillIds ?? []).includes(s.id)) throw new SkillToolError(`You do not use "${s.slug}".`);
        return redact(`${s.title}\n${s.description}`);
      },
      handler: async (args) => {
        const s = need(obj(args).skill);
        bindSkill(deps, botId, s.id, false);
        return { ok: true, stopped: s.slug };
      },
    },

    {
      name: 'delete_skill',
      description:
        'Remove a skill from the workspace, and from every agent that uses it. It cannot be undone, though a library skill ' +
        'can be added again. Always asks the person; only when they asked for it.',
      readOnly: false,
      irreversible: true,
      kind: 'setup',
      parameters: { type: 'object', properties: { skill: { type: 'string' } }, required: ['skill'] },
      targetFor: (args) => `delete_skill:${slugify(str(obj(args).skill))}`,
      intentionFor: (args) => `Delete the skill ${str(obj(args).skill)}`,
      detailFor: (args) => {
        const s = need(obj(args).skill);
        const users = store.bots.list().filter((b) => b.skillIds.includes(s.id)).map((b) => b.name);
        return redact(`${s.title}\n${s.description}\n\n${users.length ? `Used by: ${users.join(', ')}` : 'No agent uses it.'}`);
      },
      handler: async (args) => {
        const s = need(obj(args).skill);
        removeSkill(deps, s.id);
        return { ok: true, deleted: s.slug };
      },
    },
  ];
}
