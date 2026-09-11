/**
 * Agent Skills: reading a SKILL.md, and deciding what it is.
 *
 * A Skill is a folder with a SKILL.md at its root. That is the whole format.
 * It is Markdown, it has no credentials, and it is portable to any agent that
 * reads a skills directory — which is exactly what makes it different from a
 * Connector, and why the two activate differently in this app. A Connector is
 * added, authorised and vaulted, because it holds a secret. A Skill is pasted,
 * because it is text.
 *
 * ── WHY THIS PARSER EXISTS AT ALL ───────────────────────────────────────────
 *
 * It would be easier to store whatever the user pasted and inject it verbatim.
 * That fails the first time somebody pastes two skills, because nothing in the
 * blob says where one ends, what it is called, or when the model should reach
 * for it. The frontmatter is the part the agent matches on; dropping it and
 * keeping only the prose throws away the trigger and leaves the instructions.
 *
 * So: parse the frontmatter, keep the body, and keep them separate.
 *
 * ── WHY IT IS HAND-ROLLED ───────────────────────────────────────────────────
 *
 * No YAML library. Frontmatter in a SKILL.md is a flat map of scalars with one
 * optional nested `metadata:` block, and a real YAML parser would accept a
 * great deal more than that — anchors, tags, multi-document streams — from a
 * file a user pasted from the internet into a process holding their
 * credentials. The subset below is the subset the format actually uses, and
 * anything outside it is ignored rather than interpreted.
 *
 * ── WHAT A MALFORMED FILE DOES ──────────────────────────────────────────────
 *
 * It still installs. A skill with no frontmatter, or frontmatter we cannot
 * read, becomes a skill whose slug is derived from its first heading and whose
 * description is empty — and `parseSkillFile` says so in `warnings`, which the
 * UI shows. Refusing the paste would be worse: the user has something that
 * works in another agent, and telling them their file is invalid because our
 * reader is strict is our problem presented as theirs.
 */

/** A skill as it exists once read. The body is the instructions; the rest is how it is found. */
export interface ParsedSkill {
  /**
   * Directory name, and the identity of the skill. Taken from frontmatter
   * `name`, which is what Claude Code and the Lobstack archive both put there —
   * it is a slug, not a title.
   */
  slug: string;
  /** Human title. Frontmatter `metadata.title` when present, else the slug. */
  title: string;
  /**
   * One line: what it does and WHEN TO USE IT. This is the half the model
   * matches on, so it is kept out of the body and shown on its own.
   */
  description: string;
  /** Everything below the frontmatter, verbatim. */
  body: string;
  version: string;
  author: string;
  license: string;
  category: string;
  tags: string[];
  /** Anything we could not read, in words a user can act on. */
  warnings: string[];
}

const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * Turn a title or heading into a directory-safe slug.
 *
 * Lowercase, non-alphanumerics collapsed to single hyphens, trimmed. A skill
 * whose slug came out empty gets `skill`, because a name we cannot derive is
 * still better than a folder called "".
 */
export function slugify(input: string): string {
  const s = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || 'skill';
}

/** Strip one layer of matching quotes, and undo the two escapes a quoted scalar can carry. */
function unquote(raw: string): string {
  const v = raw.trim();
  const open = v.charAt(0);
  if (v.length >= 2 && ((open === '"' && v.endsWith('"')) || (open === "'" && v.endsWith("'")))) {
    const inner = v.slice(1, -1);
    return open === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner;
  }
  return v;
}

/** `[a, b, c]` or `a, b, c`. Anything else yields no tags rather than a guess. */
function parseList(raw: string): string[] {
  const v = raw.trim().replace(/^\[|\]$/g, '');
  return v
    .split(',')
    .map((t) => unquote(t))
    .filter(Boolean);
}

/**
 * Read the frontmatter block into a flat map, with `metadata:` children
 * flattened to `metadata.<key>`.
 *
 * Indentation is the only nesting signal honoured, and only one level of it.
 * That is what the format uses; deeper structures are skipped rather than
 * flattened into keys nobody reads.
 */
function parseFrontmatter(block: string): Map<string, string> {
  const out = new Map<string, string>();
  let parent: string | null = null;

  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const indented = /^[ \t]+/.test(line);
    const m = line.match(/^[ \t]*([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.*)$/);
    if (!m) continue;

    const key = m[1] ?? '';
    const rest = m[2] ?? '';
    if (!key) continue;
    if (indented && parent) {
      out.set(`${parent}.${key}`, rest);
      continue;
    }
    if (rest.trim() === '') {
      // A key with no value opens a block: `metadata:` followed by indented children.
      parent = key;
      continue;
    }
    parent = null;
    out.set(key, rest);
  }
  return out;
}

/** The first ATX heading in a body, used only when frontmatter gave us no name. */
function firstHeading(body: string): string | null {
  const m = body.match(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t]*$/m);
  return m?.[1] ? m[1].trim() : null;
}

/**
 * Read a SKILL.md.
 *
 * `fallbackSlug` is the folder name when the file came from disk — a dropped
 * folder already carries the skill's identity in its own name, and that is a
 * better guess than a heading.
 */
export function parseSkillFile(text: string, fallbackSlug?: string): ParsedSkill {
  const warnings: string[] = [];
  const match = text.match(FRONTMATTER);

  const fm = match?.[1] ? parseFrontmatter(match[1]) : new Map<string, string>();
  const body = (match ? text.slice(match[0].length) : text).trim();

  if (!match) {
    warnings.push(
      'No --- frontmatter block, so this skill has no description for the model to match on. ' +
        'It will still be included in full.',
    );
  }

  const rawName = fm.get('name') ? unquote(fm.get('name')!) : '';
  const title = fm.get('metadata.title') ? unquote(fm.get('metadata.title')!) : '';

  let slug = rawName ? slugify(rawName) : '';
  if (!slug && fallbackSlug) slug = slugify(fallbackSlug);
  if (!slug && title) slug = slugify(title);
  if (!slug) {
    const heading = firstHeading(body);
    if (heading) slug = slugify(heading);
  }
  if (!slug) {
    slug = 'skill';
    warnings.push('Could not work out a name for this skill. Rename it after adding.');
  }

  const description = fm.get('description') ? unquote(fm.get('description')!) : '';
  if (match && !description) {
    warnings.push(
      'The frontmatter has no description. A skill without one is much less likely to fire, ' +
        'because the description is what the model matches against.',
    );
  }

  if (!body) warnings.push('This skill has no body — there are no instructions in it.');

  return {
    slug,
    title: title || rawName || slug,
    description,
    body,
    version: fm.get('metadata.version') ? unquote(fm.get('metadata.version')!) : '',
    author: fm.get('metadata.author') ? unquote(fm.get('metadata.author')!) : '',
    license: fm.get('license') ? unquote(fm.get('license')!) : '',
    category: fm.get('metadata.category') ? unquote(fm.get('metadata.category')!) : '',
    tags: fm.get('metadata.tags') ? parseList(fm.get('metadata.tags')!) : [],
    warnings,
  };
}

/**
 * Render a stored skill back to a SKILL.md.
 *
 * Round-tripping matters because a skill that came in from one agent should be
 * able to leave for another. Anything we could not read we do not invent, so an
 * empty field is omitted rather than emitted blank.
 */
export function renderSkillFile(s: Omit<ParsedSkill, 'warnings'>): string {
  const q = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const meta: string[] = [];
  if (s.title && s.title !== s.slug) meta.push(`  title: ${q(s.title)}`);
  if (s.version) meta.push(`  version: ${s.version}`);
  if (s.author) meta.push(`  author: ${s.author}`);
  if (s.category) meta.push(`  category: ${s.category}`);
  if (s.tags.length) meta.push(`  tags: [${s.tags.join(', ')}]`);

  const head = ['---', `name: ${s.slug}`];
  if (s.description) head.push(`description: ${q(s.description)}`);
  if (s.license) head.push(`license: ${s.license}`);
  if (meta.length) head.push('metadata:', ...meta);
  head.push('---');

  return `${head.join('\n')}\n\n${s.body.trim()}\n`;
}
