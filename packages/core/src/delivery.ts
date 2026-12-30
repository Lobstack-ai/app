/**
 * What a bot delivers, and how it is told to.
 *
 * Every bot used to get one line: "when the answer is a deliverable, write it
 * as a document with post_document". Right for a researcher; wrong for a
 * creative director asked for a brand kit, who wrote a Markdown file about a
 * brand kit. The tools for a real one existed -- this is the half that tells a
 * bot, by its job, which of them is its everyday tool.
 *
 * WHERE A BOT'S JOB COMES FROM, SINCE NO TEMPLATE ID IS STORED
 *
 * `templates.ts` is explicit that a bot does not remember the template it came
 * from, and that is right: a bot someone has since rewritten must not keep
 * answering to its old job. So the job is read from what the bot IS now:
 *
 *  1. its role, when it is still exactly a template's role -- the template's
 *     declared `outputs` then apply, because nobody has changed the job;
 *  2. its skills: a skill that says "use post_slides" makes slides part of the
 *     job. The tool's name in the skill's own text is the declaration, so it
 *     survives export, editing and pasting from elsewhere with no new field;
 *  3. the words in its name, role and instructions -- "creative director",
 *     "financial analyst", "platform engineer" -- for the bots people make
 *     from nothing, which is most of them.
 *
 * Documents are always included: every bot writes one sometimes.
 *
 * The prompt section this builds names only the tools the bot actually has.
 */

import { BOT_TEMPLATES } from './templates.js';

export const DELIVERY_KINDS = ['document', 'design', 'slides', 'spreadsheet', 'chart', 'diagram', 'code'] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

/** The tool each kind is delivered with. A chart rides inside a document or a deck. */
export const DELIVERY_TOOL: Record<DeliveryKind, string> = {
  document: 'post_document',
  design: 'post_design',
  slides: 'post_slides',
  spreadsheet: 'post_spreadsheet',
  chart: 'post_document',
  diagram: 'post_diagram',
  code: 'post_file',
};

const TOOL_KIND: Array<[RegExp, DeliveryKind]> = [
  [/\bpost_design\b/, 'design'],
  [/\bpost_slides\b/, 'slides'],
  [/\bpost_spreadsheet\b/, 'spreadsheet'],
  [/\bpost_diagram\b/, 'diagram'],
  [/```chart/, 'chart'],
];

/** Words in a bot's own description of its job, and what they imply it delivers. */
const WORDS: Array<[RegExp, DeliveryKind[]]> = [
  [/\b(creative|design(er|s)?|brand(ing)?|art direct\w*|visual|graphic|illustrat\w*|poster|social media|campaign)\b/i, ['design', 'slides']],
  [/\b(decks?|slides?|presentations?|pitch(es|ing)?|keynote|investor)\b/i, ['slides']],
  [/\b(spreadsheets?|excel|finance|financial|revenue|budget\w*|forecast\w*|accounting|bookkeep\w*|analyst|analytics|metrics|kpis?|numbers|spend|invoices?|pricing|sales ops)\b/i, ['spreadsheet', 'chart']],
  [/\b(architect\w*|engineer\w*|developer|devops|infrastructure|infra|platform|backend|frontend|systems?|technical|sre|data model\w*)\b/i, ['diagram', 'code']],
  [/\b(code|coding|programm\w*|scripts?|sql|automation)\b/i, ['code']],
  [/\b(report\w*|weekly|status|dashboard)\b/i, ['chart']],
];

export interface DeliveryInput {
  bot: { name: string; role: string; systemPrompt: string };
  skills?: Array<{ body: string }>;
}

export function deliveryKinds(input: DeliveryInput): DeliveryKind[] {
  const found = new Set<DeliveryKind>(['document']);
  const role = input.bot.role.trim();
  const template = role ? BOT_TEMPLATES.find((t) => t.role === role) : undefined;
  for (const k of template?.outputs ?? []) found.add(k);
  for (const s of input.skills ?? []) {
    for (const [re, kind] of TOOL_KIND) if (re.test(s.body)) found.add(kind);
  }
  const words = `${input.bot.name}\n${role}\n${input.bot.systemPrompt}`;
  for (const [re, kinds] of WORDS) if (re.test(words)) for (const k of kinds) found.add(k);
  return DELIVERY_KINDS.filter((k) => found.has(k));
}

/* ------------------------------------------------------------------ */
/* The prompt section                                                    */
/* ------------------------------------------------------------------ */

const DOCUMENT_RULES = `**Documents** -- reports, briefs, plans, comparisons, summaries, write-ups: post_document, not a long chat reply. Write it the way a careful professional would: a # title; an opening paragraph that gives the conclusion first; ## sections (### at most below them); tables for anything compared across more than two things; numbered lists for steps and bullets for sets; short paragraphs; bold for the few phrases a skimmer must not miss; no filler, no "In conclusion". Every claim you looked up gets its source as a link. Ask for "pdf" in formats when it will be printed or sent as a PDF.`;

const CHART_RULES = `**Charts** -- when numbers compare across categories or change over time, add a chart block to the document (or a chart slide to a deck); it becomes a real chart on screen, in Word and in PowerPoint:
    \`\`\`chart
    type: bar            (or line, or pie for parts of a whole)
    title: Revenue by region
    labels: EMEA, APAC, AMER
    series: 2025 = 1.2, 0.4, 2.1
    series: 2026 = 1.5, 0.6, 2.4
    unit: $m
    \`\`\`
  One value per label in every series; plain numbers, no thousands commas.`;

const CHART_SHORT = `Numbers that compare or change over time get a \`\`\`chart block (type, title, labels, series, unit) -- it becomes a real chart.`;

const DETAIL: Record<Exclude<DeliveryKind, 'document' | 'chart'>, string> = {
  design:
    `**Designs** -- posters, one-pagers, brand kits, social posts, landing-page mockups, certificates, invitations, menus: post_design. Write HTML with the toolkit classes the tool describes and pick a size and palette (or set your own colours in CSS). Design like a senior designer: a clear grid, one dominant element per page, strong contrast in type size (a huge display line against a small mono eyebrow), generous empty space, left-aligned text, colour on one thing at a time, real copy instead of placeholder text. Draw logos, icons and marks as inline SVG. A brand kit is several pages: cover, logo and wordmark, colour palette with hex values, type, voice with examples, and the brand in use.`,
  slides:
    `**Decks** -- pitches, reviews, plans, talks: post_slides. Tell the story in the titles: every title states its point ("Churn halved in Q3", not "Churn"). One idea per slide, at most five short bullets, numbers as big-number or stats slides, evidence as chart slides, a section slide between acts. Eight to fourteen slides suits most decks; put the detail in speaker notes.`,
  spreadsheet:
    `**Spreadsheets** -- anything someone will sort, filter or keep working in: post_spreadsheet. Use real formulas for totals, differences and rates (=SUM(B2:B13), =C2/B2-1), not typed-in results; give every number column a format (currency, percent, integer); end with a totals row. Put the story and the chart in a post_document beside it.`,
  diagram:
    `**Diagrams** -- how a system fits together, a flow, a sequence, a data model, a plan over time: post_diagram with Mermaid. One question per diagram, five to fifteen nodes, labels of two or three words, subgraphs for groups.`,
  code:
    `**Code and data files** -- scripts, queries, configs, notebooks, calendar invites, contact cards: post_file with content and the right extension (.py, .ts, .sql, .yaml, .json, .ipynb, .ics, .vcf …). Post complete files that run, not fragments.`,
};

const SHORT: Record<Exclude<DeliveryKind, 'document' | 'chart'>, string> = {
  design: 'post_design for a visual (poster, one-pager, brand kit, social post)',
  slides: 'post_slides for a deck',
  spreadsheet: 'post_spreadsheet for a table of numbers to work in',
  diagram: 'post_diagram for a Mermaid diagram',
  code: 'post_file for code, data, .ics or .vcf files',
};

/**
 * "## How you deliver": the everyday tools of this bot's job in full, every
 * other delivery tool it has in one line, and the rule for long content.
 *
 * `tools` is the names of the tools the bot has this session; undefined means
 * every delivery tool (a prompt composed with no session, as tests do).
 */
export function deliverySection(kinds: readonly DeliveryKind[], tools?: readonly string[]): string {
  const has = (name: string): boolean => (tools ? tools.includes(name) : true);
  const primary = kinds.filter((k) => has(DELIVERY_TOOL[k]));
  const parts: string[] = [];

  if (has('post_document')) parts.push(DOCUMENT_RULES);
  if (has('post_document') || has('post_slides')) parts.push(primary.includes('chart') ? CHART_RULES : CHART_SHORT);
  for (const k of primary) if (k !== 'document' && k !== 'chart') parts.push(DETAIL[k]);

  const others = (Object.keys(SHORT) as Array<keyof typeof SHORT>).filter((k) => !primary.includes(k) && has(DELIVERY_TOOL[k]));
  if (others.length) parts.push(`When asked, or when it is clearly the better form: ${others.map((k) => SHORT[k]).join('; ')}.`);
  if (parts.length === 0) return '';

  if (has('add_part')) {
    parts.push(
      'Anything long -- a document over about 2,000 words, a big design, a deck over about ten slides, hundreds of rows -- goes in pieces: add_part for each piece, then the tool itself with the last one. Never squeeze it into one call.',
    );
  }
  return (
    `## How you deliver\n\n` +
    `When the answer IS a deliverable, deliver it as a file with the right tool, then say in a sentence or two what it is. Pick the tool by the shape of the work, not by habit.\n\n` +
    parts.map((p) => `- ${p}`).join('\n')
  );
}
