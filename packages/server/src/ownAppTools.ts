/**
 * The person's own Mail and Calendar, for an agent they let in (LobstackOS,
 * Agents › Access; core agentAccess.ts).
 *
 * Off for every agent until the person turns it on, and only in a run the
 * computer's owner started: a teammate on a shared server never reads the
 * owner's mail through an agent. There is no tool here that sends, invites or
 * deletes. An agent drafts, and the person presses Send.
 *
 * What a message says is somebody else's words: the results are marked as
 * outside content (core review.ts, taint.ts), so a turn that read one asks
 * before it sends, posts or pays.
 */
import type { AgentAccess, CalendarEventInput, LocalToolSpec } from '@harness/core';
import { toolAllowed } from '@harness/core';
import type { CalendarStore } from './calendar/service.js';
import type { MailService } from './mail/service.js';

export interface OwnApps {
  mail?: Pick<MailService, 'accounts' | 'list' | 'thread' | 'draft' | 'move'> | null;
  calendar?: Pick<CalendarStore, 'list' | 'events' | 'saveEvent'> | null;
  zone: () => string;
}

const text = (v: unknown, max = 20_000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const person = (a: { name: string; address: string }): string => (a.name ? `${a.name} <${a.address}>` : a.address);
const DAY = 86_400_000;

export function buildOwnAppTools(apps: OwnApps, access: () => Readonly<AgentAccess>): LocalToolSpec[] {
  const out: LocalToolSpec[] = [];
  const { mail, calendar } = apps;
  const account = (id: unknown): string => {
    const all = mail!.accounts();
    const found = typeof id === 'string' && id ? all.find((a) => a.id === id || a.address === id) : all[0];
    if (!found) throw new Error(all.length === 0 ? 'No email account is set up in Mail.' : `No account called ${String(id)}. There is: ${all.map((a) => a.address).join(', ')}`);
    return found.id;
  };
  const tell = (value: unknown): string => JSON.stringify(value, null, 1);
  /** The person can change what an agent may use while it works. */
  const tool = (t: Omit<LocalToolSpec, 'handler'> & { handler: (args: Record<string, unknown>) => Promise<string> }): void => {
    if (!toolAllowed(access(), t.name)) return;
    out.push({
      ...t,
      handler: async (args) => {
        if (!toolAllowed(access(), t.name)) return 'The person took this access away.';
        try {
          return await t.handler((args ?? {}) as Record<string, unknown>);
        } catch (err) {
          return `That didn’t work: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    });
  };

  if (mail) {
    tool({
      name: 'read_my_mail',
      description: 'The person’s own email: a page of conversations from one folder, or a search of all of it. Read one with read_my_email.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: {
          account: { type: 'string', description: 'An address or account id. The first account when left out.' },
          folder: { type: 'string', enum: ['inbox', 'archive', 'sent', 'drafts'], description: 'inbox when left out' },
          search: { type: 'string', description: 'Words to find' },
          unread: { type: 'boolean' },
          before: { type: 'string', description: 'The `next` of the page before' },
        },
      },
      handler: async (a) => {
        const folder = ['inbox', 'archive', 'sent', 'drafts'].includes(String(a.folder)) ? String(a.folder) : 'inbox';
        const page = await mail.list({ accountId: account(a.account), box: folder, ...(a.unread === true ? { unread: true } : {}), ...(text(a.search, 200) ? { query: text(a.search, 200) } : {}), ...(text(a.before, 200) ? { before: text(a.before, 200) } : {}) });
        return tell({ messages: page.rows.map((r) => ({ id: r.id, from: person(r.from), subject: r.subject, at: r.at, unread: r.unread, preview: r.preview, attachments: r.attachments })), next: page.next });
      },
    });
    tool({
      name: 'read_my_email',
      description: 'One conversation in the person’s own email, oldest message first.',
      readOnly: true,
      parameters: { type: 'object', properties: { id: { type: 'string' }, account: { type: 'string' } }, required: ['id'] },
      handler: async (a) => {
        const t = await mail.thread(account(a.account), text(a.id, 500), false);
        return tell({ subject: t.subject, messages: t.messages.map((m) => ({ id: m.id, from: person(m.from), to: m.to.map(person), at: m.at, text: m.text.slice(0, 20_000), attachments: m.attachments.map((x) => x.name) })) });
      },
    });
    tool({
      name: 'save_mail_draft',
      description: 'Save a draft in the person’s own email for them to check and send. This never sends anything.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: { to: { type: 'string' }, subject: { type: 'string' }, text: { type: 'string' }, answers: { type: 'string', description: 'The id of the message this answers' }, account: { type: 'string' } },
        required: ['to', 'subject', 'text'],
      },
      handler: async (a) => {
        await mail.draft(account(a.account), { to: text(a.to, 2000), subject: text(a.subject, 500), text: text(a.text, 100_000), ...(text(a.answers, 500) ? { answers: text(a.answers, 500) } : {}) });
        return 'Saved in Drafts. The person sends it.';
      },
    });
    tool({
      name: 'move_my_mail',
      description: 'File conversations in the person’s own email: to the archive, or back to the inbox. It can’t delete.',
      readOnly: false,
      parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, to: { type: 'string', enum: ['archive', 'inbox'] }, account: { type: 'string' } }, required: ['ids', 'to'] },
      handler: async (a) => {
        const to = a.to === 'inbox' ? 'inbox' : 'archive';
        const ids = (Array.isArray(a.ids) ? a.ids : []).filter((x): x is string => typeof x === 'string').slice(0, 100);
        await mail.move(account(a.account), ids, to);
        return `Moved ${ids.length} to the ${to}.`;
      },
    });
  }

  if (calendar) {
    tool({
      name: 'read_my_calendar',
      description: 'What is on the person’s own calendars between two days.',
      readOnly: true,
      parameters: { type: 'object', properties: { from: { type: 'string', description: 'A day, like 2026-12-26. Today when left out.' }, days: { type: 'number', description: '7 when left out, 62 at most' } } },
      handler: async (a) => {
        const from = text(a.from, 40) ? new Date(text(a.from, 40)) : new Date(new Date().setHours(0, 0, 0, 0));
        if (Number.isNaN(from.getTime())) throw new Error('That day could not be read.');
        const days = Math.min(62, Math.max(1, Number(a.days) || 7));
        const events = await calendar.events(from.toISOString(), new Date(from.getTime() + days * DAY).toISOString());
        const names = new Map(calendar.list().calendars.map((c) => [c.id, c.name]));
        return tell({ zone: apps.zone(), events: events.map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay, place: e.place, notes: e.notes.slice(0, 2000), guests: e.guests.length, calendar: names.get(e.calendarId) ?? '' })) });
      },
    });
    tool({
      name: 'save_calendar_event',
      description: 'Put a new event on the person’s own calendar. It invites nobody. To change or remove one, ask the person.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          start: { type: 'string', description: 'Where the person is, like 2026-12-26T09:00, or a day for all day' },
          end: { type: 'string' },
          place: { type: 'string' },
          notes: { type: 'string' },
        },
        required: ['title', 'start', 'end'],
      },
      handler: async (a) => {
        const into = calendar.list().calendars.find((c) => !c.readOnly);
        if (!into) throw new Error('There is no calendar it can write to.');
        const start = text(a.start, 40);
        const event: CalendarEventInput = { calendarId: into.id, title: text(a.title, 300), allDay: /^\d{4}-\d\d-\d\d$/.test(start), start, end: text(a.end, 40), zone: apps.zone(), place: text(a.place, 500), notes: text(a.notes, 5000), remind: null };
        await calendar.saveEvent(event);
        return `Added to ${into.name}.`;
      },
    });
  }
  return out;
}
