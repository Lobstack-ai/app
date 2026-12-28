import type { Approval, MailAddress, MailMessage, MailRow } from '@harness/core';

/** The words Mail uses, and the small decisions behind them. No screen in here. */

export const nameOf = (a: MailAddress | undefined): string => a?.name || a?.address || 'Someone';
export const typed = (a: MailAddress): string => (a.name ? `${/[,;<>"@()]/.test(a.name) ? `"${a.name.replace(/["\\]/g, '')}"` : a.name} <${a.address}>` : a.address);

export const clock = (d: Date): string => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const daysAgo = (d: Date, now: Date): number =>
  Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);

/** In the list: "9:12 AM", "Yesterday", "Monday", "Dec 3", "Dec 3, 2025" */
export function whenShort(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  if (ago <= 0) return clock(d);
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** Over a message: "9:12 AM", "Tue 4:40 PM", "Dec 3, 4:40 PM" */
export function whenFull(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  if (ago <= 0) return clock(d);
  if (ago < 7) return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${clock(d)}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })}, ${clock(d)}`;
}

const bare = (subject: string): string => subject.replace(/^\s*((re|fwd?|aw|sv|wg)\s*:\s*)+/i, '').trim();
export const reSubject = (subject: string): string => `Re: ${bare(subject)}`;
export const fwdSubject = (subject: string): string => `Fwd: ${bare(subject)}`;

/**
 * Who an answer goes to: the sender, or where they asked for answers. To
 * everybody: the others it was sent to as well, never the person themself.
 * Answering your own message goes on to whoever you wrote to.
 */
export function answerTo(m: MailMessage, me: string, all: boolean): { to: MailAddress[]; cc: MailAddress[] } {
  const own = me.toLowerCase();
  const seen = new Set<string>([own]);
  const fresh = (list: MailAddress[]): MailAddress[] =>
    list.filter((a) => {
      const k = a.address.toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const to = fresh(m.mine ? m.to : m.replyTo.length ? m.replyTo : [m.from]);
  if (!all) return { to: to.length ? to : [m.from], cc: [] };
  return { to: [...to, ...(m.mine ? [] : fresh(m.to))], cc: fresh(m.cc) };
}

/** A forwarded message's words, under a line that says whose they are. */
export function forwarded(m: MailMessage): string {
  const lines = [`From: ${typed(m.from)}`, `Date: ${new Date(m.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`, `Subject: ${m.subject}`, `To: ${m.to.map(typed).join(', ')}`];
  return `\n\n---------- Forwarded ----------\n${lines.join('\n')}\n\n${m.text}`;
}

/** What somebody wrote, apart from what they were answering. */
export function apart(text: string): { own: string; quoted: string } {
  const lines = text.split('\n');
  let at = lines.length;
  while (at > 0 && (/^\s*>/.test(lines[at - 1]!) || !lines[at - 1]!.trim())) at -= 1;
  const quoted = lines.slice(at).join('\n').trim();
  if (!quoted.startsWith('>')) return { own: text, quoted: '' };
  // "On Tuesday, Priya wrote:", on one line or two.
  if (at > 0 && /:\s*$/.test(lines[at - 1]!)) at -= at > 1 && !/^\s*(on|am|le|el|il|op)\b/i.test(lines[at - 1]!) && /^\s*(on|am|le|el|il|op)\b/i.test(lines[at - 2]!) ? 2 : 1;
  const own = lines.slice(0, at).join('\n').trimEnd();
  return own ? { own, quoted: lines.slice(at).join('\n').trim() } : { own: text, quoted: '' };
}

/** It goes to this one address, and nobody else's. */
export function onlyTo(approval: Approval, address: string): boolean {
  let args: Record<string, unknown> = {};
  try {
    args = (JSON.parse(approval.detailJson ?? '{}') as { args?: Record<string, unknown> }).args ?? {};
  } catch {
    // Said as nobody, below.
  }
  const said = JSON.stringify([args.to ?? '', args.cc ?? '', args.bcc ?? '']).toLowerCase().match(/[^\s<>"',;[\]\\]+@[^\s<>"',;[\]\\]+/g) ?? [];
  return said.length === 1 && said[0] === address.toLowerCase();
}

/** An agent's question that names this person and this subject is about this conversation. */
export function aboutRow(approval: Approval, row: MailRow): boolean {
  const said = `${approval.intention} ${approval.detailJson ?? ''}`.toLowerCase();
  const subject = bare(row.subject).toLowerCase();
  return Boolean(row.from.address) && said.includes(row.from.address.toLowerCase()) && subject.length > 2 && said.includes(subject);
}

/** Web addresses in plain words, as links. A full stop after one is the sentence's. */
export function linked(text: string): Array<{ text: string; url: string | null }> {
  const out: Array<{ text: string; url: string | null }> = [];
  let last = 0;
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"]+/gi)) {
    let url = m[0].replace(/[.,;:!?'’”]+$/, '');
    if (url.endsWith(')') && !url.includes('(')) url = url.slice(0, -1);
    if (m.index > last) out.push({ text: text.slice(last, m.index), url: null });
    out.push({ text: url, url });
    last = m.index + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last), url: null });
  return out;
}

/** The page an email's own HTML is drawn on. It loads nothing: pictures are already in it. */
export function mailPage(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><style>html{color-scheme:light}body{margin:0;padding:16px;font:14px/1.5 system-ui,sans-serif;color:#1d1d1f;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}a[href]{color:#1a56c4}</style></head><body>${html}</body></html>`;
}

/**
 * Short answers to press: they go in the box to be read, never straight out.
 * From what the last email says, and none for one nobody reads answers to.
 */
export function chipsFor(m: MailMessage | null): string[] {
  if (!m || m.mine || m.draft || /^(no-?reply|do-?not-?reply|news|newsletter|notifications?|mailer)/i.test(m.from.address)) return [];
  const own = apart(m.text).own.replace(/https?:\/\/\S+/g, '');
  const asked = own.match(/[^.!?\n]*\?/g)?.at(-1)?.trim();
  if (asked) {
    const yes = /\b(is|are|was|were|do|does|did|can|could|will|would|should|have|has|shall|may)\b/i.test(asked.split(/\s+/).slice(0, 4).join(' ')) && !/^(what|when|where|who|why|which|how)\b/i.test(asked);
    return yes ? ['Yes, that works', 'I’ll confirm by Friday'] : ['I’ll find out and tell you'];
  }
  return m.attachments.length ? ['Thanks, I’ll look at it'] : ['Thanks'];
}
