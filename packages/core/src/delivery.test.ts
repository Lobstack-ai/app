import { describe, expect, it } from 'vitest';
import { deliveryKinds, deliverySection } from './delivery.js';
import { composeSystemPrompt } from './prompt.js';
import { BOT_TEMPLATES, botTemplate } from './templates.js';
import { STARTER_SKILLS } from './skill-templates.js';
import { parseSkillFile } from './skills.js';

/*
 * "Based on the bot's role and skills": a creative director is told to design,
 * a numbers bot to build spreadsheets, an engineer to draw diagrams and post
 * code -- and every bot keeps the document rules, and hears only about tools
 * it actually has.
 */

const bot = (name: string, role = '', systemPrompt = '') => ({ name, role, systemPrompt, profileMd: '' });
const prompt = (b: ReturnType<typeof bot>, extra: Partial<Parameters<typeof composeSystemPrompt>[0]> = {}) =>
  composeSystemPrompt({ bot: b, workspace: { name: 'W', knowledgeMd: '' }, teammates: [], ...extra });

describe('what a bot delivers', () => {
  it('reads a made-from-nothing bot by the words of its job', () => {
    expect(deliveryKinds({ bot: bot('Higgsfield Creative Director') })).toEqual(['document', 'design', 'slides']);
    expect(deliveryKinds({ bot: bot('Finance', 'tracks revenue and budgets') })).toEqual(['document', 'spreadsheet', 'chart']);
    expect(deliveryKinds({ bot: bot('Platform', 'backend engineer for the API') })).toEqual(['document', 'diagram', 'code']);
    expect(deliveryKinds({ bot: bot('Ada', 'answers questions') })).toEqual(['document']);
  });

  it('uses a template’s outputs while the role is still the template’s', () => {
    const numbers = botTemplate('analyst')!;
    expect(deliveryKinds({ bot: bot('Anything', numbers.role) })).toEqual(expect.arrayContaining(['spreadsheet', 'chart']));
    const creative = botTemplate('creative-director')!;
    expect(deliveryKinds({ bot: bot('Studio', creative.role) })).toEqual(expect.arrayContaining(['design', 'slides']));
  });

  it('reads a skill’s tools from its own text', () => {
    const deck = STARTER_SKILLS.find((s) => s.slug === 'pitch-deck')!;
    expect(deliveryKinds({ bot: bot('Ada'), skills: [{ body: parseSkillFile(deck.file, deck.slug).body }] })).toContain('slides');
  });

  it('gives every template a job that includes documents, and every new skill a tool', () => {
    for (const t of BOT_TEMPLATES) expect(t.outputs, t.id).toContain('document');
    const tools: Record<string, string> = {
      'brand-kit': 'post_design', 'one-pager': 'post_design', 'poster-flyer': 'post_design', 'social-card-set': 'post_design',
      'pitch-deck': 'post_slides', 'data-report': 'post_spreadsheet', 'architecture-diagram': 'post_diagram',
    };
    for (const [slug, tool] of Object.entries(tools)) {
      const s = STARTER_SKILLS.find((x) => x.slug === slug);
      expect(s, slug).toBeDefined();
      expect(s!.file, slug).toContain(tool);
      // Every step that sends or publishes still asks.
      expect(s!.file, slug).toMatch(/[Nn]ever (publish|post|send|print|commit)|asking|ask before/);
    }
    for (const id of ['creative-director', 'deck-builder', 'architect']) expect(botTemplate(id), id).toBeDefined();
  });
});

describe('the "How you deliver" section', () => {
  it('gives a creative director the design rules and keeps the document rules', () => {
    const p = prompt(bot('Higgsfield Creative Director'));
    expect(p).toContain('## How you deliver');
    expect(p).toMatch(/\*\*Designs\*\*[^\n]*post_design/);
    expect(p).toMatch(/\*\*Decks\*\*[^\n]*post_slides/);
    expect(p).toMatch(/conclusion first/);
    expect(p).not.toMatch(/\*\*Spreadsheets\*\*/);
    expect(p).toMatch(/post_spreadsheet for a table of numbers/);
  });

  it('gives a numbers bot spreadsheets and the full chart syntax, and not the design essay', () => {
    const p = prompt(bot('Numbers', botTemplate('analyst')!.role));
    expect(p).toMatch(/\*\*Spreadsheets\*\*/);
    expect(p).toContain('series: 2025 = 1.2, 0.4, 2.1');
    expect(p).not.toMatch(/\*\*Designs\*\*/);
  });

  it('names only the tools the session has', () => {
    const p = prompt(bot('Higgsfield Creative Director'), { tools: ['post_document', 'ask_human'] });
    expect(p).toContain('post_document');
    expect(p).not.toContain('post_design');
    expect(p).not.toContain('add_part');
    expect(deliverySection(['document'], [])).toBe('');
  });

  it('tells every bot to send long work in pieces', () => {
    expect(prompt(bot('Ada'))).toMatch(/add_part/);
  });
});
