/**
 * Keeping a conversation inside the model's window.
 *
 * WHAT THIS PREVENTS
 *
 * A model reads the whole transcript on every call, and the transcript only
 * grows. Before this, two things ended a conversation for good:
 *
 *  - one tool result bigger than the window (an export, a log, a page): the
 *    next call was refused, and since the result was saved, so was every call
 *    after it;
 *  - a conversation that simply got long: the same, one turn later.
 *
 * In both cases the person saw "maximum context length" on every message
 * until they started a new conversation, and lost the thread to do it.
 *
 * WHAT IT DOES, IN THE ORDER THAT LOSES LEAST
 *
 * 1. A single tool result is capped when it arrives: its start and its end are
 *    kept and the cut is said in words, so the model knows to ask for less.
 * 2. Before every model call the transcript is fitted to a budget:
 *    a. results of earlier turns are replaced by a sentence (the tool can be
 *       run again; the model is told so);
 *    b. long texts of earlier turns are shortened;
 *    c. whole earliest turns are removed, with a notice at the start.
 *    The system prompt and the turn in progress are never touched by (a)-(c),
 *    and a tool call is never separated from its result: turns are removed
 *    whole, from a person's message to the next.
 *    d. Only if the turn in progress alone is still too big are its own
 *       results cut, largest first.
 *
 * The fitted transcript is what is saved, so a conversation that got stuck
 * before this existed heals on its next turn.
 *
 * Engine-neutral: each engine passes a `TranscriptView` for its own message
 * shape (Chat Completions on the Gateway, the neutral BYOK shape).
 */

import { estimateTokens } from '@harness/core';

export type TranscriptRole = 'system' | 'user' | 'assistant' | 'tool';

export interface TranscriptView<M> {
  role(m: M): TranscriptRole;
  /** The message's text, or null when it carries something other than one string (images, parts). */
  text(m: M): string | null;
  withText(m: M, text: string): M;
  /** The same message with what its tool calls carry cut down (`shortArguments`), or null when there is nothing to cut. */
  shortCalls?(m: M): M | null;
}

/**
 * A call's arguments with each long text in them cut short: a file it wrote is
 * on the disk by now. Still JSON, and still says what was called with what.
 * Null when nothing in them is long, or they can't be read.
 */
export function shortArguments(args: string): string | null {
  if (args.length <= LONG_ARGUMENT * 2) return null;
  let cut = false;
  const short = (v: unknown): unknown => {
    if (typeof v === 'string' && v.length > LONG_ARGUMENT) return ((cut = true), v.slice(0, LONG_ARGUMENT / 2) + SHORTENED);
    if (Array.isArray(v)) return v.map(short);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x)])) : v;
  };
  try {
    const out = JSON.stringify(short(JSON.parse(args)));
    return cut ? out : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* One result                                                          */
/* ------------------------------------------------------------------ */

/** About 12k tokens. Big enough for a real page or file; small enough that a few fit at once. */
export const MAX_RESULT_CHARS = 48_000;
const RESULT_TAIL_CHARS = 6_000;

/**
 * A tool result no bigger than `max` characters.
 *
 * The start and the end are kept -- a log's last lines and an export's header
 * are where the answer usually is -- and the cut is said where it happened.
 */
export function capToolResult(text: string, max = MAX_RESULT_CHARS): string {
  if (text.length <= max) return text;
  const tail = Math.min(RESULT_TAIL_CHARS, Math.floor(max / 8));
  const note = (n: number): string =>
    `\n\n[… ${n.toLocaleString('en-US')} characters cut here: the result was ${text.length.toLocaleString('en-US')} ` +
    `characters, more than the model can read at once. Ask the tool for a narrower result if the missing part matters. …]\n\n`;
  /* The note's own length counts toward `max`; the longest the count can be is the whole length. */
  const head = Math.max(0, max - tail - note(text.length).length);
  return text.slice(0, head) + note(text.length - head - tail) + text.slice(text.length - tail);
}

/* ------------------------------------------------------------------ */
/* The window                                                          */
/* ------------------------------------------------------------------ */

/** Assumed until a provider says otherwise. Most current models have at least this. */
export const DEFAULT_WINDOW_TOKENS = 128_000;
/** The share of the window a transcript may use; estimates are rough (chars / 4). */
export const WINDOW_SHARE = 0.75;
/** After a refusal, fit tighter: the estimate was evidently low for this content. */
export const REFUSED_SHARE = 0.55;
/** Code and tables have more tokens in them than their length says, so it is made smaller twice more before giving up. */
export const refitShare = (refusals: number): number => (refusals === 0 ? WINDOW_SHARE : REFUSED_SHARE * 0.7 ** (refusals - 1));
export const MAX_REFITS = 3;

/**
 * Did the provider refuse because the request was too long for its window?
 * Worded by each provider in its own way; these are the ones in use.
 */
export function isContextRefusal(message: string): boolean {
  return /context[_ ]length[_ ]exceeded|maximum context length|context window|prompt is too long|too many tokens|input is too long|exceeds the (?:model'?s? |available )?(?:maximum|context)|request too large/i.test(
    message,
  );
}

/** The window in tokens, when the refusal says it. */
export function windowFromRefusal(message: string): number | null {
  const patterns = [
    /maximum context length is\s*([\d,]+)\s*tokens/i, // OpenAI-compatible
    /prompt is too long:\s*[\d,]+\s*tokens\s*>\s*([\d,]+)/i, // Anthropic
    /available context size \(([\d,]+)\s*tokens\)/i, // llama.cpp, which runs the models on this computer
    /context window (?:of|is)\s*([\d,]+)/i,
    /maximum (?:number of )?(?:input )?tokens(?: allowed)?(?: is|:)?\s*([\d,]+)/i,
  ];
  for (const p of patterns) {
    const m = p.exec(message);
    if (m) {
      const n = Number(m[1]!.replace(/,/g, ''));
      if (Number.isFinite(n) && n >= 1_000) return n;
    }
  }
  return null;
}

/**
 * How many tokens the transcript itself may use.
 *
 * `overhead` is what every call sends besides the transcript (the system
 * prompt when it is not in the transcript, the tool list), and `reply` is the
 * longest answer the call may ask for.
 */
export function transcriptBudget(window: number, overhead: number, reply: number, share = WINDOW_SHARE): number {
  return Math.max(2_000, Math.floor(window * share) - overhead - reply);
}

/* ------------------------------------------------------------------ */
/* Fitting                                                             */
/* ------------------------------------------------------------------ */

export const REMOVED_RESULT =
  '[An earlier result was removed to keep this conversation within what the model can read. Run the tool again if you need it.]';
export const EARLIER_REMOVED =
  '[Earlier parts of this conversation were removed to fit what the model can read at once. ' +
  'They are still in the app; ask the person if something from them matters.]';
const SHORTENED = ' … [shortened to fit]';
const LONG_TEXT = 2_000;
const KEEP_TEXT = 1_200;
/** A path or a command is shorter than this. A file isn't. */
const LONG_ARGUMENT = 300;

export interface FitResult<M> {
  messages: M[];
  /** Nothing had to change. */
  fits: boolean;
  removedResults: number;
  shortened: number;
  removedTurns: number;
  /** Estimated tokens before and after. */
  before: number;
  after: number;
}

const tokens = (messages: readonly unknown[]): number => estimateTokens(messages);

/**
 * The transcript, fitted to `budget` estimated tokens.
 *
 * Returns the same array when it already fits. Pure: the caller decides
 * whether to save the result.
 */
export function fitTranscript<M>(messages: readonly M[], view: TranscriptView<M>, budget: number): FitResult<M> {
  const before = tokens(messages);
  const out: FitResult<M> = { messages: messages as M[], fits: true, removedResults: 0, shortened: 0, removedTurns: 0, before, after: before };
  if (before <= budget) return out;

  let ms = messages.slice();
  let total = before;
  /* Sizes are tracked by difference, which drifts by a few tokens (separators, escaping): aim a little under. */
  const target = budget - Math.max(64, Math.ceil(budget * 0.01));
  /* Tracked by the change in characters: re-measuring after each edit is quadratic on a long thread. */
  const swap = (i: number, text: string): void => {
    const was = view.text(ms[i]!) ?? '';
    ms[i] = view.withText(ms[i]!, text);
    total -= Math.ceil((was.length - text.length) / 4);
  };
  const currentStart = (): number => {
    for (let i = ms.length - 1; i >= 0; i -= 1) if (view.role(ms[i]!) === 'user') return i;
    return ms.length;
  };

  /* a. Results of earlier turns, oldest first. */
  let cur = currentStart();
  for (let i = 0; i < cur && total > target; i += 1) {
    if (view.role(ms[i]!) !== 'tool') continue;
    const t = view.text(ms[i]!);
    if (t === null || t.length <= REMOVED_RESULT.length) continue;
    swap(i, REMOVED_RESULT);
    out.removedResults += 1;
  }

  /* b. Long texts of earlier turns, oldest first. */
  for (let i = 0; i < cur && total > target; i += 1) {
    const role = view.role(ms[i]!);
    if (role !== 'user' && role !== 'assistant') continue;
    const t = view.text(ms[i]!);
    if (t === null || t.length <= LONG_TEXT || t.startsWith(EARLIER_REMOVED)) continue;
    swap(i, t.slice(0, KEEP_TEXT) + SHORTENED);
    out.shortened += 1;
  }

  /* c. Whole earliest turns. A turn runs from a person's message to the next one. */
  if (total > target) {
    total = tokens(ms);
    const systems = ms.filter((m) => view.role(m) === 'system');
    const all = ms.filter((m) => view.role(m) !== 'system');
    const starts = all.flatMap((m, i) => (view.role(m) === 'user' ? [i] : []));
    /* The notice is added once at the end; count it now so the estimate leaves room for it. */
    total += Math.ceil(EARLIER_REMOVED.length / 4) + 2;
    let from = 0; // index into `all` where the kept part begins
    let k = 0; // index into `starts` of the turn that begins at `from`
    for (;;) {
      while (total > target && k + 1 < starts.length) {
        const next = starts[k + 1]!;
        total -= tokens(all.slice(from, next));
        from = next;
        k += 1;
        out.removedTurns += 1;
      }
      const rest = all.slice(from);
      if (out.removedTurns > 0) {
        const first = rest[0];
        const t = first ? view.text(first) : null;
        if (first && t !== null && !t.startsWith(EARLIER_REMOVED)) rest[0] = view.withText(first, `${EARLIER_REMOVED}\n\n${t}`);
      }
      ms = [...systems, ...rest];
      total = tokens(ms);
      /* The estimate drifts; measured exactly, drop another turn if it is still over and one can go. */
      if (total <= target || k + 1 >= starts.length) break;
    }
  }

  /* d. The turn in progress, if it alone is too big: its own results, largest first. */
  if (total > target) {
    cur = currentStart();
    const results = ms
      .map((m, i) => ({ i, n: view.role(m) === 'tool' ? (view.text(m)?.length ?? 0) : 0 }))
      .filter((r) => r.i > cur && r.n > 0)
      .sort((a, b) => b.n - a.n);
    for (const r of results) {
      if (total <= target) break;
      const t = view.text(ms[r.i]!)!;
      const over = (total - target) * 4 + 256;
      const max = Math.max(2_000, t.length - over);
      if (max >= t.length) continue;
      swap(r.i, capToolResult(t, max));
      out.removedResults += 1;
    }
    total = tokens(ms);
  }

  /*
   * e. A long job in one turn, where it isn't one result but all of them, and
   * what the agent wrote itself. Its earlier steps stay, so it knows what it
   * did and what was refused, and lose what they carried: first what came
   * back, then what was sent. The last two steps are left as they are.
   * (2026-12-30: thirty-three steps of writing a program on a model with room
   * for 32,000 tokens ended in "exceeds the available context size".)
   */
  if (total > target) {
    cur = currentStart();
    const steps = ms.flatMap((m, i) => (i > cur && view.role(m) === 'assistant' ? [i] : []));
    const until = steps.at(-2) ?? cur;
    for (let i = cur + 1; i < until && total > target; i += 1) {
      const t = view.role(ms[i]!) === 'tool' ? view.text(ms[i]!) : null;
      if (t === null || t.length <= LONG_ARGUMENT) continue;
      swap(i, REMOVED_RESULT);
      out.removedResults += 1;
    }
    for (let i = cur + 1; i < until && total > target; i += 1) {
      const short = view.role(ms[i]!) === 'assistant' ? view.shortCalls?.(ms[i]!) : null;
      if (!short) continue;
      total -= tokens([ms[i]]) - tokens([short]);
      ms[i] = short;
      out.shortened += 1;
    }
    total = tokens(ms);
  }

  out.messages = ms;
  out.fits = false;
  out.after = total;
  return out;
}

/** One line for the log: what fitting did. */
export function describeFit(r: FitResult<unknown>, budget: number): string {
  const parts = [
    r.removedResults ? `${r.removedResults} result${r.removedResults === 1 ? '' : 's'} removed or cut` : '',
    r.shortened ? `${r.shortened} long text${r.shortened === 1 ? '' : 's'} shortened` : '',
    r.removedTurns ? `${r.removedTurns} earliest turn${r.removedTurns === 1 ? '' : 's'} removed` : '',
  ].filter(Boolean);
  return `fitted the conversation (~${r.before} → ~${r.after} tokens, budget ${budget}): ${parts.join(', ') || 'no change possible'}`;
}
