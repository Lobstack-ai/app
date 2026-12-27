import { cleanAccess, type AccessLevel, type AccessPlace } from './agentAccess.js';
import type { MailAddress } from './mail.js';

/**
 * Show It Once: a job the person did themselves in Mail and Files, written
 * down as steps, and repeated by the service for an agent. Nothing here asks a
 * model what to do, except to write an answer, which always waits for a yes
 * (server shown.ts).
 */
export type ShownName = 'own' | 'sm' | 's' | 'sn' | 'lit';
export const SHOWN_NAMES: Record<ShownName, string> = { own: 'Its own name', sm: 'Sender and month', s: 'Sender', sn: 'Sender and number', lit: 'What you typed' };

export type ShownStep =
  | { k: 'save'; /** What it was called in the email. */ file: string; dir: string; nm: ShownName; lit?: string }
  | { k: 'move'; dir: string }
  | { k: 'archive' }
  | { k: 'trash' }
  | { k: 'flag' }
  | { k: 'reply'; /** What the person wrote, to write one like it. */ text: string };

/** For an email: `word` about a bill, `att` with a file, `from` this sender, `one` with this subject. For a file: `pdf` or `any`, in the watched folder. */
export type ShownWhen = 'word' | 'att' | 'from' | 'one' | 'pdf' | 'any';

export interface ShownAsk {
  botId: string;
  /** The email it was shown on, or null for files. */
  mail: { accountId: string; from: MailAddress; subject: string; at: string } | null;
  /** The folder a file was moved out of, or null for email. */
  folder: string | null;
  when: ShownWhen;
  steps: ShownStep[];
  /** How many more times it asks first. 99: every time. */
  ask: number;
  /** Senders it leaves alone. */
  not: string[];
}
export interface ShownJob extends ShownAsk {
  id: string;
  on: boolean;
  createdAt: string;
  /** What it did and what it is waiting for, newest first. */
  log: ShownDone[];
}
export interface ShownDone {
  id: string;
  at: string;
  state: 'waiting' | 'done' | 'no' | 'back' | 'failed';
  words: string;
  threadId: string | null;
  /** It can still be put back. */
  back: boolean;
}
/** One email or file, and what would happen to it. */
export interface ShownLine {
  /** Send it back to do it. */
  ref: string;
  from: string | null;
  /** Their address: unticked, it goes in `not`. */
  address: string | null;
  name: string;
  out: Array<{ k: ShownStep['k']; words: string; /** It is so already. */ idle: boolean }>;
  bad: string | null;
}

const RANK: Record<AccessLevel, number> = { none: 0, read: 1, ask: 2, save: 3 };
export interface ShownNeed {
  place: AccessPlace;
  level: AccessLevel;
  /** "Ledger can’t file emails yet" */
  words: string;
}
/** What the agent may not do yet, and this job needs. The job stands still until it may (server shown.ts). */
export function shownNeeds(j: Pick<ShownAsk, 'mail' | 'steps'>, access: unknown): ShownNeed[] {
  const has = cleanAccess(access);
  const out: ShownNeed[] = [];
  const need = (place: AccessPlace, level: AccessLevel, words: string): void => {
    if (RANK[has[place]] < RANK[level]) out.push({ place, level, words });
  };
  if (j.steps.some((s) => s.k === 'archive' || s.k === 'trash' || s.k === 'flag')) need('mail', 'save', 'file emails');
  else if (j.mail) need('mail', 'read', 'read emails');
  if (j.steps.some((s) => s.k === 'save' || s.k === 'move')) need('files', 'save', 'save files');
  if (j.steps.some((s) => s.k === 'reply')) need('send', 'ask', 'write emails for you');
  return out;
}

export const BILL_WORDS = /\b(invoice|receipt|bill|statement|payment)s?\b/i;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const shownSender = (a: MailAddress): string => (a.name || a.address.split('@')[0]!).replace(/ (Billing|Team|Support)$/i, '');
export const shownMonth = (subject: string, at: string): string => MONTHS.find((m) => new RegExp(`\\b${m}\\b`, 'i').test(subject)) ?? MONTHS[new Date(at).getMonth()] ?? 'January';
export const shownNumber = (subject: string): string => /\d{3,}/.exec(subject)?.[0] ?? '';
const endOf = (file: string): string => /\.[^.\\/]+$/.exec(file)?.[0] ?? '';
const stemOf = (file: string): string => (endOf(file) ? file.slice(0, -endOf(file).length) : file);

/** What a file is saved as, for this email. */
export function shownName(step: Extract<ShownStep, { k: 'save' }>, file: string, mail: { from: MailAddress; subject: string; at: string }): string {
  const s = shownSender(mail.from);
  const stem = step.nm === 'own' ? stemOf(file) : step.nm === 'sm' ? `${s} ${shownMonth(mail.subject, mail.at)}` : step.nm === 's' ? s : step.nm === 'sn' ? `${s} ${shownNumber(mail.subject)}`.trim() : (step.lit ?? '');
  return `${stem.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/[. ]+$/, '').trim() || 'Untitled'}${endOf(file)}`;
}
/** What the person meant by the name they typed. */
export function guessName(typed: string, mail: { from: MailAddress; subject: string; at: string }): ShownName {
  const l = typed.toLowerCase();
  const has = (x: string): boolean => x !== '' && l.includes(x.toLowerCase());
  const s = shownSender(mail.from);
  const sender = has(s) || has(s.split(/[ .]/)[0]!);
  const month = shownMonth(mail.subject, mail.at);
  if (sender && (has(month) || new RegExp(`\\b${month.slice(0, 3)}\\b`, 'i').test(typed))) return 'sm';
  if (sender && has(shownNumber(mail.subject))) return 'sn';
  return sender && l.length < s.length + 6 ? 's' : 'lit';
}
export const shownStem = stemOf;

const folderName = (dir: string): string => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
export function shownStepWords(s: ShownStep, past = false): string {
  switch (s.k) {
    case 'save':
      return `Save${past ? 'd' : ''} the ${/\.pdf$/i.test(s.file) ? 'PDF' : 'attachment'} in ${folderName(s.dir)}${s.nm === 'own' ? '' : `, named by ${s.nm === 'lit' ? 'what you typed' : SHOWN_NAMES[s.nm].toLowerCase()}`}`;
    case 'move':
      return `Move${past ? 'd' : ''} the file to ${folderName(s.dir)}`;
    case 'archive':
      return `Archive${past ? 'd' : ''} the email`;
    case 'trash':
      return `Move${past ? 'd' : ''} the email to Trash`;
    case 'flag':
      return `Flag${past ? 'ged' : ''} the email`;
    case 'reply':
      return past ? 'Answered the email' : 'Write an answer like yours, and ask you first';
  }
}
export function shownWhenWords(when: ShownWhen, j: Pick<ShownAsk, 'mail' | 'folder'>): string {
  switch (when) {
    case 'word':
      return 'An email with a bill or receipt arrives';
    case 'from':
      return `An email from ${j.mail ? j.mail.from.name || j.mail.from.address : 'them'} arrives`;
    case 'att':
      return 'An email with a file attached arrives';
    case 'one':
      return `An email called “${j.mail?.subject ?? ''}” arrives`;
    case 'pdf':
      return `A PDF lands in ${folderName(j.folder ?? '')}`;
    case 'any':
      return `Any file lands in ${folderName(j.folder ?? '')}`;
  }
}
/** "save its PDF in Finance as sender and month, then archive it" */
export function shownWords(j: Pick<ShownAsk, 'steps'>): string {
  const p = j.steps.map((s) => {
    switch (s.k) {
      case 'save':
        return `save its ${/\.pdf$/i.test(s.file) ? 'PDF' : 'attachment'} in ${folderName(s.dir)}${s.nm === 'own' ? '' : ` as ${s.nm === 'lit' ? `“${s.lit ?? ''}”` : SHOWN_NAMES[s.nm].toLowerCase()}`}`;
      case 'move':
        return `move it to ${folderName(s.dir)}`;
      case 'archive':
        return 'archive it';
      case 'trash':
        return 'move it to Trash';
      case 'flag':
        return 'flag it';
      case 'reply':
        return 'write an answer for you to approve';
    }
  });
  return p.length < 2 ? p.join('') : `${p.slice(0, -1).join(', ')}, then ${p.at(-1)}`;
}
/** "When an email with a bill or receipt arrives, save its PDF in Finance" */
export const shownTitle = (j: ShownAsk): string => `When ${shownWhenWords(j.when, j).replace(/^A/, 'a')}, ${shownWords(j)}`;

/** The email it was shown on fits, and which others do. */
export function shownFits(j: ShownAsk, m: { from: MailAddress; subject: string; files: readonly string[]; mine: boolean }): boolean {
  if (m.mine || j.not.includes(m.from.address.toLowerCase())) return false;
  switch (j.when) {
    case 'word':
      return BILL_WORDS.test(m.subject) && !/^Re:/i.test(m.subject);
    case 'from':
      return m.from.address.toLowerCase() === j.mail?.from.address.toLowerCase();
    case 'att':
      return m.files.length > 0;
    case 'one':
      return m.subject === j.mail?.subject;
    default:
      return false;
  }
}
