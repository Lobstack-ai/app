/**
 * The router (E6 in docs/specs/agent-workspace.md): is a message a chat, a
 * task to hand off, or something to make?
 *
 *   chat      answered in the conversation, as every message was before.
 *   delegate  a job (jobs.ts): plan first, work in the background, review.
 *   create    a deliverable, made with the matching output tool, opening in
 *             the canvas when it is posted.
 *
 * RULES FIRST, AND MOSTLY RULES. A person who types "make a deck about Q3"
 * has said what they want, and a model guessing at it is slower, dearer and
 * no more right. The rules below catch the phrasings people actually use;
 * what they do not catch can go to the light model (optional, off unless the
 * workspace turns it on), and anything either is unsure of is chat. Chat is
 * the class that costs nothing to get wrong: the bot answers, and the person
 * can still click the chip to hand it off or make the thing.
 *
 * DELEGATE NEEDS THE STRONGEST SIGNAL. A wrong delegate puts a plan card in
 * front of somebody who asked a quick question; a wrong chat costs one click.
 * So delegate fires only on an explicit hand-off phrase ("in the background",
 * "report back", "take your time"), a slash command, or a brief that is
 * plainly several steps of real work.
 *
 * NEVER OVER THE PERSON. A mention picks the bot; the composer's Delegate
 * toggle and a slash command are choices, not hints. The router chooses only
 * between these three classes, for the bot that was going to answer anyway.
 */

export type Intent = 'chat' | 'delegate' | 'create';

/** What a "create" makes, by the output tool that makes it. */
export type CreateKind = 'document' | 'deck' | 'spreadsheet' | 'design' | 'diagram' | 'app';

export const CREATE_KINDS: readonly CreateKind[] = ['document', 'deck', 'spreadsheet', 'design', 'diagram', 'app'];

export const CREATE_TOOL: Record<CreateKind, string> = {
  document: 'post_document',
  deck: 'post_slides',
  spreadsheet: 'post_spreadsheet',
  design: 'post_design',
  diagram: 'post_diagram',
  app: 'post_app',
};

export const CREATE_NOUN: Record<CreateKind, string> = {
  document: 'a document',
  deck: 'a deck',
  spreadsheet: 'a spreadsheet',
  design: 'a design',
  diagram: 'a diagram',
  app: 'an app',
};

export interface RouteDecision {
  intent: Intent;
  kind?: CreateKind;
  /** 0..1. Rules say how sure they are; the model says its own. */
  confidence: number;
  /** Who decided: a rule, the light model, the person (slash command, composer or chip), or nobody (chat). */
  source: 'rule' | 'model' | 'person' | 'default';
  /** A few words on why, for the chip's tooltip and the eval's report. */
  reason: string;
  /** When the person changed it with the chip: what it was before. Feedback for E7. */
  previous?: { intent: Intent; kind?: CreateKind; source: RouteDecision['source'] };
  /** What it set going, so the chip can undo it: the bot, and its run or its job. */
  botId?: string;
  runId?: string;
  jobId?: string;
  /**
   * In a channel, when nobody was named: who was picked to answer and how
   * (channelPick.ts). Absent everywhere else, and when the person named
   * someone -- then nobody picked.
   */
  picked?: PickedAgent;
}

/** Who a channel picked to answer a message nobody was named in, and why. */
export interface PickedAgent {
  botId: string;
  /** sticky: answered last and this is a follow-up; rules; model; lead: nobody stood out; person: Switch. */
  source: 'sticky' | 'rules' | 'model' | 'lead' | 'person';
  /** A few words, for the line's tooltip. */
  why: string;
  /** The light model said this needs several members together (step 2 acts on it). */
  together?: boolean;
  agents?: string[];
}

/** Under this, the model's answer is not acted on: it is chat. */
export const ROUTE_THRESHOLD = 0.7;

export const CHAT: RouteDecision = { intent: 'chat', confidence: 1, source: 'default', reason: 'A conversation' };

/** The chip's words. Nothing for plain chat: a chip on every message is noise. */
export function routeLabel(d: Pick<RouteDecision, 'intent' | 'kind'>): string {
  if (d.intent === 'delegate') return 'Delegated';
  if (d.intent === 'create') return `Making ${CREATE_NOUN[d.kind ?? 'document']}`;
  return 'Answered here';
}

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

const SLASH: Record<string, { intent: Intent; kind?: CreateKind }> = {
  chat: { intent: 'chat' },
  ask: { intent: 'chat' },
  delegate: { intent: 'delegate' },
  task: { intent: 'delegate' },
  doc: { intent: 'create', kind: 'document' },
  document: { intent: 'create', kind: 'document' },
  deck: { intent: 'create', kind: 'deck' },
  slides: { intent: 'create', kind: 'deck' },
  sheet: { intent: 'create', kind: 'spreadsheet' },
  spreadsheet: { intent: 'create', kind: 'spreadsheet' },
  design: { intent: 'create', kind: 'design' },
  diagram: { intent: 'create', kind: 'diagram' },
  app: { intent: 'create', kind: 'app' },
};

/**
 * Artifact nouns, in the order they are tried: the more specific first, so
 * "a diagram for the report" is a diagram and "a report with a chart" is a
 * document.
 */
const KIND_NOUNS: Array<[CreateKind, RegExp]> = [
  ['deck', /\b(slide ?deck|deck|slides|presentation|pitch deck|keynote|powerpoint|pptx)\b/],
  ['spreadsheet', /\b(spreadsheet|excel( file| sheet)?|xlsx|workbook|google sheet|sheet (of|with|listing|for)|csv( file)?|budget (sheet|model)|financial model)\b/],
  ['diagram', /\b(diagram|flow ?chart|sequence chart|org chart|mind ?map|mermaid|architecture (sketch|drawing)|gantt( chart)?|state machine drawing)\b/],
  ['app', /\b(app|calculator|widget|quiz|mini[- ]game|game|interactive (tool|page|chart|checklist|table|dashboard)|dashboard i can (use|click|filter)|tool (i|we) can (use|play|click)|tip calculator|converter|timer|tracker (app|page))\b/],
  ['design', /\b(poster|flyer|banner|social (media )?(post|card|graphic)|instagram post|og image|landing page mockup|mockup|logo|business card|invitation|certificate|brand kit|one[- ]pager design|menu card|infographic|thumbnail)\b/],
  ['document', /\b(document|doc|report|memo|brief|one[- ]pager|write[- ]?up|proposal|whitepaper|white paper|policy|playbook|handbook|guide|sop|press release|blog post|article|newsletter|readme|spec|prd|agenda|minutes|meeting notes|cover letter|letter|essay|case study|faq|runbook|checklist|summary document|word (doc|file)|docx|pdf)\b/],
];

/** Verbs that ask for a thing to be made. */
const MAKE = /\b(make|create|build|draft|write|write up|put together|prepare|generate|design|produce|mock ?up|draw|sketch|turn (this|it|these|that) into|convert (this|it|these) (in)?to|export (this|it) (as|to)|give me|i need|we need|can you (do|make|write|build|draft|put together)|could you (make|write|build|draft|put together)|draft up|spin up|whip up|knock up)\b/;

/** Asking ABOUT a thing rather than for one. */
const QUESTION_START = /^(how|what|why|when|where|who|which|is|are|does|do|did|should|would|can i|could i|have you|has|any (tips|ideas)|tips|is there)\b/;

/** An explicit hand-off: the person has said "go away and do this". */
const HANDOFF = /\b(in the background|background (task|job)|take your time|no rush|report back|get back to me|ping me when|let me know when (it'?s|you'?re|you are|this is) (done|finished|ready)|when you'?re done|while i('?m| am)? (away|out|in|at|asleep|offline|gone)|overnight|go off and|hand (this|it) off|delegate (this|it)|take (this|it) on|own this|run with (this|it)|take care of (this|it|the whole)|handle (this|the whole|all of))\b/;

/** Verbs of real work: more than an answer. */
const WORK = /\b(research|investigate|audit|migrate|refactor|upgrade|go through|review (all|every|each|the whole)|analy[sz]e|benchmark|clean up|triage|reconcile|compile|collect|gather|scrape|crawl|monitor|set up|configure|implement|port|rewrite|consolidate|deduplicate|find (all|every)|fix (all|every|the failing|the broken)|update (all|every)|check (all|every|each)|compare (\d+|three|four|five|several|all|every|our))\b/;

/** Several steps: "then", "after that", a numbered or bulleted list. */
const STEPS = /\bthen\b|\bafter that\b|\bonce (that'?s|you'?ve|you have)\b|\bfinally\b/;
const LIST_LINE = /^[ \t]*(\d{1,3}[.)]|[-*•])[ \t]+\S/;
const severalSteps = (raw: string): boolean => STEPS.test(raw.toLowerCase()) || raw.split('\n').filter((l) => LIST_LINE.test(l)).length > 1;

/** The request ends on a deadline: "audit the invoices by Friday". Anywhere else it is somebody's date in the notes ("she wants a quote by Friday"). */
const DEADLINE = /\bby (tomorrow|monday|tuesday|wednesday|thursday|friday|(the )?end of (the )?(day|week))\s*[.!]*$/;

/** A short, specific instruction is a chat even with a work verb: "fix the typo in the README". */
const SMALL = /\b(typo|one line|quick(ly)?|just|real quick|small|tiny|this (line|sentence|word|paragraph)|the (first|last|second) (line|paragraph|sentence))\b/;

export interface RouteInput {
  text: string;
  /** The person attached files to this message. */
  attachments?: number;
}

/** The kind a message names, if it names one. */
export function kindIn(text: string): CreateKind | null {
  const t = text.toLowerCase();
  for (const [kind, re] of KIND_NOUNS) if (re.test(t)) return kind;
  return null;
}

/**
 * The rules. A decision, or null when they have nothing to say (then the
 * model may, or it is chat).
 */
export function routeByRules(input: RouteInput): RouteDecision | null {
  const raw = input.text.trim();
  if (!raw) return null;

  /* A slash command is the person choosing. */
  const slash = /^\/([a-z]+)\b/i.exec(raw);
  if (slash) {
    const hit = SLASH[slash[1]!.toLowerCase()];
    if (hit) return { ...hit, confidence: 1, source: 'person', reason: `You typed /${slash[1]!.toLowerCase()}` };
  }

  const t = raw.toLowerCase().replace(/[’']/g, "'");
  const words = t.split(/\s+/).length;
  const question = QUESTION_START.test(t) && /\?\s*$/.test(t) && !/^(can|could|would|will) you\b/.test(t);
  const kind = kindIn(t);
  const make = MAKE.test(t);

  /* "Go off and do this": the hand-off phrases. Strongest signal there is. */
  if (HANDOFF.test(t) && !question && words >= 5) {
    return { intent: 'delegate', confidence: 0.95, source: 'rule', reason: 'You asked for it to be done in the background' };
  }

  /* Several steps of real work, or one big one, is a job. */
  const work = WORK.test(t);
  const steps = severalSteps(raw) || DEADLINE.test(t);
  if (work && !question && !SMALL.test(t) && (steps || words >= 40)) {
    return { intent: 'delegate', confidence: 0.9, source: 'rule', reason: 'Several steps of work' };
  }

  /* An attachment and "turn this into…": make the thing from it. */
  if (input.attachments && kind && /\b(turn|convert|make|put|format|reformat|rework|redo)\b/.test(t)) {
    return { intent: 'create', kind, confidence: 0.95, source: 'rule', reason: `Make ${CREATE_NOUN[kind]} from what you attached` };
  }

  /* "Make a deck…", "write a report on…", "build me a calculator". */
  if (kind && make && !question) {
    /* "write an email/message/reply/tweet" is an answer, not a document. */
    if (kind === 'document' && /\b(email|e-mail|message|reply|response|slack|tweet|text|caption|headline|tagline|subject line|sentence|paragraph|bio)\b/.test(t) && !/\b(document|doc|docx|pdf|report|memo|brief|proposal|letter)\b/.test(t)) {
      return null;
    }
    return { intent: 'create', kind, confidence: 0.92, source: 'rule', reason: `You asked for ${CREATE_NOUN[kind]}` };
  }
  /* "…as a document", "…in a spreadsheet", "…as slides": the format named on its own. */
  if (kind && /\b(as|in|into) (a |an )?(document|doc|word doc|pdf|spreadsheet|excel|sheet|deck|slides|presentation|diagram|flowchart|app)\b/.test(t) && !question) {
    return { intent: 'create', kind, confidence: 0.9, source: 'rule', reason: `You asked for it as ${CREATE_NOUN[kind]}` };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* The light model, when the workspace lets it                         */
/* ------------------------------------------------------------------ */

/** The fixed prompt the light model gets. JSON out, one line. */
export function classifierPrompt(input: RouteInput & { recent?: string[]; tools?: string[] }): string {
  const recent = (input.recent ?? []).slice(-4).map((m) => `- ${m.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n');
  return [
    'Classify the LAST message a person sent to an AI assistant in a team chat app. Reply with one line of JSON and nothing else:',
    '{"intent":"chat"|"delegate"|"create","kind":"document"|"deck"|"spreadsheet"|"design"|"diagram"|"app"|null,"confidence":0.0-1.0}',
    '',
    'chat: a question, a quick task, an answer they want in the conversation (including short writing like an email or a reply).',
    'delegate: substantial multi-step work they want done in the background and brought back for review (research, audits, migrations, going through many items).',
    'create: they want a file made: a document or report, a slide deck, a spreadsheet, a visual design, a diagram, or a small interactive app. Set kind.',
    'When unsure, answer chat with a low confidence. Delegate only when it is clearly a job.',
    '',
    recent ? `Recent messages:\n${recent}\n` : '',
    input.attachments ? `They attached ${input.attachments} file(s).` : '',
    `Last message:\n${input.text.slice(0, 2000)}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** The model's line, read defensively. Anything unreadable is null (then: chat). */
export function parseClassifierAnswer(text: string): RouteDecision | null {
  const m = /\{[\s\S]*?\}/.exec(text);
  if (!m) return null;
  let v: { intent?: unknown; kind?: unknown; confidence?: unknown };
  try {
    v = JSON.parse(m[0]) as typeof v;
  } catch {
    return null;
  }
  const intent = v.intent === 'chat' || v.intent === 'delegate' || v.intent === 'create' ? v.intent : null;
  if (!intent) return null;
  const confidence = typeof v.confidence === 'number' && Number.isFinite(v.confidence) ? Math.max(0, Math.min(1, v.confidence)) : 0;
  const kind = CREATE_KINDS.includes(v.kind as CreateKind) ? (v.kind as CreateKind) : undefined;
  if (intent === 'create' && !kind) return null;
  return { intent, ...(intent === 'create' ? { kind } : {}), confidence, source: 'model', reason: 'The light model read it this way' };
}

/**
 * The decision: the rules if they spoke; else the model if it is sure enough;
 * else chat. `model` is whatever the light model answered, or null when it
 * was not asked (the default) or did not answer in time.
 */
export function decideRoute(rules: RouteDecision | null, model: RouteDecision | null): RouteDecision {
  if (rules) return rules;
  if (model && model.intent !== 'chat' && model.confidence >= ROUTE_THRESHOLD) return model;
  return CHAT;
}

/** The message without its slash command, for the bot and for a job's brief. */
export function withoutSlash(text: string): string {
  const m = /^\/([a-z]+)\b\s*/i.exec(text.trim());
  return m && SLASH[m[1]!.toLowerCase()] ? text.trim().slice(m[0].length) : text.trim();
}

/** What the bot is told on top of the message when the route is "create". */
export function createInstruction(kind: CreateKind): string {
  return (
    `\n\n(The person wants ${CREATE_NOUN[kind]} made from this. Make it with ${CREATE_TOOL[kind]} -- it opens beside the ` +
    'conversation when you post it -- then say in a sentence or two what you made. If something essential is missing, ' +
    'make a sensible first version and say what you assumed, rather than asking first.)'
  );
}
