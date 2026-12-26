/**
 * Changing the words before you say yes.
 *
 * Only the words: the subject and the message of something about to be sent.
 * Who it goes to, how much it is and everything else stay as the agent asked,
 * so a yes can never be turned into a yes for something else.
 */

/** A tool that sends or posts words to somebody. Read from its name only. */
const MESSAGE_TOOL = /(send|reply|forward|post|draft|email|mail|message|comment|chat|sms|dm)/i;
const SUBJECT = ['subject', 'title', 'topic'];
const BODY = ['text', 'body', 'message', 'content', 'markdown', 'text_body', 'body_text', 'plain'];
const HTML = ['html', 'html_body', 'body_html', 'htmlbody'];
export const MAX_EDITED = 20_000;

/** Which of the call's arguments hold the words. */
export interface EditableWords {
  subject?: string;
  body: string;
}
export interface EditedWords {
  subject?: string;
  body?: string;
}

/** Null: this call has no words to change, or has them twice (as text and as HTML), where changing one would send the other. */
export function editableWords(target: string, args: unknown): EditableWords | null {
  const tool = target.split(' ')[0]!.split(/[./]/).pop() ?? target;
  if (!MESSAGE_TOOL.test(tool) || !args || typeof args !== 'object' || Array.isArray(args)) return null;
  const all = args as Record<string, unknown>;
  const find = (names: readonly string[]): string | undefined => {
    for (const n of names) {
      const hit = Object.keys(all).find((k) => k.toLowerCase() === n);
      if (hit !== undefined && typeof all[hit] === 'string' && (all[hit] as string).trim()) return hit;
    }
    return undefined;
  };
  if (Object.keys(all).some((k) => HTML.includes(k.toLowerCase()) && all[k])) return null;
  const body = find(BODY);
  if (!body) return null;
  const subject = find(SUBJECT);
  return { body, ...(subject ? { subject } : {}) };
}

/** The arguments that change, by their own names. Null when nothing did. */
export function editedArgs(words: EditableWords, args: unknown, edited: EditedWords): Record<string, string> | null {
  const was = (args ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const part of ['subject', 'body'] as const) {
    const key = words[part];
    const next = edited[part];
    if (key && typeof next === 'string' && next !== was[key]) out[key] = next;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** The arguments a cleared call runs with: as asked, with the person's words over them. */
export function withEdits<T>(args: T, edits: Record<string, string> | undefined): T {
  if (!edits || !args || typeof args !== 'object') return args;
  return { ...args, ...edits };
}
