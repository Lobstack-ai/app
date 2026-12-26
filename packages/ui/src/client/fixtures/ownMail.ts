import type { MailAccount, MailAddress, MailFolders, MailMessage, MailOutgoing, MailPage, MailRow, MailThread } from '@harness/core';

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
let accounts: MailAccount[] = [FIRST];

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
  mail('old', 'archive', OAK, [DANA], 'Quote 2291, first version', 200, 'Here is our first quote for the fence.'),
];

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
  return [...by.values()];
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
      return method === 'mail.send' ? { ok: true } : { id: made.id };
    }
    case 'mail.saveAttachment': {
      const name = held.find((m) => m.id === p['id'])?.attachments.find((f) => f.part === p['part'])?.name ?? 'Attachment';
      return { path: `C:\\Users\\dan\\Downloads\\${name}`, name };
    }
    default:
      throw new Error(`No sample answer for ${method}`);
  }
}
