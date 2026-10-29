import { describe, expect, it } from 'vitest';
import {
  SEED_SKILL_SLUGS,
  SKILL_CATEGORIES,
  SKILL_GROUP,
  STARTER_SKILLS,
  skillLibrary,
  starterSkill,
  type StarterSkill,
} from './skill-templates.js';
import { parseSkillFile, renderSkillFile } from './skills.js';
import { CATALOG_GROUPS } from './protocol.js';

/**
 * The starter set is text that the daemon parses and then charges the user for
 * on every turn of every bot it gets bound to, so the tests here are about the
 * two things a reader of `seed.ts` is entitled to assume: that every entry
 * survives the parser intact, and that none of them is quietly enormous.
 *
 * The wording of any individual skill is not tested. It is prose, it will be
 * edited, and a test that pinned a sentence would only teach people to update
 * the test.
 */

const parsed = (s: StarterSkill) => parseSkillFile(s.file, s.slug);

describe('the starter skill catalogue', () => {
  it('has no two entries with the same slug', () => {
    // `store.skills.upsert` keys on slug, so a duplicate would seed twice and
    // the second would silently replace the first rather than fail.
    const slugs = STARTER_SKILLS.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('declares the same slug the file itself declares', () => {
    /*
     * The catalogue repeats the slug outside the text so it can be indexed
     * without parsing. If the two disagree, `seed.ts` looks the skill up under
     * one name and stores it under the other -- and `SEED_SKILL_SLUGS` then
     * names something the database does not contain.
     */
    for (const s of STARTER_SKILLS) {
      expect(parsed(s).slug, s.slug).toBe(s.slug);
    }
  });

  it('parses every entry with no warnings at all', () => {
    /*
     * `parseSkillFile` warns about a missing frontmatter block, a missing
     * description and an empty body. A warning on something we shipped is a
     * defect rather than a note for the user: the description is the line the
     * model matches on, so a starter skill without one is installed, listed,
     * and never fires.
     */
    for (const s of STARTER_SKILLS) {
      expect(parsed(s).warnings, s.slug).toEqual([]);
    }
  });

  it('gives every entry a title that is not its own slug', () => {
    // The list shows the title and the slug side by side. Without
    // `metadata.title` the parser falls back to the slug, and the row reads
    // "commit-message   commit-message".
    for (const s of STARTER_SKILLS) {
      const p = parsed(s);
      expect(p.title, s.slug).not.toBe(p.slug);
      expect(p.title.trim(), s.slug).not.toBe('');
    }
  });

  it('gives every entry a real procedure rather than a description of one', () => {
    /*
     * The point of shipping these is that the Skills screen teaches "a skill is
     * a method". A skill whose body is two sentences about a topic teaches the
     * opposite, so each one has to carry numbered steps and a stated occasion
     * for using it.
     */
    for (const s of STARTER_SKILLS) {
      const body = parsed(s).body;
      expect(body.length, s.slug).toBeGreaterThan(400);
      expect(body, s.slug).toContain('## When to use this');
      expect(body, s.slug).toMatch(/^1\. /m);
      expect(body, s.slug).toMatch(/^4\. /m);
    }
  });

  it('keeps every entry to about a kilobyte', () => {
    /*
     * `MAX_SKILL_CHARS` is 64,000, which is a ceiling on abuse and not a budget.
     * The real constraint is that a bound skill is in the prompt on every turn
     * forever, so the cost of a long one is paid continuously. This holds the
     * set near where it was written, which makes a later addition argue for its
     * length instead of drifting into it.
     */
    for (const s of STARTER_SKILLS) {
      expect(s.file.length, s.slug).toBeLessThan(2_000);
    }
  });

  it('claims no author, licence or version it cannot support', () => {
    /*
     * These arrived with the app. Writing a product name in here would put
     * branding in a second file when `product.config.json` is the only one
     * allowed to hold it -- and an exported starter skill would then assert an
     * authorship and a licence nobody chose.
     */
    for (const s of STARTER_SKILLS) {
      const p = parsed(s);
      expect(p.author, s.slug).toBe('');
      expect(p.license, s.slug).toBe('');
      expect(p.version, s.slug).toBe('');
    }
  });

  it('round-trips back out to a file another agent could read', () => {
    // A skill is worth its text, so it has to be able to leave. `skill.export`
    // renders from the stored fields, not from the original file.
    for (const s of STARTER_SKILLS) {
      const p = parsed(s);
      const again = parseSkillFile(renderSkillFile(p));
      expect(again.slug, s.slug).toBe(p.slug);
      expect(again.title, s.slug).toBe(p.title);
      expect(again.description, s.slug).toBe(p.description);
      expect(again.body, s.slug).toBe(p.body);
      expect(again.warnings, s.slug).toEqual([]);
    }
  });

  it('resolves every slug the first run installs', () => {
    expect(SEED_SKILL_SLUGS.length).toBeGreaterThan(0);
    for (const slug of SEED_SKILL_SLUGS) expect(starterSkill(slug), slug).toBeDefined();
  });

  it('answers with undefined for a slug it does not have', () => {
    expect(starterSkill('not-a-starter-skill')).toBeUndefined();
  });

  it('shelves every entry under a category the library has', () => {
    // The category rides in the file's own frontmatter, so it survives an
    // export. One outside the list would land on the wrong shelf.
    for (const s of STARTER_SKILLS) {
      expect(SKILL_CATEGORIES, s.slug).toContain(parsed(s).category);
    }
  });

  it('seeds a handful, not the whole library', () => {
    /*
     * A new workspace gets the original four plus at most two more. The whole
     * library arriving unasked would make the Skills screen a catalogue to wade through
     * before it is a list of your own; the rest are one click away.
     */
    expect(SEED_SKILL_SLUGS.length).toBeLessThanOrEqual(6);
    expect(new Set(SEED_SKILL_SLUGS).size).toBe(SEED_SKILL_SLUGS.length);
    for (const slug of ['commit-message', 'failing-build', 'code-review', 'release-notes']) {
      expect(SEED_SKILL_SLUGS).toContain(slug);
    }
    expect(SEED_SKILL_SLUGS.length).toBeLessThan(STARTER_SKILLS.length);
  });
});

describe('the skill library', () => {
  it('lists every starter once, with the title and description installing would store', () => {
    const lib = skillLibrary([]);
    expect(lib.map((e) => e.slug).sort()).toEqual(STARTER_SKILLS.map((s) => s.slug).sort());
    for (const e of lib) {
      const p = parseSkillFile(starterSkill(e.slug)!.file, e.slug);
      expect(e.title, e.slug).toBe(p.title);
      expect(e.description, e.slug).toBe(p.description);
      expect(e.installed, e.slug).toBe(false);
    }
  });

  it('marks what the workspace already has, by slug', () => {
    const lib = skillLibrary(['code-review', 'something-pasted']);
    expect(lib.filter((e) => e.installed).map((e) => e.slug)).toEqual(['code-review']);
  });

  it('shows its shelves under a few plain groups', () => {
    const groups = new Set(CATALOG_GROUPS.map((g) => g.id));
    const used = new Set(SKILL_CATEGORIES.map((c) => SKILL_GROUP[c]));
    for (const g of used) expect(groups.has(g), g).toBe(true);
    expect(used.size).toBeLessThanOrEqual(10);
  });

  it('is ordered by shelf', () => {
    const ranks = skillLibrary([]).map((e) => SKILL_CATEGORIES.indexOf(e.category));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    // Every shelf has something on it; an empty heading is a promise with nothing behind it.
    for (const c of SKILL_CATEGORIES) {
      expect(skillLibrary([]).some((e) => e.category === c), c).toBe(true);
    }
  });
});
