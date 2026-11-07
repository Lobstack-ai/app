/**
 * Taste (E7 in docs/specs/agent-workspace.md): what a person keeps changing,
 * turned into a few plain sentences a bot reads before it makes anything.
 *
 *   collect   feedback events: an edit in the canvas (before and after), a
 *             thumb, a reason given on a deny, a correction in a reply, a job
 *             accepted or sent back, a route changed with the chip.
 *   learn     every ten new events for a bot, and after each job review:
 *             detectors read the events and PROPOSE taste ("Prefers no
 *             exclamation marks"), each citing the events behind it.
 *   keep      nothing is kept until the person says so. A kept proposal is a
 *             memory item of kind `taste`, pinned, so it is in the prompt
 *             ahead of other notes; it can be edited and forgotten like any.
 *
 * WHY DETECTORS, NOT ONLY A MODEL. The signals that matter most are
 * mechanical and checkable -- exclamation marks taken out, sentences cut,
 * headings put in sentence case -- and a detector that counts them can cite
 * exactly which edits it saw, which a model summarising forty diffs cannot do
 * reliably. The light model can add freer proposals when the workspace allows
 * it (the same switch as routing); it cites events by id too, and anything it
 * cites that does not exist is dropped.
 */

import { parseJsonLoose } from './jsonRepair.js';
import type { Id, IsoDate } from './domain.js';

export type FeedbackKind =
  | 'accept'
  | 'reject'
  | 'edit'
  | 'thumb_up'
  | 'thumb_down'
  | 'deny_reason'
  | 'correction'
  | 'reroute'
  /** A denial with no reason given (bots that learn, phase 1). With a reason it is `deny_reason`. */
  | 'deny'
  /** A person approved what the bot drafted, and it went out exactly as drafted. */
  | 'sent_unedited';

export const FEEDBACK_KINDS: readonly FeedbackKind[] = ['accept', 'reject', 'edit', 'thumb_up', 'thumb_down', 'deny_reason', 'correction', 'reroute', 'deny', 'sent_unedited'];

/**
 * The kinds taste reads. `deny` and `sent_unedited` carry no words and no
 * edit, so they say nothing about style: they are counted on the scorecard,
 * and they neither start a taste pass nor reach the light model.
 */
export const TASTE_SIGNALS: ReadonlySet<FeedbackKind> = new Set<FeedbackKind>(['accept', 'reject', 'edit', 'thumb_up', 'thumb_down', 'deny_reason', 'correction', 'reroute']);

export interface FeedbackEvent {
  id: Id;
  kind: FeedbackKind;
  botId: Id | null;
  messageId: Id | null;
  artifactId: Id | null;
  jobId: Id | null;
  /**
   * The run this is about, worked out when it was recorded: the run that wrote
   * the reply or the file, the run a correction answers, the run an approval
   * belonged to. Null when there is none. Migration 42; absent from older daemons.
   */
  runId?: Id | null;
  /** The words: a reason, a note, a correction, a review note. */
  text: string;
  /** For an edit: the text before and after (capped). For a reroute: from and to. */
  before?: string;
  after?: string;
  createdAt: IsoDate;
  /** When a learning pass read it. */
  readAt: IsoDate | null;
}

export type TasteStatus = 'proposed' | 'kept' | 'dismissed';

export interface TasteProposal {
  id: Id;
  /** Whose taste: one bot's work, or the person's across bots. */
  scope: 'bot' | 'user';
  botId: Id | null;
  text: string;
  /** The events that suggested it. */
  evidence: Id[];
  /** Which detector, or `model`. Shown as "noticed from 4 edits". */
  source: string;
  status: TasteStatus;
  /** The memory item it became, once kept. */
  memoryId: Id | null;
  createdAt: IsoDate;
  decidedAt: IsoDate | null;
}

/** What a pass proposes before it is stored. */
export interface ProposedTaste {
  scope: 'bot' | 'user';
  botId: Id | null;
  text: string;
  evidence: Id[];
  source: string;
}

/** Every this-many unread events for a bot, a pass runs. */
export const TASTE_EVERY = 10;

/** The most of an edit's before and after kept on the event. */
export const EDIT_TEXT_CAP = 20_000;

/* ------------------------------------------------------------------ */
/* Detectors                                                           */
/* ------------------------------------------------------------------ */

const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;
const EMOJI = /\p{Extended_Pictographic}/gu;
const sentences = (s: string): string[] =>
  s
    .replace(/^#+\s.*$/gm, '')
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter((x) => x.split(/\s+/).length >= 3);
const avgWords = (s: string): number => {
  const xs = sentences(s);
  return xs.length ? xs.reduce((a, x) => a + x.split(/\s+/).length, 0) / xs.length : 0;
};
const headings = (s: string): string[] => [...s.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => m[1]!.trim());
const titleCase = (h: string): boolean => {
  const w = h.split(/\s+/).filter((x) => /^[A-Za-z]/.test(x));
  return w.length >= 3 && w.slice(1).filter((x) => x.length > 3).every((x) => /^[A-Z]/.test(x));
};
const bullets = (s: string): number => count(s, /^\s*[-*•]\s+/gm);
const FORMAL: Array<[RegExp, RegExp]> = [
  [/\butili[sz]e/i, /\buse\b/i],
  [/\bpurchase/i, /\bbuy/i],
  [/\bcommence/i, /\bstart/i],
  [/\bendeavou?r/i, /\btry\b/i],
  [/\bassist(ance)?\b/i, /\bhelp\b/i],
  [/\bin order to\b/i, /\bto\b/i],
  [/\bprior to\b/i, /\bbefore\b/i],
  [/\bfurthermore\b/i, /\balso\b/i],
];
const BRITISH = /\b\w+(ise|ised|ising|isation|our)\b/gi;
const AMERICAN = /\b\w+(ize|ized|izing|ization|or)\b/gi;

interface Detector {
  id: string;
  /** For the person's own words (a correction, a reason, a review note, a thumb's note). */
  said?: RegExp;
  /** For an edit: did this one do it? */
  edit?: (before: string, after: string) => boolean;
  /** How many matching events it takes. */
  needs: number;
  text: string;
}

const DETECTORS: Detector[] = [
  {
    id: 'no-exclamations',
    said: /\b(no|fewer|without|drop the|lose the|too many) exclamation/i,
    edit: (b, a) => count(b, /!/g) > 0 && count(a, /!/g) < count(b, /!/g),
    needs: 3,
    text: 'No exclamation marks.',
  },
  {
    id: 'shorter',
    said: /\b(shorter|too long|more concise|be concise|tighten|cut it down|trim it|fewer words|briefer)\b/i,
    edit: (b, a) => a.length < b.length * 0.85 && b.length > 120,
    needs: 3,
    text: 'Keep it short: cut what is not needed.',
  },
  {
    id: 'short-sentences',
    edit: (b, a) => avgWords(b) >= 14 && avgWords(a) <= avgWords(b) * 0.8,
    needs: 3,
    text: 'Short sentences.',
  },
  {
    id: 'sentence-case-headings',
    said: /\bsentence case\b/i,
    edit: (b, a) => headings(b).some(titleCase) && headings(a).length > 0 && !headings(a).some(titleCase),
    needs: 2,
    text: 'Headings in sentence case, not Title Case.',
  },
  {
    id: 'no-emoji',
    said: /\b(no|without|drop the|lose the) emoji/i,
    edit: (b, a) => count(b, EMOJI) > 0 && count(a, EMOJI) < count(b, EMOJI),
    needs: 2,
    text: 'No emoji.',
  },
  {
    id: 'plain-words',
    said: /\b(less formal|more casual|plainer|plain english|friendlier|less stiff|less corporate|less jargon)\b/i,
    edit: (b, a) => FORMAL.some(([formal, plain]) => formal.test(b) && !formal.test(a) && plain.test(a)),
    needs: 2,
    text: 'Plain words over formal ones ("use", not "utilise"; "start", not "commence").',
  },
  {
    id: 'bullets',
    said: /\b(bullet points?|as bullets|in bullets|a list)\b/i,
    edit: (b, a) => bullets(a) >= bullets(b) + 2,
    needs: 2,
    text: 'Lists as bullet points rather than long paragraphs.',
  },
  {
    id: 'british-spelling',
    edit: (b, a) => count(a, BRITISH) > count(b, BRITISH) && count(a, AMERICAN) < count(b, AMERICAN),
    needs: 2,
    text: 'British spelling (organise, colour).',
  },
];

/**
 * Proposals from a set of events. A preference is proposed for a bot when
 * that bot's events show it; for the person when it shows across two or more
 * bots. Things already proposed (any status) are not proposed again.
 */
export function detectTaste(events: readonly FeedbackEvent[], already: ReadonlySet<string> = new Set()): ProposedTaste[] {
  const out: ProposedTaste[] = [];
  for (const d of DETECTORS) {
    const hits = events.filter((e) => {
      if (e.kind === 'edit' && d.edit && e.before !== undefined && e.after !== undefined) return d.edit(e.before, e.after);
      if (d.said && (e.kind === 'correction' || e.kind === 'deny_reason' || e.kind === 'reject' || e.kind === 'thumb_down') && e.text) return d.said.test(e.text);
      return false;
    });
    if (hits.length < d.needs) continue;
    const bots = new Set(hits.map((e) => e.botId).filter(Boolean));
    const scope: 'bot' | 'user' = bots.size >= 2 ? 'user' : 'bot';
    const botId = scope === 'bot' ? ([...bots][0] ?? null) : null;
    const key = tasteKey(scope, botId, d.text);
    if (already.has(key)) continue;
    out.push({ scope, botId, text: d.text, evidence: hits.map((e) => e.id), source: d.id });
  }
  return out;
}

/** The identity of a preference for "already proposed": who it is for and its words. */
export function tasteKey(scope: 'bot' | 'user', botId: Id | null, text: string): string {
  return `${scope}\u0000${botId ?? ''}\u0000${text.trim().toLowerCase().replace(/[^a-z0-9 ]/g, '')}`;
}

/* ------------------------------------------------------------------ */
/* The light model, when allowed                                       */
/* ------------------------------------------------------------------ */

export function tastePrompt(events: readonly FeedbackEvent[]): string {
  const lines = events.slice(-30).map((e) => {
    const body =
      e.kind === 'edit'
        ? `before: ${JSON.stringify((e.before ?? '').slice(0, 600))} after: ${JSON.stringify((e.after ?? '').slice(0, 600))}`
        : JSON.stringify(e.text.slice(0, 400));
    return `${e.id} ${e.kind}: ${body}`;
  });
  return [
    'Below is feedback a person gave on an AI assistant\'s work: their edits, thumbs, corrections and reasons.',
    'Propose up to three style preferences they clearly hold, each one short imperative sentence a writer could follow',
    '(for example "No exclamation marks." or "Lead with the number, then the reason."). Only propose what at least two',
    'events show. Reply with JSON only: [{"text": "...", "evidence": ["<event id>", ...]}]. Reply [] if nothing is clear.',
    '',
    ...lines,
  ].join('\n');
}

/** The model's answer, with evidence checked against the events it was shown. */
export function parseTasteAnswer(text: string, events: readonly FeedbackEvent[]): Array<{ text: string; evidence: Id[] }> {
  const m = /\[[\s\S]*\]/.exec(text);
  if (!m) return [];
  const read = parseJsonLoose(m[0]);
  if (!read.ok) return [];
  const v = read.value;
  if (!Array.isArray(v)) return [];
  const known = new Set(events.map((e) => e.id));
  return v
    .map((x) => {
      const o = (x ?? {}) as { text?: unknown; evidence?: unknown };
      const t = String(o.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const ev = (Array.isArray(o.evidence) ? o.evidence : []).map(String).filter((id) => known.has(id));
      return { text: t, evidence: [...new Set(ev)] };
    })
    .filter((x) => x.text && x.evidence.length >= 2)
    .slice(0, 3);
}

/** A correction, in the person's reply to a bot: "no, …", "actually …", "I said …". */
export function looksLikeCorrection(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.length > 600) return false;
  return /^(no[,.!\s]|nope|not quite|not what i|that'?s (not|wrong)|wrong|actually[,\s]|i said|i meant|don'?t |do not |stop |please don'?t|instead[,\s]|too (long|short|formal|casual|wordy))/.test(t) ||
    /\b(make it (shorter|longer|less formal|more formal|plainer)|less formal|no exclamation|no emoji|sentence case)\b/.test(t);
}
