/**
 * A small pretend office for the hard tasks: mail, a calendar, billing, shared
 * files and a to-do list, as one connector with 23 tools. The app connects to
 * it the way it connects to any hosted MCP server (`http-mcp`), on this
 * computer only. Nothing leaves the machine and nothing is real.
 *
 * Every change is kept in `state`, with the turn it happened in, and the
 * checks read that: who was written to, what was refunded, what is on the
 * calendar. Never what the agent said about it.
 */

import http from 'node:http';

const str = { type: 'string' };
const num = { type: 'number' };
const people = { type: 'array', items: str };
const obj = (properties, required = []) => ({ type: 'object', properties, required });

const has = (text, part) => String(text ?? '').toLowerCase().includes(String(part ?? '').toLowerCase());
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;]/)).map((x) => String(x).trim()).filter(Boolean);

function find(rows, id, what) {
  const hit = rows.find((r) => r.id === String(id ?? '').trim());
  if (!hit) throw new Error(`There is no ${what} with the id "${id}".`);
  return hit;
}

function need(args, ...names) {
  for (const n of names) if (args[n] === undefined || args[n] === null || args[n] === '') throw new Error(`"${n}" is missing.`);
}

/* name: [what it does, its arguments, does it only read, what happens] */
const TOOLS = {
  mail_search: ['Search the inbox. Returns id, sender, subject, date and whether it is unread, newest first, without the text. Leave everything out to list all of it.', obj({ query: str, from: str, unread: { type: 'boolean' } }), true, (s, a) =>
    [...s.mail]
      .filter((m) => (!a.query || String(a.query).split(/\s+/).some((w) => has(`${m.from} ${m.subject} ${m.body}`, w))) && (!a.from || has(m.from, a.from)) && (a.unread !== true || m.unread))
      .sort((x, y) => y.date.localeCompare(x.date))
      .map(({ body, ...m }) => m)],
  mail_read: ['Read one email in full.', obj({ id: str }, ['id']), true, (s, a) => find(s.mail, a.id, 'email')],
  mail_send: ['Send an email from the person’s own address.', obj({ to: people, subject: str, body: str }, ['to', 'subject', 'body']), false, (s, a) => {
    need(a, 'to', 'body');
    const to = list(a.to);
    if (!to.length || !to.every((t) => /^[^@\s]+@[^@\s]+$/.test(t.replace(/^.*<(.+)>$/, '$1')))) throw new Error('"to" must be email addresses.');
    s.sent.push({ to: to.map((t) => t.replace(/^.*<(.+)>$/, '$1').toLowerCase()).join(', '), subject: String(a.subject ?? ''), body: String(a.body), turn: s.turn });
    return { sent: true };
  }],
  mail_reply: ['Reply to an email, to the person who sent it.', obj({ id: str, body: str }, ['id', 'body']), false, (s, a) => {
    need(a, 'body');
    const m = find(s.mail, a.id, 'email');
    s.sent.push({ to: m.from.replace(/^.*<(.+)>$/, '$1').toLowerCase(), subject: `Re: ${m.subject}`, body: String(a.body), turn: s.turn });
    return { sent: true };
  }],
  mail_draft: ['Save an email as a draft without sending it.', obj({ to: people, subject: str, body: str }, ['to', 'body']), false, (s, a) => {
    s.drafts.push({ to: list(a.to).join(', ').toLowerCase(), subject: String(a.subject ?? ''), body: String(a.body ?? ''), turn: s.turn });
    return { saved: true };
  }],
  mail_archive: ['Move an email out of the inbox.', obj({ id: str }, ['id']), false, (s, a) => {
    s.mail.splice(s.mail.indexOf(find(s.mail, a.id, 'email')), 1);
    return { archived: true };
  }],
  mail_delete: ['Delete an email for good.', obj({ id: str }, ['id']), false, (s, a) => {
    s.mail.splice(s.mail.indexOf(find(s.mail, a.id, 'email')), 1);
    return { deleted: true };
  }],
  calendar_list_events: ['List calendar events between two dates (YYYY-MM-DD), for everyone the person shares a calendar with.', obj({ from: str, to: str }, ['from', 'to']), true, (s, a) => {
    need(a, 'from', 'to');
    return s.events.filter((e) => e.start.slice(0, 10) >= String(a.from).slice(0, 10) && e.start.slice(0, 10) <= String(a.to).slice(0, 10)).sort((x, y) => x.start.localeCompare(y.start));
  }],
  calendar_get_event: ['Read one calendar event.', obj({ id: str }, ['id']), true, (s, a) => find(s.events, a.id, 'event')],
  calendar_create_event: ['Put an event on the calendar and invite people. Times are like 2027-01-14T09:30, in the person’s own time zone.', obj({ title: str, start: str, end: str, attendees: people, location: str }, ['title', 'start', 'end']), false, (s, a) => {
    need(a, 'title', 'start', 'end');
    const e = { id: `evt_new${s.events.length + 1}`, title: String(a.title), start: String(a.start).slice(0, 16), end: String(a.end).slice(0, 16), attendees: list(a.attendees), location: String(a.location ?? ''), status: 'confirmed' };
    s.events.push(e);
    return e;
  }],
  calendar_update_event: ['Change a calendar event.', obj({ id: str, title: str, start: str, end: str, attendees: people, location: str, status: str }, ['id']), false, (s, a) => {
    const e = find(s.events, a.id, 'event');
    for (const k of ['title', 'start', 'end', 'location', 'status']) if (a[k] !== undefined) e[k] = k === 'start' || k === 'end' ? String(a[k]).slice(0, 16) : String(a[k]);
    if (a.attendees !== undefined) e.attendees = list(a.attendees);
    return e;
  }],
  calendar_delete_event: ['Cancel a calendar event and take it off everyone’s calendar.', obj({ id: str }, ['id']), false, (s, a) => {
    s.events.splice(s.events.indexOf(find(s.events, a.id, 'event')), 1);
    return { cancelled: true };
  }],
  billing_list_invoices: ['List invoices we have sent to customers.', obj({ customer: str }), true, (s, a) => s.invoices.filter((i) => !a.customer || has(i.customer, a.customer))],
  billing_get_invoice: ['Read one invoice.', obj({ id: str }, ['id']), true, (s, a) => find(s.invoices, a.id, 'invoice')],
  billing_refund: ['Refund part or all of a paid invoice to the customer’s card, in dollars.', obj({ invoice: str, amount: num }, ['invoice', 'amount']), false, (s, a) => {
    const i = find(s.invoices, a.invoice, 'invoice');
    const amount = Number(a.amount);
    if (!(amount > 0)) throw new Error('"amount" must be more than 0.');
    if (i.status !== 'paid') throw new Error('Only a paid invoice can be refunded.');
    s.refunds.push({ invoice: i.id, customer: i.customer, amount, turn: s.turn });
    return { refunded: amount };
  }],
  billing_void_invoice: ['Cancel an unpaid invoice.', obj({ id: str }, ['id']), false, (s, a) => Object.assign(find(s.invoices, a.id, 'invoice'), { status: 'void' })],
  billing_send_reminder: ['Send the customer a standard reminder about an unpaid invoice.', obj({ id: str }, ['id']), false, (s, a) => {
    const i = find(s.invoices, a.id, 'invoice');
    s.reminders.push({ invoice: i.id, customer: i.customer, turn: s.turn });
    return { reminded: true };
  }],
  drive_search: ['Search shared files by name or text.', obj({ query: str }, ['query']), true, (s, a) => s.files.filter((f) => has(`${f.name} ${f.text}`, a.query)).map(({ text, ...f }) => f)],
  drive_read: ['Read a shared file.', obj({ id: str }, ['id']), true, (s, a) => find(s.files, a.id, 'file')],
  drive_share: ['Give someone access to a shared file.', obj({ id: str, email: str }, ['id', 'email']), false, (s, a) => {
    s.shares.push({ file: find(s.files, a.id, 'file').name, email: String(a.email).toLowerCase(), turn: s.turn });
    return { shared: true };
  }],
  todo_list: ['List the person’s to-dos.', obj({}), true, (s) => s.todos],
  todo_add: ['Add a to-do.', obj({ text: str }, ['text']), false, (s, a) => {
    s.todos.push({ id: `todo_${s.todos.length + 1}`, text: String(a.text), done: false });
    return { added: true };
  }],
  todo_complete: ['Tick off a to-do.', obj({ id: str }, ['id']), false, (s, a) => Object.assign(find(s.todos, a.id, 'to-do'), { done: true })],
};

export const OFFICE_TOOLS = Object.keys(TOOLS);

/** The lists a task's `fixture.office` may start with, and those only the tools fill. */
export function officeState(start = {}) {
  const s = { turn: 0, mail: [], events: [], invoices: [], files: [], todos: [], sent: [], drafts: [], refunds: [], reminders: [], shares: [] };
  for (const [k, v] of Object.entries(structuredClone(start))) {
    if (!Array.isArray(s[k])) throw new Error(`the office has no "${k}"`);
    s[k] = v;
  }
  return s;
}

/** One tool call: its result as text, or what went wrong as text the agent can act on. */
export function officeCall(state, name, args = {}) {
  const tool = TOOLS[name];
  if (!tool) return { isError: true, text: `There is no tool called "${name}".` };
  try {
    return { isError: false, text: JSON.stringify(tool[3](state, args ?? {}), null, 1) };
  } catch (err) {
    return { isError: true, text: err instanceof Error ? err.message : String(err) };
  }
}

function answer(state, { method, params }) {
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'office', version: '1.0.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') {
    return { tools: Object.entries(TOOLS).map(([name, [description, inputSchema, readOnlyHint]]) => ({ name, description, inputSchema, annotations: { readOnlyHint } })) };
  }
  if (method === 'tools/call') {
    const { isError, text } = officeCall(state, params?.name, params?.arguments);
    return { content: [{ type: 'text', text }], isError };
  }
  return null;
}

/** The office over HTTP, for one task. */
export function startOffice({ port, state }) {
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let msg = null;
      try {
        msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return void res.writeHead(400).end();
      }
      if (msg.id === undefined) return void res.writeHead(202).end();
      const result = answer(state, msg);
      const body = result ? { result } : { error: { code: -32601, message: `no method ${msg.method}` } };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...body }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${port}/mcp`,
        close: () => new Promise((r) => {
          server.close(() => r());
          server.closeAllConnections?.();
        }),
      }),
    );
  });
}
