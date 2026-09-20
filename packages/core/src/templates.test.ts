import { describe, expect, it } from 'vitest';
import {
  BOT_TEMPLATES,
  BOT_TEMPLATE_GROUPS,
  SEED_TEMPLATE_IDS,
  botTemplate,
  botTemplatesInGroup,
} from './templates.js';
import { composeSystemPrompt } from './prompt.js';

/**
 * The catalogue is data two packages read, so the tests here are about the
 * invariants a reader of either one is entitled to assume, rather than about
 * the wording of any particular entry.
 */
describe('the bot template catalogue', () => {
  it('has no two templates with the same id', () => {
    // seed.ts looks templates up by id; a duplicate makes that silently
    // ambiguous rather than an error.
    const ids = BOT_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts every template under a group that exists', () => {
    const groups = new Set(BOT_TEMPLATE_GROUPS.map((g) => g.id));
    for (const t of BOT_TEMPLATES) expect(groups.has(t.group)).toBe(true);
  });

  it('leaves no group empty, because an empty heading is a dead row', () => {
    for (const g of BOT_TEMPLATE_GROUPS) {
      expect(botTemplatesInGroup(g.id).length).toBeGreaterThan(0);
    }
  });

  it('offers more than one job per group heading', () => {
    // A heading over a single entry is a heading that earns nothing; grouping
    // exists to let a reader skip, and you cannot skip one line.
    for (const g of BOT_TEMPLATE_GROUPS) {
      expect(botTemplatesInGroup(g.id).length).toBeGreaterThan(1);
    }
  });

  /*
   * The thing that actually makes a template worth shipping. A one-line
   * "You are a helpful assistant" template is worse than a blank form,
   * because it looks like guidance and is not.
   */
  it('gives every template a real brief rather than a sentence', () => {
    for (const t of BOT_TEMPLATES) {
      expect(t.systemPrompt.length, t.id).toBeGreaterThan(300);
      // Two paragraphs: what it does, then how it should behave.
      expect(t.systemPrompt, t.id).toContain('\n\n');
      expect(t.name.trim(), t.id).not.toBe('');
      expect(t.role.trim(), t.id).not.toBe('');
      expect(t.blurb.trim(), t.id).not.toBe('');
    }
  });

  it('names the same name twice in no two templates', () => {
    // `bot.create` refuses a duplicate name, so two templates called the same
    // thing would be a conflict the user hits after filling the form in.
    const names = BOT_TEMPLATES.map((t) => t.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('resolves every id the first run seeds', () => {
    for (const id of SEED_TEMPLATE_IDS) expect(botTemplate(id), id).toBeDefined();
  });

  /*
   * The seed set is the product's first impression and the argument for it is
   * written down in templates.ts. This holds the two claims that argument
   * rests on, so that changing the seed means revisiting the reasoning.
   */
  it('seeds a small set, of more than one approval policy, and never on auto', () => {
    const seeded = SEED_TEMPLATE_IDS.map((id) => botTemplate(id)!);
    expect(seeded.length).toBeLessThanOrEqual(4);
    expect(new Set(seeded.map((t) => t.approvalPolicy)).size).toBeGreaterThan(1);
    // Nothing arrives able to act unreviewed. That is a decision about a bot
    // somebody already trusts, and a seeded bot has not earned it.
    expect(seeded.every((t) => t.approvalPolicy !== 'auto')).toBe(true);
  });

  it('answers with undefined for an id it does not have', () => {
    expect(botTemplate('not-a-template')).toBeUndefined();
  });

  it('survives being composed into a prompt', () => {
    const t = botTemplate('research')!;
    const prompt = composeSystemPrompt({
      bot: { name: t.name, role: t.role, systemPrompt: t.systemPrompt, profileMd: '' },
      workspace: { name: 'Test', knowledgeMd: '' },
      teammates: [],
    });
    expect(prompt).toContain('## Your instructions');
    expect(prompt).toContain(t.systemPrompt.trim());
  });
});
