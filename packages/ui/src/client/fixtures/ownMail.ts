import { MAIL_RULE_NAMES, type Approval, type MailAccount, type MailAddress, type MailFolders, type MailMark, type MailMessage, type MailOutgoing, type MailPage, type MailRow, type MailRule, type MailRuleInput, type MailRuleWhen, type MailThread } from '@harness/core';
import { demoFiles } from './computerFiles.js';
import { samplePdf } from './printing.js';

/**
 * Sample mode's mail: a made-up account at a made-up company, every address
 * ending in .example. It reads, moves and "sends" in memory only.
 */

const now = Date.now();
const ago = (hours: number): string => new Date(now - hours * 3_600_000).toISOString();
const DANA: MailAddress = { name: 'Dan Reyes', address: 'dan@northwind.example' };
const at = (name: string, address: string): MailAddress => ({ name, address });
const PRIYA = at('Priya Nair', 'priya@acme-freight.example');
const FLY = at('Fly.io Billing', 'billing@fly.example');
const MARCO = at('Marco Ruiz', 'marco@northwind.example');
const OAK = at('Oakline Fencing', 'quotes@oakline.example');
const SAM = at('Sam Whitfield', 'sam@northwind.example');
const WEEKLY = at('The Freight Weekly', 'news@freight-weekly.example');

const FIRST: MailAccount = { id: 'mail_sample', kind: 'other', name: 'Dan Reyes', address: DANA.address, state: 'on', message: null };
/** `?mail=none`, `password` or `empty`: no account yet, a password that stopped working, an inbox that is read. */
const SHOWN = new URLSearchParams(globalThis.location?.search ?? '').get('mail');
let accounts: MailAccount[] = SHOWN === 'none' ? [] : [SHOWN === 'password' ? { ...FIRST, state: 'password', message: 'The mail server didn’t take that password' } : FIRST];

type Held = MailMessage & { box: string; thread: string; unread: boolean; flagged: boolean };
let n = 0;
const mail = (thread: string, box: string, from: MailAddress, to: MailAddress[], subject: string, hours: number, text: string, more: Partial<Held> = {}): Held => {
  n += 1;
  return { id: `${n}.1.${box}`, thread, box, mine: from === DANA, draft: false, from, to, cc: [], replyTo: [], subject, at: ago(hours), text, html: null, blocked: false, attachments: [], unread: false, flagged: false, ...more };
};
const file = (name: string, type: string, size: number) => [{ part: '2', name, type, size }];
const NEWS =
  '<div style="max-width:560px;margin:0 auto"><h1 style="font-size:24px;color:#22355c">Rates ease before the new year</h1><p>Spot rates on the Chicago to Leeds lane fell for a third week. Two carriers added Thursday sailings.</p><table cellpadding="8" style="border-collapse:collapse"><tr style="background:#eef2fb"><td><b>Lane</b></td><td><b>This week</b></td></tr><tr><td>Chicago to Leeds</td><td>Down 4%</td></tr><tr><td>Chicago to Rotterdam</td><td>Flat</td></tr></table><p><a href="https://freight-weekly.example/issue" title="https://freight-weekly.example/issue">Read the whole issue</a></p></div>';

let held: Held[] = [
  mail('priya', 'sent', DANA, [PRIYA], 'Agenda for Thursday’s call', 40, 'Hi Priya, here’s what I’d like to cover on Thursday at 2:00: pricing for both depots, and a start date for the pilot.'),
  mail('priya', 'inbox', PRIYA, [DANA], 'Re: Agenda for Thursday’s call', 1.2, 'Thanks Dan. Can we add the new Leeds depot to the list? Our ops lead will join for that part. And could we do the pilot kickoff Thursday morning?\n\nOn Tuesday, Dan Reyes wrote:\n> Hi Priya, here’s what I’d like to cover on Thursday at 2:00: pricing for both depots, and a start date for the pilot.', { unread: true }),
  mail('fly', 'inbox', FLY, [DANA], 'Invoice 4021 for December', 2.4, 'Your invoice for $240.00 is ready. It is attached as a PDF.', { unread: true, attachments: file('Fly.io invoice 4021.pdf', 'application/pdf', 217_000) }),
  mail('marco', 'inbox', MARCO, [DANA], 'Offsite on the 15th?', 22, 'Is it still the 15th? I’d like to book my train before the prices go up.\n\nMarco', { unread: true }),
  mail('weekly', 'inbox', WEEKLY, [DANA], 'This week in freight', 26, 'Rates ease before the new year', { html: NEWS, blocked: true }),
  mail('oak', 'inbox', OAK, [DANA], 'Quote 2291', 30, 'Here’s the updated quote with the gate. $4,860.00, good until January 15.', { attachments: file('oakline-quote-2291.pdf', 'application/pdf', 184_000), flagged: true }),
  mail('sam', 'inbox', SAM, [DANA], 'Q4 numbers', 70, 'Got them, looks good. One question on slide 6: is the Leeds number gross or net?', { attachments: file('December cash.png', 'image/png', 26_600) }),
  mail('sam', 'sent', DANA, [SAM], 'Re: Q4 numbers', 69, 'Net. I’ll say so on the slide.'),
  mail('draft', 'drafts', DANA, [MARCO], 'Re: Offsite on the 15th?', 5, 'Hi Marco,\n\nYes, still the 15th.', { draft: true }),
  mail('figma', 'archive', at('Figma', 'billing@figma.example'), [DANA], 'Your December receipt', 96, 'Thanks for your payment of $45.00. Your receipt is attached.', { attachments: file('receipt-48120.pdf', 'application/pdf', 53_000) }),
  mail('notion', 'archive', at('Notion Team', 'team@notion.example'), [DANA], 'Receipt 48457 for December', 120, 'Your receipt for $32.00 is attached.', { attachments: file('receipt-48457.pdf', 'application/pdf', 44_000) }),
  mail('old', 'archive', OAK, [DANA], 'Quote 2291, first version', 200, 'Here is our first quote for the fence.'),
];

/* What agents have to do with it: three rules, and what came of them. */
const TRIAGE = { botId: 'bot_triage', botName: 'Inbox Triage' };
const LEDGER = { botId: 'bot_ledger', botName: 'Ledger' };
const NAMES: Record<string, string> = { bot_triage: 'Inbox Triage', bot_ledger: 'Ledger', bot_repo: 'Repo Watcher' };
let rules: MailRule[] = [
  { id: 'rule_invoice', name: 'Invoices', when: 'invoice', ...LEDGER, then: 'stay', on: true },
  { id: 'rule_question', name: 'Customer questions', when: 'question', ...TRIAGE, then: 'stay', on: true },
  { id: 'rule_deal', name: 'Sales threads', when: 'deal', ...TRIAGE, then: 'stay', on: true },
];
const LETTER = 'apr_letter_priya';
const marks = new Map<string, MailMark>([
  ['priya', { ...TRIAGE, state: 'asks', approvalId: LETTER, sum: 'Priya wants the Leeds depot on Thursday’s agenda and asks to move the pilot kickoff to Thursday morning.', read: 2, threadId: 'th_triage_morning' }],
  ['fly', { ...LEDGER, state: 'handled', approvalId: null, sum: null, read: 1, threadId: null }],
  ['sam', { ...TRIAGE, state: 'sent', approvalId: null, sum: 'Sam asked if the Leeds number is gross or net. You answered: net.', read: 1, threadId: null }],
]);
if (SHOWN === 'empty') held = held.map((m) => (m.box === 'inbox' ? { ...m, box: 'archive' } : m));
let letters: Approval[] = [];
export function demoLetter(o: { id: string; botId: string; intention: string; to: string; subject: string; body: string }): void {
  const args = { to: o.to, subject: o.subject, body: o.body };
  letters.push({
    id: o.id, runId: 'run_triage', threadId: 'th_triage_morning', botId: o.botId, requestId: `rq_${o.id}`, kind: 'custom_tool', intention: o.intention, target: 'send_email', detail: JSON.stringify(args, null, 2),
    detailJson: JSON.stringify({ kind: 'custom_tool', server: null, target: 'send_email', readOnly: false, canRememberForSession: false, args, edit: { subject: 'subject', body: 'body' } }),
    state: 'pending', initiator: 'event', irreversible: true, decidedBy: null, rememberRule: null, decidedAt: null, createdAt: ago(1),
  } as Approval);
}
demoLetter({ id: LETTER, botId: 'bot_triage', intention: 'Answer Priya Nair', to: 'Priya Nair <priya@acme-freight.example>', subject: 'Re: Agenda for Thursday’s call', body: 'Hi Priya, yes, the Leeds depot is now item 2. I’ve moved pricing to item 3 and updated slide 4 to show both depots. Talk Thursday at 2:00.\n\nDan' });
/** Requests to send that are new since the last time this was asked. */
export function demoLetters(): Approval[] {
  const now_ = letters;
  letters = [];
  return now_;
}
export function demoMailDecided(id: string, yes: boolean, edited: { body?: string } | undefined, changed: (accountId: string) => void): void {
  for (const [thread, m] of marks) {
    if (m.approvalId !== id) continue;
    marks.set(thread, { ...m, approvalId: null, state: yes ? 'sent' : 'handled' });
    if (yes) held = [...held, mail(thread, 'sent', DANA, [PRIYA], 'Re: Agenda for Thursday’s call', 0, edited?.body ?? 'Hi Priya, yes, the Leeds depot is now item 2. I’ve moved pricing to item 3 and updated slide 4 to show both depots. Talk Thursday at 2:00.\n\nDan')];
    setTimeout(() => changed(FIRST.id), 0);
  }
}
const FITS: Record<MailRuleWhen, (m: Held) => boolean> = {
  invoice: (m) => m.attachments.some((f) => /invoice/i.test(f.name)) || /invoice/i.test(m.subject),
  question: (m) => /\?/.test(m.text.split('\n>')[0]!),
  deal: (m) => m.from === PRIYA,
  new: () => false,
  date: (m) => /day\b|\d{1,2}(th|st|nd|rd)\b|January/i.test(m.text),
  news: (m) => m.from === WEEKLY,
};
const fitting = (when: MailRuleWhen): MailRow[] => rows(held.filter((m) => !m.mine && (m.box === 'inbox' || m.box === 'archive') && FITS[when](m)));

function rows(list: Held[]): MailRow[] {
  const by = new Map<string, MailRow>();
  for (const m of [...list].sort((a, b) => b.at.localeCompare(a.at))) {
    const had = by.get(m.thread);
    if (had) {
      had.ids.push(m.id);
      had.unread ||= m.unread;
      had.flagged ||= m.flagged;
    } else
      by.set(m.thread, { id: m.id, thread: m.thread, ids: [m.id], from: m.from, to: m.to, subject: m.subject, preview: m.text.replace(/\n(>.*|On .+ wrote:)$/gm, '').replace(/\s+/g, ' ').slice(0, 160), at: m.at, unread: m.unread, flagged: m.flagged, attachments: m.attachments.length > 0 });
  }
  return [...by.values()].map((r) => {
    const mark = marks.get(r.thread);
    return mark ? { ...r, mark } : r;
  });
}
const people = (s: string | undefined): MailAddress[] =>
  (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const m = /^"?([^"<]*)"?\s*<([^>]+)>$/.exec(x);
      return m ? { name: m[1]!.trim(), address: m[2]! } : { name: '', address: x };
    });

/** An email that comes while you watch. */
export function demoArrives(from: MailAddress, subject: string, text: string, file: string): string {
  const made = { ...mail(`new${Date.now()}`, 'inbox', from, [DANA], subject, 0, text), unread: true, at: new Date().toISOString(), attachments: [{ part: '2', name: file, type: 'application/pdf', size: 61_000 }] };
  held = [...held, made];
  return made.id;
}
export function demoMail(method: string, p: Record<string, unknown>, changed: (accountId: string) => void): unknown {
  const ids = (p['ids'] as string[] | undefined) ?? [];
  const id = String(p['accountId'] ?? FIRST.id);
  const own = id === FIRST.id;
  const mine = (): Held[] => (own ? held : []);
  const soon = (): void => void setTimeout(() => changed(id), 0);
  switch (method) {
    case 'mail.accounts':
      return { accounts };
    case 'mail.test':
      return { ok: true };
    case 'mail.add': {
      const a = p['account'] as { name: string; address: string; kind: MailAccount['kind'] };
      const account: MailAccount = { id: `mail_${accounts.length + 1}`, kind: a.kind, name: a.name, address: a.address, state: 'on', message: null };
      accounts = [...accounts, account];
      return { account };
    }
    case 'mail.password':
      accounts = accounts.map((a) => (a.id === id ? { ...a, state: 'on', message: null } : a));
      soon();
      return { account: accounts.find((a) => a.id === id) ?? FIRST };
    case 'mail.remove':
      accounts = accounts.filter((a) => a.id !== id);
      return { ok: true };
    case 'mail.folders': {
      const inbox = mine().filter((m) => m.box === 'inbox');
      return { unread: inbox.filter((m) => m.unread).length, flagged: inbox.filter((m) => m.flagged).length, drafts: mine().filter((m) => m.box === 'drafts').length, others: [] } satisfies MailFolders;
    }
    case 'mail.list': {
      const q = String(p['query'] ?? '').toLowerCase();
      const box = String(p['box']);
      if (box === 'wait') return { rows: rows(mine().filter((m) => m.box === 'inbox' && marks.get(m.thread)?.state === 'asks')), next: null } satisfies MailPage;
      const rule = rules.find((r) => `rule:${r.id}` === box);
      if (rule && !q) return { rows: fitting(rule.when), next: null } satisfies MailPage;
      const list = mine().filter((m) => (q ? `${m.from.name} ${m.subject} ${m.text}`.toLowerCase().includes(q) : box === 'flagged' ? m.flagged && m.box !== 'trash' : m.box === box) && (!p['unread'] || m.unread));
      return { rows: rows(list), next: null } satisfies MailPage;
    }
    case 'mail.thread': {
      const m = held.find((x) => x.id === p['id']);
      if (!m) throw new Error('That email isn’t there any more. Something else may have moved it');
      const list = held.filter((x) => x.thread === m.thread && (x.box !== 'drafts' || x === m)).sort((a, b) => a.at.localeCompare(b.at));
      return { subject: list.at(-1)!.subject, messages: list.map((x) => ({ ...x, blocked: x.blocked && p['images'] !== true })) } satisfies MailThread;
    }
    case 'mail.read':
      held = held.map((m) => (ids.includes(m.id) ? { ...m, unread: p['read'] !== true } : m));
      return { ok: true };
    case 'mail.flag':
      held = held.map((m) => (ids.includes(m.id) ? { ...m, flagged: p['flagged'] === true } : m));
      soon();
      return { ok: true };
    case 'mail.move':
      held = held.map((m) => (ids.includes(m.id) ? { ...m, box: String(p['to']) } : m));
      soon();
      return { ids };
    case 'mail.send':
    case 'mail.draft': {
      const o = p['message'] as MailOutgoing;
      const to = people(o.to);
      if (method === 'mail.send' && to.length === 0) throw new Error('Who is it to? Add an email address');
      const about = held.find((m) => m.id === o.answers);
      if (o.draftId) held = held.filter((m) => m.id !== o.draftId);
      const box = method === 'mail.send' ? 'sent' : 'drafts';
      const made = mail(about?.thread ?? `new${n}`, box, DANA, to, o.subject, 0, o.text, { cc: people(o.cc), draft: box === 'drafts', at: new Date().toISOString() });
      held = [...held, made];
      soon();
      return method === 'mail.send' ? { ok: true, waits: false } : { id: made.id };
    }
    case 'mail.saveAttachment': {
      const name = held.find((m) => m.id === p['id'])?.attachments.find((f) => f.part === p['part'])?.name ?? 'Attachment';
      return { path: (demoFiles('files.add', { folder: String(p['dir'] ?? 'C:\\Users\\dan\\Downloads'), name, base64: samplePdf([name, '', 'A sample of a file from an email.']), done: true as unknown as string }) as { path: string }).path, name };
    }
    case 'mail.picture':
      return { type: 'image/svg+xml', base64: btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#111827"/><path d="M6 25V14h4v11zM13 25V9h4v16zM20 25v-8h4v8z" fill="#5b8def"/></svg>') };
    case 'mail.people':
      return { people: [PRIYA, at('Tom Okafor', 'tom@northwind.example'), SAM, at('Sam Okafor', 'sam.okafor@home.example'), MARCO, OAK] };
    case 'mail.write':
      return new Promise((done) =>
        setTimeout(() => done({ text: /offsite/i.test(String(p['subject'])) ? 'Hi Marco, yes, the offsite is still on Friday, January 15. Book your train for the morning; we start at 10:00.\n\nDan' : 'Hi, thanks for this. I’ll get back to you by Friday.\n\nDan' }), 900),
      );
    case 'mail.rules':
      return { rules, counts: Object.fromEntries(rules.map((r) => [r.id, fitting(r.when).length])) };
    case 'mail.ruleTry': {
      const list = fitting(p['when'] as MailRuleWhen);
      return { count: list.length, rows: list.slice(0, 3) };
    }
    case 'mail.ruleSave': {
      const r = p['rule'] as MailRuleInput;
      const had = rules.find((x) => x.id === r.id);
      n += 1;
      const rule: MailRule = { id: r.id ?? `rule_${n}`, name: had?.when === r.when ? had.name : MAIL_RULE_NAMES[r.when], when: r.when, botId: r.botId, botName: NAMES[r.botId] ?? 'An agent', then: r.then, on: r.on ?? had?.on ?? true };
      rules = had ? rules.map((x) => (x === had ? rule : x)) : [...rules, rule];
      const did = !had && p['now'] === true ? fitting(r.when).length : 0;
      soon();
      return { rules, counts: Object.fromEntries(rules.map((x) => [x.id, fitting(x.when).length])), id: rule.id, did };
    }
    case 'mail.ruleDelete':
      rules = rules.filter((r) => r.id !== p['id']);
      return { rules, counts: Object.fromEntries(rules.map((r) => [r.id, fitting(r.when).length])) };
    default:
      throw new Error(`No sample answer for ${method}`);
  }
}
