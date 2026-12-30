import { describe, expect, it } from 'vitest';
import {
  BOT_TEMPLATES,
  BOT_TEMPLATE_GROUPS,
  SEED_TEMPLATE_IDS,
  botTemplate,
  botTemplatesInGroup,
} from './templates.js';
import { STARTER_SKILLS } from './skill-templates.js';
import { composeSystemPrompt } from './prompt.js';
import { CONNECTOR_USE_CASES } from './protocol.js';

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

  it('keeps the headings few and plain (Brandon, 2026-10-29: simplify like Grok Bot)', () => {
    expect(BOT_TEMPLATE_GROUPS.length).toBeLessThanOrEqual(8);
    for (const g of BOT_TEMPLATE_GROUPS) {
      expect(g.title, g.id).not.toMatch(/engineering|operations|inbound|follow-?through|bot/i);
      expect(g.title.split(/\s+/).length, g.id).toBeLessThanOrEqual(3);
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

/**
 * A template can start a bot with the skills its job needs.
 *
 * Four starter skills ship in every workspace, seeded bound to nothing.
 * `skill-templates.ts` argues for that and is right about the general case:
 * binding four skills to three bots is twelve prompt insertions a turn nobody
 * asked for. But the argument is about DEFAULTS, and a template is the case it
 * does not cover -- a bot whose stated job is reviewing pull requests should not
 * have to be told separately that the code-review skill in the workspace is
 * relevant to it.
 */
describe('a template’s starter skills', () => {
  it('names skills by slug, never by id', () => {
    /*
     * The same rule `connectorKinds` follows. A template is static data in this
     * package and a skill id only exists once a particular workspace has one, so
     * an id here could only ever be a fabrication.
     */
    for (const t of BOT_TEMPLATES) {
      for (const slug of t.skillSlugs) {
        expect(slug, `${t.id}`).not.toMatch(/^skl_/);
      }
    }
  });

  it('only names starter skills that actually ship', () => {
    /*
     * The one that would rot. A slug is resolved against the workspace's own
     * skills and a miss is skipped silently -- which is right for a workspace
     * that removed one, and would also silently swallow a typo here forever.
     */
    // Every starter, not only the seeded few: the library ships the rest.
    const shipped = new Set(STARTER_SKILLS.map((s) => s.slug));
    for (const t of BOT_TEMPLATES) {
      for (const slug of t.skillSlugs) {
        expect(shipped.has(slug), `${t.id} wants "${slug}", which no starter skill provides`).toBe(
          true,
        );
      }
    }
  });

  it('gives the code templates the code skills, and leaves the rest alone', () => {
    expect(botTemplate('pr-review')?.skillSlugs).toContain('code-review');
    expect(botTemplate('changelog')?.skillSlugs).toContain('release-notes');
    /* Since the library, the non-code jobs have skills of their own -- and a
       job with no matching skill still gets none, because a skill bound to a
       bot that has no use for it is billed on every turn of every run. */
    expect(botTemplate('research')?.skillSlugs).toEqual(['research-brief']);
    expect(botTemplate('meeting-notes')?.skillSlugs).toEqual(['meeting-notes-to-actions']);
    expect(botTemplate('chaser')?.skillSlugs).toEqual([]);
  });

  it('gives the templates that used to start empty the skill written for them', () => {
    /* Numbers, Librarian, Ops, Watchdog and Docs check shipped with no skill
       because none fitted. The second library set was written to fill them, so
       each now starts with its own method. */
    expect(botTemplate('analyst')?.skillSlugs).toEqual(['data-question']);
    expect(botTemplate('librarian')?.skillSlugs).toEqual(['document-digest']);
    expect(botTemplate('ops')?.skillSlugs).toEqual(['scheduled-check', 'runbook']);
    expect(botTemplate('watchdog')?.skillSlugs).toEqual(['page-change-report']);
    expect(botTemplate('docs-drift')?.skillSlugs).toEqual(['docs-drift-report']);
  });

  it('gives the customer and money jobs the skills for those shelves', () => {
    expect(botTemplate('prospecting')?.skillSlugs).toContain('cold-outreach-draft');
    expect(botTemplate('seo')?.skillSlugs).toContain('seo-page-audit');
    expect(botTemplate('revenue')?.skillSlugs).toContain('revenue-snapshot');
    expect(botTemplate('collections')?.skillSlugs).toContain('invoice-follow-up');
  });

  it('does not bind so many that a bot starts out expensive', () => {
    /* Each starter skill is roughly a kilobyte and goes into the prompt on every
       turn forever. Two is a default; five would be a decision nobody made.
       Three is one decision, made once and named here: Launch Distributor's
       posts, links and receipt do not fold into each other (templates.ts). */
    for (const t of BOT_TEMPLATES) {
      expect(t.skillSlugs.length, `${t.id}`).toBeLessThanOrEqual(t.id === 'launch-distributor' ? 3 : 2);
    }
  });
});

describe('every template, including the ones added later', () => {
  it('has a distinct id and a distinct name', () => {
    /* The id keys the picker's mark, so a duplicate would give two templates the
       same figure and hue; the name is what a person types to tell them apart. */
    expect(new Set(BOT_TEMPLATES.map((t) => t.id)).size).toBe(BOT_TEMPLATES.length);
    expect(new Set(BOT_TEMPLATES.map((t) => t.name)).size).toBe(BOT_TEMPLATES.length);
  });

  it('sits in a group that exists', () => {
    const groups = new Set(BOT_TEMPLATE_GROUPS.map((g) => g.id));
    for (const t of BOT_TEMPLATES) expect(groups.has(t.group), t.id).toBe(true);
  });

  it('never ships on auto', () => {
    /* A bot that never asks is a decision a person makes about a bot they
       already trust. A template has not earned it on anybody's behalf. */
    for (const t of BOT_TEMPLATES) expect(t.approvalPolicy, t.id).not.toBe('auto');
  });

  it('asks about everything on the job that touches money and customers', () => {
    /* Collections reads what customers owe and drafts what they are sent. A
       reminder for an invoice that was already paid costs more than the invoice,
       so nothing it does -- reads included -- goes ahead without a person. */
    expect(botTemplate('collections')?.approvalPolicy).toBe('ask_always');
  });
});

describe('the x402 Payments Agent', () => {
  it('sits with the money jobs, starts with the payments skills, and says it needs Agent Payments', () => {
    const t = botTemplate('x402-payments');
    expect(t?.group).toBe('finance');
    expect(t?.labs).toBe('payments');
    expect(t?.connectorKinds).toEqual(['x402-bazaar']);
    expect(t?.skillSlugs).toEqual(['x402-paid-call', 'find-paid-api']);
    expect(t?.approvalPolicy).not.toBe('auto');
  });

  it('is the only template that needs a Labs feature', () => {
    expect(BOT_TEMPLATES.filter((t) => t.labs).map((t) => t.id)).toEqual(['x402-payments']);
  });
});

describe('every template is a whole agent', () => {
  const DEPARTMENTS = CONNECTOR_USE_CASES.map((u) => u.id);

  it('belongs to a department on the site, and every department has one', () => {
    for (const t of BOT_TEMPLATES) expect(DEPARTMENTS, t.id).toContain(t.department);
    for (const d of DEPARTMENTS) expect(BOT_TEMPLATES.some((t) => t.department === d), d).toBe(true);
  });

  it('says what it always asks about, in one to three lines', () => {
    for (const t of BOT_TEMPLATES) {
      expect(t.alwaysAsks.length, t.id).toBeGreaterThan(0);
      expect(t.alwaysAsks.length, t.id).toBeLessThanOrEqual(3);
      for (const line of t.alwaysAsks) expect(line.length, `${t.id}: ${line}`).toBeLessThanOrEqual(80);
    }
  });

  it('never names a connector as both needed and nice to have', () => {
    for (const t of BOT_TEMPLATES) {
      for (const k of t.moreConnectorKinds) expect(t.connectorKinds, `${t.id}: ${k}`).not.toContain(k);
      expect(new Set(t.moreConnectorKinds).size, t.id).toBe(t.moreConnectorKinds.length);
    }
  });

  it('gives every schedule a real cron, a label and a report-only instruction', () => {
    for (const t of BOT_TEMPLATES) {
      if (!t.schedule) continue;
      expect(t.schedule.cron.split(' '), t.id).toHaveLength(5);
      expect(t.schedule.label, t.id).toMatch(/^(Every|On the)/);
      expect(t.schedule.instruction.length, t.id).toBeGreaterThan(80);
      // A scheduled run cannot send or change anything, and the instruction must not ask it to.
      expect(t.schedule.instruction, t.id).toMatch(/document/);
    }
  });

  it('gives the ask-about-everything jobs a schedule that can still read', () => {
    /* The create screen runs every template schedule on ask-on-write; these three
       ship on ask-always and are the reason that had to be decided once. */
    for (const id of ['ops', 'oncall', 'collections']) {
      expect(botTemplate(id)?.approvalPolicy, id).toBe('ask_always');
      expect(botTemplate(id)?.schedule, id).toBeDefined();
    }
  });

  it('runs the jobs the site promises, as agents', () => {
    for (const id of ['pipeline', 'help-desk', 'ledger', 'people-ops', 'counsel', 'repo-watcher', 'launch-distributor']) {
      expect(botTemplate(id), id).toBeDefined();
    }
    expect(botTemplate('ledger')?.skillSlugs).toContain('payout-reconciliation');
    expect(botTemplate('counsel')?.skillSlugs).toContain('playbook-redline-check');
    expect(botTemplate('launch-distributor')?.skillSlugs).toEqual([
      'channel-adapt-post',
      'utm-link-set',
      'distribution-receipt',
    ]);
  });
});
