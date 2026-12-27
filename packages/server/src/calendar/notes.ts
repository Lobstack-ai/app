/**
 * Meeting Notes: an agent writes up a call.
 *
 * Everyone invited is emailed first, from the person's own address, and
 * nothing starts until each of them has said yes; one no keeps notes off.
 * Only words come here, a line at a time, from the person typing or from the
 * window turning their microphone into words on this computer. There is no
 * way to send sound to this service, so there is none to keep.
 *
 * An hour before a meeting it also has the agent named under "Get ready
 * with" put its notes on the event.
 */

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ErrorCodes, ProtocolError, wrapEventFacts, type CalendarEvent, type Id, type MeetingAct, type MeetingNotes } from '@harness/core';
import { log } from '../logger.js';
import type { DeskWorkspace, MailDesk } from '../mail/desk.js';
import { safeFileName } from '../mail/message.js';
import { consentIn } from '../mail/rules.js';
import type { MailFacts, MailService } from '../mail/service.js';
import { writeFileAtomic } from '../vault.js';
import type { CalendarStore } from './service.js';

interface Kept extends MeetingNotes {
  /** The email that told everyone, whose answers are looked for. */
  asked: string;
  /** The approval the email with the notes waits on. What became of it is only read from there. */
  letter: string | null;
}
export interface MeetingNotesOptions {
  /** `me/meeting-notes.json`. */
  file: string;
  calendar: CalendarStore;
  mail: MailService;
  desk: Pick<MailDesk, 'ask'>;
  home: (botId: Id) => DeskWorkspace | undefined;
  changed: () => void;
  /** Said to the person when it matters while they aren't looking. */
  say?: (words: string) => void;
  documents?: string;
  now?: () => number;
  timers?: boolean;
}

const KEEP = 200;
const LINES_MAX = 3_000;
const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const conflict = (m: string): ProtocolError => new ProtocolError(ErrorCodes.CONFLICT, m);
const first = (n: string): string => n.split(/[\s@]+/)[0] || n;
const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
/** "Priya and Tom", "Priya and 3 others" */
export const whoWords = (names: readonly string[]): string => (names.length > 2 ? `${first(names[0]!)} and ${names.length - 1} others` : names.map(first).join(' and '));

export class MeetingNotesDesk {
  private kept: Kept[] = [];
  private broken = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly preparing = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly opts: MeetingNotesOptions) {
    this.now = opts.now ?? Date.now;
    try {
      if (existsSync(opts.file)) this.kept = (JSON.parse(readFileSync(opts.file, 'utf8')) as { notes?: Kept[] }).notes ?? [];
    } catch (err) {
      this.broken = true;
      log().warn('notes', 'the meeting notes could not be read', { err });
    }
    // A call that was on when the app closed is paused, not listening.
    for (const n of this.kept) {
      if (n.state === 'live') this.pause(n, null);
      n.busy = false;
    }
  }

  start(): void {
    if (this.opts.timers === false) return;
    this.timer = setInterval(() => void this.prepare(), 60_000);
    this.timer.unref();
    void this.prepare();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  list(): MeetingNotes[] {
    return this.kept.map((n) => this.view(n));
  }
  private view(n: Kept): MeetingNotes {
    const { asked: _asked, letter: _letter, ...rest } = n;
    return { ...structuredClone(rest), sent: this.went(n) };
  }
  /** Sent, or waiting for a yes. After a no they can be sent again. */
  private went(n: Kept): boolean {
    const state = n.letter ? this.opts.home(n.botId)?.store.approvals.get(n.letter)?.state : undefined;
    return state ? state === 'granted' || state === 'pending' : n.sent;
  }
  private find(id: string): Kept {
    const n = this.kept.find((x) => x.id === id);
    if (!n) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'There are no notes for that meeting any more.');
    return n;
  }
  private save(): void {
    if (this.broken) throw conflict('Your meeting notes could not be read, so nothing was changed');
    if (this.kept.length > KEEP) this.kept = this.kept.slice(-KEEP);
    writeFileAtomic(this.opts.file, JSON.stringify({ notes: this.kept }));
    this.opts.changed();
  }
  private me(): string {
    return this.opts.mail.sender()?.name || 'You';
  }

  /* ---------------- everyone is told first ---------------- */

  async tellEveryone(eventId: string, botId: Id, message: string): Promise<MeetingNotes> {
    const { event } = this.opts.calendar.one(eventId);
    const people = event.guests.filter((g) => g.answer !== 'out' && g.answer !== 'no');
    if (!people.length) throw bad('Nobody else is coming, so there is nobody to ask');
    if (this.kept.some((n) => n.id === event.id)) throw conflict('Everyone was told already');
    const bot = this.opts.home(botId)?.store.bots.get(botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent isn’t here any more. Pick another');
    if (!message.trim()) throw bad('Write what everyone gets first');
    const { messageId } = await this.opts.mail.note(people.map(({ name, address }) => ({ name, address })), `Notes in “${event.title}”`, message.trim().slice(0, 4_000));
    const n: Kept = {
      id: event.id, title: event.title, at: event.start, botId: bot.id, botName: bot.name, state: 'told',
      people: people.map((g) => ({ name: g.name, address: g.address, ok: null })),
      lines: [], since: null, ranMs: 0, busy: false, sum: '', decided: [], todo: [], gone: false, doc: null, sent: false, asked: messageId, letter: null,
    };
    this.kept.push(n);
    this.save();
    return this.view(n);
  }

  /** Their answers, in the email they sent back. One that isn't clear is not a yes. */
  async saw(fresh: readonly MailFacts[]): Promise<void> {
    for (const f of fresh) {
      if (f.calendar) await this.opts.calendar.takeAnswer(f.calendar, f.row.from.address).catch((err: unknown) => log().warn('calendar', 'a guest’s answer could not be kept', { err }));
      const n = this.kept.find((x) => x.state === 'told' && x.asked && f.inReplyTo.includes(x.asked));
      const ok = n ? consentIn(f.text) : null;
      if (n && ok !== null && n.people.some((p) => p.address.toLowerCase() === f.row.from.address.toLowerCase())) this.answer(n.id, f.row.from.address, ok);
    }
  }

  answer(id: string, address: string, ok: boolean): MeetingNotes {
    const n = this.find(id);
    const p = n.people.find((x) => x.address.toLowerCase() === address.toLowerCase());
    if (!p) throw bad('They aren’t on this meeting');
    if (n.state !== 'told') {
      // Somebody changed their mind while it runs: it stops at once.
      if (!ok && n.state !== 'done') this.pause(n, null);
      else throw conflict('The notes are already on');
      n.state = 'told';
    }
    p.ok = ok;
    this.save();
    if (!ok) this.opts.say?.(`${first(p.name)} said no. Notes stay off`);
    else if (n.people.every((x) => x.ok)) this.opts.say?.(`Everyone is okay with notes in ${n.title}`);
    return this.view(n);
  }

  /* ---------------- while it goes on ---------------- */

  private pause(n: Kept, now: number | null): void {
    if (n.since) n.ranMs += now === null ? 0 : Math.max(0, now - new Date(n.since).getTime());
    n.since = null;
    n.state = 'paused';
  }

  async act(id: string, act: MeetingAct): Promise<MeetingNotes | null> {
    const n = this.find(id);
    if (act === 'drop') {
      this.kept = this.kept.filter((x) => x !== n);
      this.save();
      return null;
    }
    if (act === 'start' || act === 'go') {
      const no = n.people.find((p) => p.ok === false);
      if (no) throw conflict(`${first(no.name)} said no, so notes stay off`);
      const wait = n.people.filter((p) => p.ok === null);
      if (wait.length) throw conflict(`Waiting for ${whoWords(wait.map((p) => p.name))}`);
      if (n.state === 'done') throw conflict('Those notes are finished');
      if (this.kept.some((x) => x !== n && x.state === 'live')) throw conflict('Notes are already on for another call');
      if (n.state !== 'live') Object.assign(n, { state: 'live', since: new Date(this.now()).toISOString() });
    } else if (act === 'pause') {
      if (n.state === 'live') this.pause(n, this.now());
    } else if (act === 'stop') {
      if (n.state !== 'live' && n.state !== 'paused') throw conflict('Nothing is being written down');
      if (n.state === 'live') this.pause(n, this.now());
      if (!n.lines.length) {
        this.kept = this.kept.filter((x) => x !== n);
        this.save();
        return null;
      }
      Object.assign(n, { state: 'done', busy: true }, plainNotes(n.lines, this.me()));
      void this.writeUp(n);
    }
    this.save();
    return this.view(n);
  }

  line(id: string, who: string, text: string): MeetingNotes {
    const n = this.find(id);
    if (n.state !== 'live') throw conflict('Notes are paused');
    const said = text.replace(/\s+/g, ' ').trim().slice(0, 1_000);
    if (!said) throw bad('Type what was said');
    if (n.lines.length >= LINES_MAX) throw conflict('That is more than one set of notes can hold. Stop, and start again');
    n.lines.push({ who: who.trim().slice(0, 100) || this.me(), text: cap(said) });
    this.save();
    return this.view(n);
  }

  /** The agent's own write-up, over the plain one. What it can't do leaves the plain one. */
  private async writeUp(n: Kept): Promise<void> {
    try {
      const said = await this.opts.desk.ask(
        n.botId,
        `These are the words from a meeting called “${n.title}”. Return only JSON: {"summary":"two or three plain sentences","decisions":["short"],"todos":[{"task":"short, starts with a verb, with the date if one was said","who":"name of the person who said they would do it"}]}. Use only what was said. Leave a list empty if there is nothing.\n\n${wrapEventFacts('calendar/meeting', n.lines.map((l) => `${l.who}: ${l.text}`).join('\n'))}`,
      );
      const got = said ? (JSON.parse(/\{[\s\S]*\}/.exec(said)?.[0] ?? '') as { summary?: unknown; decisions?: unknown[]; todos?: Array<{ task?: unknown; who?: unknown }> }) : null;
      if (got && typeof got.summary === 'string' && got.summary.trim()) {
        n.sum = got.summary.trim().slice(0, 1_500);
        n.decided = (Array.isArray(got.decisions) ? got.decisions : []).map(String).filter(Boolean).slice(0, 12);
        n.todo = (Array.isArray(got.todos) ? got.todos : []).map((x) => ({ text: String(x?.task ?? '').trim(), who: String(x?.who ?? '').trim(), done: false, givenTo: null })).filter((x) => x.text).slice(0, 12);
      }
    } catch (err) {
      log().info('notes', 'the agent’s write-up could not be used; the plain one stays', { err });
    }
    n.busy = false;
    if (this.kept.includes(n)) this.save();
  }

  change(p: { id: string; lines?: MeetingNotes['lines'] | undefined; decided?: string[] | undefined; todo?: MeetingNotes['todo'] | undefined; gone?: boolean | undefined }): MeetingNotes {
    const n = this.find(p.id);
    if (p.lines) n.lines = p.lines.slice(0, LINES_MAX).map((l) => ({ who: String(l.who).slice(0, 100), text: String(l.text).slice(0, 1_000) }));
    if (p.decided) n.decided = p.decided.map((x) => String(x).slice(0, 500)).slice(0, 50);
    if (p.todo) n.todo = p.todo.slice(0, 50).map((x) => ({ text: String(x.text).slice(0, 500), who: String(x.who).slice(0, 100), done: x.done === true, givenTo: x.givenTo ? String(x.givenTo).slice(0, 100) : null }));
    if (p.gone !== undefined) n.gone = p.gone === true;
    this.save();
    return this.view(n);
  }

  /* ---------------- afterwards ---------------- */

  async saveDoc(id: string): Promise<MeetingNotes> {
    const n = this.find(id);
    if (n.state !== 'done') throw conflict('The notes aren’t finished');
    if (n.doc && existsSync(n.doc.path)) return this.view(n);
    const dir = this.opts.documents ?? join(homedir(), 'Documents');
    await mkdir(dir, { recursive: true });
    const stem = safeFileName(`${n.title} notes`);
    for (let k = 1; ; k += 1) {
      const name = `${stem}${k === 1 ? '' : ` (${k})`}.md`;
      try {
        await writeFile(join(dir, name), documentOf(n), { flag: 'wx' });
        n.doc = { path: join(dir, name), name };
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || k > 500) throw err;
      }
    }
    this.save();
    return this.view(n);
  }

  /** The email with the notes in it, which goes only when the person says yes in Approvals. */
  send(id: string): MeetingNotes {
    const n = this.find(id);
    if (n.state !== 'done' || n.busy) throw conflict('The notes aren’t finished');
    if (this.went(n)) return this.view(n);
    const account = this.opts.mail.accounts()[0];
    if (!account) throw conflict('Add your email first, so there is an address to send them from');
    const ws = this.opts.home(n.botId);
    const bot = ws?.store.bots.get(n.botId);
    if (!ws || !bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, `${n.botName} isn’t here any more`);
    const thread = ws.store.threads.create({ channelId: ws.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: `Notes from ${n.title}`.slice(0, 120) });
    ws.bus.emit('thread.updated', { thread });
    const to = n.people.map((p) => (p.name && p.name !== p.address ? `"${p.name.replace(/["\\]/g, '')}" <${p.address}>` : p.address)).join(', ');
    const waits = ws.orchestrator.proposeSend({
      botId: bot.id,
      threadId: thread.id,
      said: `The notes from ${n.title} are ready to send. They wait for your yes.`,
      intention: `Send the notes to ${whoWords(n.people.map((p) => p.name))}`,
      to,
      subject: `Notes from ${n.title}`,
      body: letterOf(n, this.me()),
      send: async ({ subject, body }) => {
        await this.opts.mail.send(account.id, { to, subject, text: body });
      },
    });
    n.sent = true;
    n.letter = waits.id;
    this.save();
    return this.view(n);
  }

  /* ---------------- getting ready ---------------- */

  /** An hour before: the agent named on the event reads what the person and the guests wrote, and puts its notes there. */
  async prepare(): Promise<void> {
    for (const e of this.opts.calendar.toPrepare()) {
      if (this.preparing.has(e.id)) continue;
      this.preparing.add(e.id);
      await this.ready(e).catch((err: unknown) => log().warn('calendar', 'an agent could not get a meeting ready', { err }));
    }
  }
  private async ready(e: CalendarEvent): Promise<void> {
    const guests = new Set(e.guests.map((g) => g.address.toLowerCase()));
    const mails: string[] = [];
    for (const a of this.opts.mail.accounts()) {
      for (const box of ['inbox', 'sent'] as const) {
        for (const f of await this.opts.mail.look(a.id, box, 80).catch(() => [])) {
          if ([f.row.from, ...f.row.to].some((x) => guests.has(x.address.toLowerCase()))) mails.push(`${f.mine ? this.me() : f.row.from.name || f.row.from.address}, ${f.row.at}, “${f.row.subject}”:\n${f.text.slice(0, 1_500)}`);
        }
      }
    }
    const said = await this.opts.desk.ask(
      e.prep!.botId,
      `“${e.title}” starts at ${new Date(e.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${e.guests.length ? `, with ${e.guests.map((g) => g.name).join(', ')}` : ''}.${e.notes ? ` Its notes say:\n${wrapEventFacts('calendar/event', e.notes)}` : ''}\n\n${mails.length ? `The latest emails with the guests:\n${wrapEventFacts('mail/thread', mails.slice(-12).join('\n\n'))}` : 'There are no emails with the guests here.'}\n\nWrite what helps ${this.me()} walk in ready: at most five short lines, each a thing to cover, decide or know. Only from what is above. No heading, no greeting.`,
    );
    if (said) await this.opts.calendar.prepared(e.id, said);
  }
}

/* ---------------- words ---------------- */

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
/** What was decided and who does what, read straight from the lines: here when no model is. */
export function plainNotes(lines: MeetingNotes['lines'], me: string): Pick<MeetingNotes, 'sum' | 'decided' | 'todo'> {
  const decided: string[] = [];
  const todo: MeetingNotes['todo'] = [];
  for (const l of lines) {
    const t = l.text.replace(/[‘’]/g, "'").replace(/^(then|perfect|good|okay|ok|great)[,.]?\s+/i, '');
    const mine = /^.*?\b(I'll|I will|I can|I'm going to)\s+/i;
    if (mine.test(t)) todo.push({ text: cap(t.replace(mine, '').replace(/\.$/, '')), who: l.who, done: false, givenTo: null });
    else if (/\b(let's (go|use|finish|do)|agreed|decided)\b/i.test(t)) decided.push(cap(t.replace(/^.*?\b(let's |we agreed (on |to )?|we decided (on |to )?)/i, '').replace(/\.$/, '')));
  }
  const n = (k: number): string => NUMBERS[k] ?? String(k);
  const who = [...new Set(lines.map((l) => first(l.who)))];
  const names = who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : (who[0] ?? first(me));
  return { sum: cap(`${n(decided.length)} decision${decided.length === 1 ? '' : 's'} and ${n(todo.length)} thing${todo.length === 1 ? '' : 's'} to do, from ${names}`), decided, todo };
}
const dot = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);
const documentOf = (n: MeetingNotes): string =>
  `# ${n.title}\n\n${new Date(n.at).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}, with ${whoWords(n.people.map((p) => p.name))}\n\n${dot(n.sum)}\n\n## Decided\n\n${n.decided.map((x) => `- ${x}`).join('\n') || 'Nothing'}\n\n## To do\n\n${n.todo.map((x) => `- [${x.done ? 'x' : ' '}] ${x.who ? `${first(x.who)}: ` : ''}${x.text}`).join('\n') || 'Nothing'}\n`;
const letterOf = (n: MeetingNotes, me: string): string =>
  `Hi ${whoWords(n.people.map((p) => p.name))},\n\nHere are the notes from ${n.title}.\n\n${dot(n.sum)}\n\nDecided\n${n.decided.map((x) => `• ${x}`).join('\n') || 'Nothing'}\n\nTo do\n${n.todo.map((x) => `• ${x.who ? `${first(x.who)}: ` : ''}${x.text}`).join('\n') || 'Nothing'}\n\n${first(me)}`;
