/**
 * Which emails fit a rule, and what an agent is told about one. Decided from
 * the email's own words, headers and files; no model is asked, so a rule does
 * the same thing every time.
 */

import { MAIL_RULE_WHEN, wrapEventFacts, type MailRuleWhen } from '@harness/core';
import type { MailFacts } from './service.js';

const BILL = /invoice|\bbill\b|receipt|factura|facture|rechnung|statement/i;
const DAY = /\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(tomorrow|tonight)\b|\b\d{1,2}(st|nd|rd|th)\b|\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|may)\.?\s+\d{1,2}\b|\b\d{1,2}:\d\d\b|\b\d{1,2}\s?(am|pm)\b/i;

export interface RuleKnows {
  /** They are on one of the person's lists of deals, customers or leads. */
  inDeal: (address: string) => boolean;
  /** They have written before, or been written to. */
  known: (address: string) => boolean;
}

export function fits(when: MailRuleWhen, m: MailFacts, knows: RuleKnows): boolean {
  if (m.mine) return false;
  const from = m.row.from.address.toLowerCase();
  switch (when) {
    case 'invoice':
      return m.files.some((f) => BILL.test(f)) || /\binvoice\b/i.test(m.row.subject);
    case 'question':
      return !m.news && /\?(\s|["”’)]|$)/.test(m.text.replace(/https?:\/\/\S+/g, ''));
    case 'deal':
      return knows.inDeal(from);
    case 'new':
      return !m.news && !knows.known(from);
    case 'date':
      return m.calendar !== null || (!m.news && DAY.test(m.text));
    case 'news':
      return m.news;
  }
}

/** What an agent is told when a rule gives it an email. The email itself is somebody else's words, and is marked so. */
export function handOver(m: MailFacts, when: MailRuleWhen, owner: string): string {
  const email = [`From: ${m.row.from.name ? `${m.row.from.name} <${m.row.from.address}>` : m.row.from.address}`, `Subject: ${m.row.subject}`, `Date: ${m.row.at}`, ...(m.files.length ? [`Attached: ${m.files.join(', ')}`] : []), '', m.text].join('\n');
  return `${owner} set a mail rule: when an email ${MAIL_RULE_WHEN[when].toLowerCase()}, it comes to you. This one just arrived. Do your part of it with what you have, and nothing beyond it.

Begin with one line that starts "In short:" and says in one plain sentence what the email wants.

You can't send anything as ${owner}. If the email needs an answer, write the whole answer between a line <reply> and a line </reply>, signed ${owner.split(/\s+/)[0]}. ${owner.split(/\s+/)[0]} reads it and decides whether it goes. If it needs no answer, leave that out.

${wrapEventFacts('mail/rule', email)}`;
}

/** What the agent said, taken apart: the one sentence, and the answer it wrote. */
export function heard(text: string): { sum: string | null; reply: string | null } {
  const sum = /^\W*in short:?\W*\s*(.+)$/im.exec(text)?.[1]?.replace(/\*+/g, '').trim().slice(0, 400) || null;
  const reply = /<reply>\s*([\s\S]*?)\s*<\/reply>/i.exec(text)?.[1]?.trim().slice(0, 20_000) || null;
  return { sum, reply };
}

/** "No thanks", "Yes, that's fine": what an answer to being told about notes means. Null when it isn't clear, and then it stays a no. */
export function consentIn(text: string): boolean | null {
  const said = text.split(/\n\s*\n/)[0]!.trim().toLowerCase().replace(/[’]/g, "'");
  if (/\bno (problem|worries|objection|issue)s?\b/.test(said)) return true;
  if (/\b(no|nope|don't|do not|rather (you )?(didn't|not)|not okay|not ok|please don't|decline|object)\b/.test(said)) return false;
  if (/\b(yes|yep|yeah|ok|okay|sure|fine|go ahead|sounds good|of course|happy (to|with)|all good|agreed|works for me)\b/.test(said)) return true;
  return null;
}
