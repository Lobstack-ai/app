/**
 * Jobs the person showed once (core shown.ts), done again by the service.
 *
 * The person did it themselves, in Mail and Files, and turned it on. So the
 * agent is given no mailbox and no folder: the service does these steps, on
 * emails and files that fit, and nothing else. It asks the first times, an
 * answer to somebody always asks, and what it did can be put back.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rename, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { ErrorCodes, ProtocolError, shownFits, shownName, shownNeeds, shownTitle, shownWhenWords, shownWords, wrapEventFacts, type Id, type ShownAsk, type ShownDone, type ShownJob, type ShownLine, type ShownStep, type ShownWhen } from '@harness/core';
import type { DeskWorkspace, MailDesk } from './mail/desk.js';
import type { MailFacts, MailService } from './mail/service.js';
import type { Orchestrator } from './orchestrator.js';
import { log } from './logger.js';
import { changeable } from './rpcFiles.js';
import { freeName, moveAnywhere, type Trash } from './trash.js';
import { writeFileAtomic } from './vault.js';

export interface ShownWorkspace extends Omit<DeskWorkspace, 'orchestrator'> {
  readonly orchestrator: Pick<Orchestrator, 'proposeSend' | 'proposeJob' | 'noteJob'>;
}
export interface ShownOptions {
  file: string;
  mail: MailService;
  desk: Pick<MailDesk, 'ask'>;
  trash: () => Trash | undefined;
  home: (botId: Id) => ShownWorkspace | undefined;
  paused: () => boolean;
  changed: () => void;
  /** It has been right often enough, and stops asking. */
  say: (words: string, jobId: string) => void;
  /** Tests look themselves. */
  everyMs?: number;
}
type Undo = { do: 'trash'; path: string } | { do: 'move'; from: string; to: string } | { do: 'mail'; id: string; to: 'inbox' | 'archive' } | { do: 'unflag'; id: string };
interface Kept extends ShownJob {
  seen: string[];
  undo: Record<string, Undo[]>;
  waits: Record<string, string[]>;
  threadId: string | null;
}
/** An email or a file that came. */
type Thing = { ref: string; name: string } & ({ mail: MailFacts; box: 'inbox' | 'archive' } | { path: string });

const WEEK = 7 * 86_400_000;
const LOOK = 120;
const JOBS_MAX = 30;
const LOG_MAX = 40;
const SEEN_MAX = 2_000;
/** A flood of email is not a flood of work. */
const AT_ONCE = 20;
const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const nameOf = (p: string): string => basename(p) || p;
const HALF = /\.(crdownload|part|partial|download|tmp)$|^~\$|^\./i;

export class ShownJobs {
  private jobs: Kept[] = [];
  private broken = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: ShownOptions) {
    try {
      if (existsSync(opts.file)) this.jobs = (JSON.parse(readFileSync(opts.file, 'utf8')) as { jobs: Kept[] }).jobs;
    } catch (err) {
      this.broken = true;
      log().warn('shown', 'the jobs you showed could not be read', { err });
    }
  }
  /** After a restart, what was waiting for a yes is asked again. */
  start(): void {
    void this.alone(async () => {
      for (const j of this.jobs) {
        for (const [id, refs] of Object.entries(j.waits)) {
          delete j.waits[id];
          j.log = j.log.filter((l) => l.id !== id);
          const things = (await this.things(j).catch(() => [])).filter((t) => refs.includes(t.ref));
          if (things.length && j.on) await this.ask(j, things);
        }
      }
    });
    this.timer = setInterval(() => void this.lookInFolders(), this.opts.everyMs ?? 15_000);
    this.timer.unref?.();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
  /** One piece of work at a time, so two arrivals never file the same email. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const next = this.busy.then(work);
    this.busy = next.catch((err: unknown) => log().warn('shown', 'a job you showed could not go on', { err }));
    return next;
  }
  private save(): void {
    if (this.broken) throw new ProtocolError(ErrorCodes.CONFLICT, 'The jobs you showed could not be read, so nothing was changed');
    for (const j of this.jobs) {
      j.log = j.log.slice(0, LOG_MAX);
      j.seen = j.seen.slice(-SEEN_MAX);
      for (const id of Object.keys(j.undo)) if (!j.log.some((l) => l.id === id)) delete j.undo[id];
    }
    writeFileAtomic(this.opts.file, `${JSON.stringify({ jobs: this.jobs }, null, 2)}\n`);
    this.opts.changed();
  }
  private job(id: string): Kept {
    const j = this.jobs.find((x) => x.id === id);
    if (!j) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That job isn’t there any more.');
    return j;
  }
  list(): ShownJob[] {
    return this.jobs.map(({ seen: _s, undo: _u, waits: _w, threadId: _t, ...j }) => structuredClone(j));
  }

  /* ---------------- what fits ---------------- */

  private check(raw: ShownAsk): ShownAsk {
    if (!this.opts.home(raw.botId)?.store.bots.get(raw.botId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent isn’t here any more. Pick another');
    if (!Array.isArray(raw.steps) || raw.steps.length === 0 || raw.steps.length > 12) throw bad('There are no steps to do.');
    if (!raw.mail === !raw.folder) throw bad('It starts with an email, or with a file in a folder.');
    const forMail = raw.mail !== null;
    if ((forMail ? ['word', 'att', 'from', 'one'] : ['pdf', 'any']).includes(raw.when) === false) throw bad('That isn’t something that can start it.');
    for (const s of raw.steps) {
      if (forMail ? s.k === 'move' : s.k !== 'move') throw bad('Those steps don’t go together.');
      if (s.k !== 'save' && s.k !== 'move') continue;
      if (typeof s.dir !== 'string' || !isAbsolute(s.dir)) throw bad('Which folder?');
      changeable(s.dir);
      /* It would find its own file again, for ever. */
      if (s.k === 'move' && s.dir === raw.folder) throw bad('That is the folder it comes from. Pick another');
    }
    if (raw.folder !== null && !isAbsolute(raw.folder)) throw bad('Which folder?');
    if (raw.mail) this.opts.mail.accounts().some((a) => a.id === raw.mail!.accountId) || this.gone();
    return { botId: raw.botId, mail: raw.mail, folder: raw.folder, when: raw.when, steps: raw.steps, ask: raw.steps.some((s) => s.k === 'reply') ? 99 : Math.max(0, Math.min(99, Math.round(Number(raw.ask) || 0))), not: (raw.not ?? []).map((x) => String(x).toLowerCase()) };
  }
  /** The person's own switches for this agent hold for this too. */
  private needs(j: ShownAsk): string | null {
    const bot = this.opts.home(j.botId)?.store.bots.get(j.botId);
    const n = bot ? shownNeeds(j, bot.access) : [];
    return bot && n.length ? `${bot.name} can’t ${n.map((x) => x.words).join(' or ')} yet. Allow it first` : null;
  }
  private may(j: ShownAsk): void {
    const no = this.needs(j);
    if (no) throw new ProtocolError(ErrorCodes.FORBIDDEN, no);
  }
  private gone(): never {
    throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That email account isn’t here any more.');
  }

  private async things(j: ShownAsk, facts?: MailFacts[]): Promise<Thing[]> {
    if (j.mail) {
      const { accountId } = j.mail;
      const of = (box: 'inbox' | 'archive', l: MailFacts[]): Thing[] =>
        l.filter((f) => shownFits(j, { from: f.row.from, subject: f.row.subject, files: f.files, mine: f.mine })).map((f) => ({ ref: f.messageId || f.row.id, name: f.row.subject || 'No subject', mail: f, box }));
      if (facts) return of('inbox', facts);
      const all = [...of('inbox', await this.opts.mail.look(accountId, 'inbox', LOOK)), ...of('archive', await this.opts.mail.look(accountId, 'archive', LOOK))];
      return all.filter((t) => 'mail' in t && Date.parse(t.mail.row.at) > Date.now() - WEEK);
    }
    const found = await readdir(j.folder!, { withFileTypes: true }).catch(() => []);
    return found.filter((e) => e.isFile() && !HALF.test(e.name) && (j.when === 'any' || /\.pdf$/i.test(e.name))).map((e) => ({ ref: join(j.folder!, e.name), name: e.name, path: join(j.folder!, e.name) }));
  }
  async counts(raw: ShownAsk): Promise<Partial<Record<ShownWhen, number>>> {
    const out: Partial<Record<ShownWhen, number>> = {};
    const whens: ShownWhen[] = raw.mail ? ['word', 'att', 'from', 'one'] : ['pdf', 'any'];
    for (const when of whens) out[when] = (await this.things({ ...raw, when, not: [] })).length;
    return out;
  }

  /* ---------------- one email or file, worked through ---------------- */

  private async plan(j: ShownAsk, t: Thing): Promise<ShownLine> {
    const line: ShownLine = { ref: t.ref, from: 'mail' in t ? t.mail.row.from.name || t.mail.row.from.address : null, address: 'mail' in t ? t.mail.row.from.address.toLowerCase() : null, name: t.name, out: [], bad: null };
    const say = (k: ShownStep['k'], words: string, idle = false): void => void line.out.push({ k, words, idle });
    for (const s of j.steps) {
      if (s.k === 'move') {
        say(s.k, `Goes to ${nameOf(s.dir)}`);
        continue;
      }
      if (!('mail' in t)) continue;
      if (s.k === 'save') {
        if (!t.mail.files.length) line.bad = 'No file attached';
        for (const f of t.mail.files) {
          const n = shownName(s, f, { from: t.mail.row.from, subject: t.mail.row.subject, at: t.mail.row.at });
          const has = await stat(join(s.dir, n)).then(() => true, () => false);
          say(s.k, has ? `${n} is already in ${nameOf(s.dir)}` : `${n} goes in ${nameOf(s.dir)}`, has);
        }
      } else if (s.k === 'archive') say(s.k, t.box === 'archive' ? 'Already in Archive' : 'Goes to Archive', t.box === 'archive');
      else if (s.k === 'trash') say(s.k, 'Goes to Trash');
      else if (s.k === 'flag') say(s.k, t.mail.row.flagged ? 'Already flagged' : 'Gets a flag', t.mail.row.flagged);
      else say(s.k, 'An answer is written, and waits for you');
    }
    return line;
  }
  async try(raw: ShownAsk): Promise<ShownLine[]> {
    const j = this.check(raw);
    const lines = await Promise.all((await this.things(j)).map((t) => this.plan(j, t)));
    const off = (l: ShownLine): number => (l.bad || l.out.every((o) => o.idle) ? 1 : 0);
    return lines.sort((a, b) => off(a) - off(b));
  }

  /** Do the steps. What can go back is noted as it happens, so a failure halfway can still be put back. */
  private async carryOut(j: ShownAsk, t: Thing, undo: Undo[]): Promise<void> {
    if (!('mail' in t)) {
      for (const s of j.steps) {
        if (s.k !== 'move') continue;
        await mkdir(s.dir, { recursive: true });
        const to = await freeName(s.dir, nameOf(t.path));
        await moveAnywhere(t.path, to);
        undo.push({ do: 'move', from: to, to: t.path });
      }
      return;
    }
    const { accountId } = j.mail!;
    let { id } = t.mail.row;
    /* The email moves last: until then its number is the one we know. */
    const last = (s: ShownStep): number => (s.k === 'archive' || s.k === 'trash' ? 1 : 0);
    for (const s of [...j.steps].sort((a, b) => last(a) - last(b))) {
      if (s.k === 'save') {
        await mkdir(s.dir, { recursive: true });
        const { messages } = await this.opts.mail.thread(accountId, id, false);
        const files = messages.find((m) => m.id === id)?.attachments ?? [];
        for (const f of files) {
          const want = shownName(s, f.name, { from: t.mail.row.from, subject: t.mail.row.subject, at: t.mail.row.at });
          if (await stat(join(s.dir, want)).then(() => true, () => false)) continue;
          const got = await this.opts.mail.saveAttachment(accountId, id, f.part, { dir: s.dir });
          undo.push({ do: 'trash', path: got.path });
          if (nameOf(got.path) === want) continue;
          const to = await freeName(dirname(got.path), want);
          await rename(got.path, to);
          undo[undo.length - 1] = { do: 'trash', path: to };
        }
      } else if (s.k === 'flag' && !t.mail.row.flagged) {
        await this.opts.mail.flag(accountId, [id], true);
        undo.push({ do: 'unflag', id });
      } else if ((s.k === 'archive' || s.k === 'trash') && t.box !== s.k) {
        const [now] = await this.opts.mail.move(accountId, [id], s.k);
        if (now) {
          /* A flag is taken off the email where it is now. */
          for (const u of undo) if (u.do === 'unflag') u.id = now;
          undo.push({ do: 'mail', id: now, to: t.box });
          id = now;
        }
      }
    }
  }

  private threadOf(j: ShownAsk & { threadId?: string | null }): { ws: ShownWorkspace; threadId: string } {
    const ws = this.opts.home(j.botId);
    const bot = ws?.store.bots.get(j.botId);
    if (!ws || !bot) throw new ProtocolError(ErrorCodes.CONFLICT, 'That agent’s company isn’t open.');
    if (j.threadId && ws.store.threads.get(j.threadId)) return { ws, threadId: j.threadId };
    const channel = ws.store.channels.dmFor(bot.id, bot.name);
    const thread = ws.store.threads.create({ channelId: channel.id, botId: bot.id, title: shownTitle(j).slice(0, 120) });
    ws.bus.emit('thread.updated', { thread });
    if ('threadId' in j) j.threadId = thread.id;
    return { ws, threadId: thread.id };
  }
  private did(j: ShownAsk, things: readonly Thing[]): string {
    const n = things.length;
    const first = things[0]!;
    if (!('mail' in first)) return `Moved ${n === 1 ? first.name : `${n} files`}`;
    const files = j.steps.some((s) => s.k === 'save') ? things.reduce((k, t) => k + ('mail' in t ? t.mail.files.length : 0), 0) : 0;
    const from = first.mail.row.from.name || first.mail.row.from.address;
    return `Filed ${n === 1 ? `the email from ${from}` : `${n} emails`}${files ? ` and saved ${files === 1 ? 'its file' : `${files} files`}` : ''}`;
  }

  /** Do it, and leave a receipt. */
  private async run(j: ShownAsk & { threadId?: string | null }, things: readonly Thing[], record: boolean): Promise<{ done: ShownDone; undo: Undo[] }> {
    const undo: Undo[] = [];
    const { ws, threadId } = this.threadOf(j);
    const lines = await Promise.all(things.map((t) => this.plan(j, t)));
    let state: ShownDone['state'] = 'done';
    let words = this.did(j, things);
    try {
      for (const t of things) {
        await this.carryOut(j, t, undo);
        if ('mail' in t && j.steps.some((s) => s.k === 'reply')) await this.answer(j, t, ws, threadId);
      }
    } catch (err) {
      state = 'failed';
      words = err instanceof Error ? err.message.replace(/\.$/, '') : String(err);
    }
    if (record || state === 'failed') {
      ws.orchestrator.noteJob({ botId: j.botId, threadId, prompt: shownWords(j), said: [state === 'failed' ? `I had to stop: ${words}.` : `${words}.`, '', ...lines.map((l) => `- ${l.from ? `${l.from}: ` : ''}${l.name}. ${l.out.map((o) => o.words).join('. ')}`)].join('\n'), error: state === 'failed' ? words : null });
    }
    return { done: { id: randomUUID(), at: new Date().toISOString(), state, words, threadId, back: undo.length > 0 }, undo };
  }

  private async answer(j: ShownAsk, t: Thing & { mail: MailFacts }, ws: ShownWorkspace, threadId: string): Promise<void> {
    const step = j.steps.find((s) => s.k === 'reply');
    if (step?.k !== 'reply') return;
    const { accountId } = j.mail!;
    const me = this.opts.mail.sender()?.name || 'the person you work for';
    const { row } = t.mail;
    const text = await this.opts.desk.ask(j.botId, `Write an answer for ${me} to check and send. They answered an email like this one before. Keep what their answer means, its length and its tone, and change only what is different here, like names and dates.\n\nTheir answer then:\n${step.text.slice(0, 6_000)}\n\nThe email to answer now:\n${wrapEventFacts('mail/shown', [`From: ${row.from.name} <${row.from.address}>`, `Subject: ${row.subject}`, '', t.mail.text].join('\n'))}\n\nWrite only the answer’s text.`);
    if (!text) throw new Error('It couldn’t write an answer just now');
    const to = row.from.name ? `"${row.from.name.replace(/["\\]/g, '')}" <${row.from.address}>` : row.from.address;
    ws.orchestrator.proposeSend({
      botId: j.botId,
      threadId,
      said: 'I wrote an answer like yours. It waits for your yes.',
      intention: `Answer ${row.from.name || row.from.address}`,
      to,
      subject: /^re:/i.test(row.subject) ? row.subject : `Re: ${row.subject}`,
      body: text,
      send: async ({ subject, body }) => {
        await this.opts.mail.send(accountId, { to, subject, text: body, answers: row.id }).catch(async (err: unknown) => {
          if (err instanceof ProtocolError && err.code === ErrorCodes.NOT_FOUND) return this.opts.mail.send(accountId, { to, subject, text: body });
          throw err;
        });
      },
    });
  }

  /* ---------------- the person ---------------- */

  /** "Do These Now", from the sheet. The person picked them, so nothing asks again. */
  now(raw: ShownAsk, refs: readonly string[]): Promise<{ done: ShownDone; lines: ShownLine[]; back: string | null }> {
    return this.alone(async () => {
      const j = this.check(raw);
      this.may(j);
      const things = (await this.things(j)).filter((t) => refs.includes(t.ref));
      if (!things.length) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'Those aren’t there any more.');
      const { done, undo } = await this.run(j, things, true);
      if (undo.length) this.once.set(done.id, { undo, accountId: j.mail?.accountId ?? null });
      return { done, lines: await this.try(raw), back: undo.length ? done.id : null };
    });
  }
  private readonly once = new Map<string, { undo: Undo[]; accountId: string | null }>();

  keep(raw: ShownAsk, id?: string): Promise<ShownJob> {
    return this.alone(async () => {
      const ask = this.check(raw);
      this.may(ask);
      const had = id ? this.job(id) : null;
      if (!had && this.jobs.length >= JOBS_MAX) throw new ProtocolError(ErrorCodes.CONFLICT, 'That is a lot of jobs. Delete one first.');
      /* What is there now was the person's to decide on the sheet. It starts with the next one. */
      const seen = (await this.things({ ...ask, not: [] })).map((t) => t.ref);
      const j: Kept = had ? Object.assign(had, ask) : { ...ask, id: randomUUID(), on: true, createdAt: new Date().toISOString(), log: [], seen: [], undo: {}, waits: {}, threadId: null };
      j.seen = [...new Set([...j.seen, ...seen])];
      if (!had) this.jobs.unshift(j);
      this.save();
      return this.list().find((x) => x.id === j.id)!;
    });
  }
  set(id: string, change: { on?: boolean | undefined; ask?: number | undefined }): Promise<ShownJob> {
    return this.alone(async () => {
      const j = this.job(id);
      if (change.ask !== undefined && !j.steps.some((s) => s.k === 'reply')) j.ask = Math.max(0, Math.min(99, Math.round(change.ask)));
      if (change.on !== undefined && change.on !== j.on) {
        j.on = change.on;
        /* What came while it was off stays the person's. */
        if (j.on) j.seen = [...new Set([...j.seen, ...(await this.things(j).catch(() => [])).map((t) => t.ref)])];
      }
      this.save();
      return this.list().find((x) => x.id === id)!;
    });
  }
  remove(id: string): void {
    this.job(id);
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.save();
  }
  /** Put back what one time did, newest step first. */
  back(doneId: string): Promise<{ failed: string | null }> {
    return this.alone(async () => {
      const j = this.jobs.find((x) => x.undo[doneId]);
      const kept = this.once.get(doneId);
      const undo = j?.undo[doneId] ?? kept?.undo;
      if (!undo) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'There is nothing left to put back.');
      const accountId = j?.mail?.accountId ?? kept?.accountId ?? '';
      let failed: string | null = null;
      while (undo.length) {
        const u = undo.at(-1)!;
        try {
          if (u.do === 'move') await moveAnywhere(u.from, await freeName(dirname(u.to), nameOf(u.to)));
          else if (u.do === 'trash') await this.opts.trash()?.put(u.path);
          else if (u.do === 'unflag') await this.opts.mail.flag(accountId, [u.id], false);
          else {
            const [now] = await this.opts.mail.move(accountId, [u.id], u.to);
            for (const x of undo) if (x.do === 'unflag' && now) x.id = now;
          }
        } catch (err) {
          failed = err instanceof Error ? err.message.replace(/\.$/, '') : String(err);
          break;
        }
        undo.pop();
      }
      if (!undo.length) this.once.delete(doneId);
      const line = j?.log.find((l) => l.id === doneId);
      if (j && line) {
        line.back = undo.length > 0;
        if (!undo.length) {
          line.state = 'back';
          delete j.undo[doneId];
          /* It is back where it was, and it stays there. */
        }
        this.save();
      }
      return { failed };
    });
  }

  /* ---------------- something came ---------------- */

  arrived(accountId: string, fresh: MailFacts[]): Promise<void> {
    return this.alone(async () => {
      for (const j of this.jobs) if (j.on && j.mail?.accountId === accountId) await this.take(j, await this.things(j, fresh));
    });
  }
  lookInFolders(): Promise<void> {
    if (!this.jobs.some((j) => j.on && j.folder)) return Promise.resolve();
    return this.alone(async () => {
      for (const j of this.jobs) {
        if (!j.on || !j.folder) continue;
        const now = await this.things(j);
        /* A file that left may come again under the same name. */
        const there = new Set(now.map((t) => t.ref));
        j.seen = j.seen.filter((r) => there.has(r));
        const whole: Thing[] = [];
        for (const t of now) if (!j.seen.includes(t.ref) && 'path' in t && (await stat(t.path).then((s) => s.size > 0 && Date.now() - s.mtimeMs > 2_000, () => false))) whole.push(t);
        await this.take(j, whole);
      }
    });
  }
  private async take(j: Kept, came: Thing[]): Promise<void> {
    if (this.opts.paused() || this.opts.home(j.botId)?.store.bots.get(j.botId)?.archived !== false || this.needs(j)) return;
    const fresh: Thing[] = [];
    for (const t of came.filter((x) => !j.seen.includes(x.ref)).slice(0, AT_ONCE)) {
      const l = await this.plan(j, t);
      if (!l.bad && !l.out.every((o) => o.idle)) fresh.push(t);
    }
    if (!fresh.length) return;
    j.seen.push(...fresh.map((t) => t.ref));
    this.save();
    if (j.ask > 0 && !j.steps.some((s) => s.k === 'reply')) return this.ask(j, fresh);
    await this.doIt(j, fresh, true);
  }
  private async doIt(j: Kept, things: Thing[], record: boolean): Promise<ShownDone> {
    const { done, undo } = await this.run(j, things, record);
    j.log.unshift(done);
    if (undo.length) j.undo[done.id] = undo;
    this.save();
    return done;
  }
  private async ask(j: Kept, things: Thing[]): Promise<void> {
    const { ws, threadId } = this.threadOf(j);
    const lines = await Promise.all(things.map((t) => this.plan(j, t)));
    const id = randomUUID();
    const one = things[0]!;
    const title = things.length === 1 ? ('mail' in one ? `${one.mail.row.from.name || one.mail.row.from.address}: ${one.name}` : one.name) : `${things.length} ${j.mail ? 'emails' : 'files'} to file`;
    j.waits[id] = things.map((t) => t.ref);
    j.log.unshift({ id, at: new Date().toISOString(), state: 'waiting', words: shownWords(j).replace(/^./, (c) => c.toUpperCase()), threadId, back: false });
    this.save();
    const over = (state: ShownDone['state']): void => {
      delete j.waits[id];
      const l = j.log.find((x) => x.id === id);
      if (l) l.state = state;
    };
    ws.orchestrator.proposeJob({
      mail: j.mail !== null,
      botId: j.botId,
      threadId,
      said: `${shownWhenWords(j.when, j).replace(/ (arrives|lands)/, (_, v: string) => (v === 'arrives' ? ' arrived' : ' landed'))}. Can I do the job you showed me?`,
      intention: title,
      detail: `${lines.map((l) => (lines.length > 1 ? `${l.from ? `${l.from}: ` : ''}${l.name}: ` : '') + l.out.map((o) => o.words).join('. ')).join('\n')}. You can put it back afterwards`,
      yes: () =>
        this.alone(async () => {
          this.may(j);
          /* It may have been filed by hand while it waited. */
          const still = (await this.things(j)).filter((t) => things.some((x) => x.ref === t.ref));
          if (!still.length) {
            over('no');
            this.save();
            throw new ProtocolError(ErrorCodes.NOT_FOUND, 'It isn’t there any more, so there is nothing to do.');
          }
          j.log = j.log.filter((l) => l.id !== id);
          delete j.waits[id];
          const done = await this.doIt(j, still, false);
          if (done.state === 'failed') throw new ProtocolError(ErrorCodes.CONFLICT, done.words);
          if (j.ask > 0 && j.ask < 9) {
            j.ask -= 1;
            this.save();
            if (j.ask === 0) this.opts.say(`${ws.store.bots.get(j.botId)?.name ?? 'It'} has done this right 3 times. It won’t ask any more`, j.id);
          }
        }),
      no: () => {
        over('no');
        this.save();
      },
    });
  }
}
