import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type { ImapClient, MailWire } from './wire.js';

/** A mail server in memory, for tests: enough IMAP for the service, and what a real one does about folders, numbers and moves. */
export interface Msg {
  uid: number;
  flags: Set<string>;
  id: string;
  refs?: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  at: Date;
  file?: { name: string; body: string };
  raw?: string;
  /** Sent to a list. */
  news?: boolean;
  calendar?: string;
}
export class FakeMail {
  boxes = new Map<string, { validity: number; next: number; list: Msg[]; use?: string }>();
  password = 'right-password';
  logins = 0;
  /** The internet is gone: nobody answers. */
  away = false;
  constructor() {
    this.box('INBOX');
    this.box('Sent', '\\Sent');
    this.box('Drafts', '\\Drafts');
  }
  box(path: string, use?: string): void {
    this.boxes.set(path, { validity: 7, next: 1, list: [], ...(use ? { use } : {}) });
  }
  put(path: string, m: Partial<Msg> & { id: string }): number {
    const b = this.boxes.get(path)!;
    b.list.push({ from: 'priya@acme.example', to: 'dana@example.com', subject: 'Hello', text: 'Hi', at: new Date(Date.UTC(2026, 11, 1, b.next)), flags: new Set(), ...m, uid: b.next } as Msg);
    return b.next++;
  }
}
const at = (s: string): { address: string } => ({ address: s });

export class FakeClient extends EventEmitter {
  usable = false;
  mailbox: unknown = false;
  private open = 'INBOX';
  /** An open folder is shown as it was when opened, as real servers do, until a NOOP. */
  private upTo = 0;
  constructor(private readonly s: FakeMail, private readonly pass: string) {
    super();
  }
  private get b(): NonNullable<ReturnType<FakeMail['boxes']['get']>> {
    return this.s.boxes.get(this.open)!;
  }
  async connect(): Promise<void> {
    if (this.s.away) throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    this.s.logins += 1;
    if (this.pass !== this.s.password) throw Object.assign(new Error('NO'), { authenticationFailed: true });
    this.usable = true;
  }
  async logout(): Promise<void> { this.close(); }
  close(): void { this.usable = false; this.emit('close'); }
  async list() { return [...this.s.boxes].map(([path, b]) => ({ path, name: path, flags: new Set<string>(), specialUse: b.use ?? ({ Archive: '\\Archive', Trash: '\\Trash' } as Record<string, string>)[path] })); }
  async status(path: string) { const l = this.s.boxes.get(path)!.list; return { messages: l.length, unseen: l.filter((m) => !m.flags.has('\\Seen')).length }; }
  async mailboxCreate(path: string) { this.s.box(path); return { path, created: true }; }
  async mailboxOpen(path: string) { this.open = path; }
  async getMailboxLock(path: string) { if (!this.mailbox || this.open !== path) this.upTo = this.s.boxes.get(path)!.next; this.open = path; this.mailbox = { path, uidValidity: BigInt(this.b.validity) }; return { path, release: () => undefined }; }
  async search(q: { all?: boolean; seen?: boolean; flagged?: boolean; text?: string; header?: Record<string, string>; from?: string; to?: string }) {
    return this.b.list
      .filter((m) => m.uid < this.upTo)
      .filter((m) => (q.seen === undefined || m.flags.has('\\Seen') === q.seen) && (!q.flagged || m.flags.has('\\Flagged')) && (!q.text || `${m.subject} ${m.text}`.includes(q.text)) && (!q.from || m.from.includes(q.from)) && (!q.to || m.to.includes(q.to)))
      .filter((m) => Object.entries(q.header ?? {}).every(([k, v]) => (k === 'message-id' ? m.id : (m.refs ?? '')).includes(v)))
      .map((m) => m.uid);
  }
  private pick(r: string | number[]): Msg[] { const u = Array.isArray(r) ? r : String(r).split(',').map(Number); return this.b.list.filter((m) => u.includes(m.uid)); }
  async fetchAll(r: string | number[]) {
    return this.pick(r).map((m) => ({
      uid: m.uid, seq: m.uid, flags: m.flags, internalDate: m.at,
      envelope: { date: m.at, subject: m.subject, messageId: m.id, inReplyTo: m.refs?.split(' ').at(-1), from: [at(m.from)], to: [at(m.to)], replyTo: [at(m.from)] },
      headers: Buffer.from(`${m.refs ? `References: ${m.refs.split(' ').join('\r\n ')}\r\n` : ''}${m.news ? 'List-Unsubscribe: <https://x>\r\n' : ''}`),
      bodyStructure: m.file
        ? { type: 'multipart/mixed', childNodes: [{ part: '1', type: 'text/plain' }, { part: '2', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: m.file.name }, size: m.file.body.length }] }
        : m.calendar
          ? { type: 'multipart/alternative', childNodes: [{ part: '1', type: 'text/plain' }, { part: '2', type: 'text/calendar' }] }
          : { type: 'text/plain' },
      bodyParts: new Map([['1', Buffer.from(m.text)], ...(m.calendar ? [['2', Buffer.from(m.calendar)] as [string, Buffer]] : [])]),
    }));
  }
  async noop() { this.upTo = this.b.next; }
  async fetchOne(r: string) { return (await this.fetchAll(r))[0] ?? false; }
  async download(r: string) { return { meta: {}, content: Readable.from([Buffer.from(this.pick(r)[0]!.file!.body)]) }; }
  async append(path: string, raw: Buffer, flags: string[]) {
    const text = raw.toString();
    const h = (n: string): string => new RegExp(`^${n}: (.*)$`, 'im').exec(text.replace(/\r\n[ \t]+/g, ' '))?.[1]?.trim() ?? '';
    const uid = this.s.put(path, { id: h('Message-ID'), refs: h('References'), from: 'dana@example.com', to: h('To'), subject: h('Subject'), text: text.split('\r\n\r\n').slice(1).join('\n'), flags: new Set(flags), raw: text, at: new Date() });
    return { path, uid, uidValidity: BigInt(7) };
  }
  async messageFlagsAdd(r: number[], f: string[]) { for (const m of this.pick(r)) f.forEach((x) => m.flags.add(x)); return true; }
  async messageFlagsRemove(r: number[], f: string[]) { for (const m of this.pick(r)) f.forEach((x) => m.flags.delete(x)); return true; }
  async messageDelete(r: number[]) { const gone = this.pick(r); this.b.list = this.b.list.filter((m) => !gone.includes(m)); return true; }
  async messageMove(r: number[], to: string) {
    const uidMap = new Map<number, number>();
    for (const m of this.pick(r)) uidMap.set(m.uid, this.s.put(to, m));
    await this.messageDelete(r);
    return { path: this.open, destination: to, uidValidity: BigInt(7), uidMap };
  }
}

/** The way to it, and everything sent through it. */
export function fakeWire(server: FakeMail, sent: Array<{ to: string[]; raw: string }>): MailWire {
  return {
    imap: (_s, l) => new FakeClient(server, l.password) as unknown as ImapClient,
    smtpCheck: async () => undefined,
    smtpSend: async (_s, _l, e, raw) => {
      if (server.away) throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'EDNS', errno: -3008 });
      if (e.to.includes('nobody@example.com')) throw Object.assign(new Error('550'), { responseCode: 550, rejected: ['nobody@example.com'] });
      sent.push({ to: e.to, raw: raw.toString() });
    },
  };
}
