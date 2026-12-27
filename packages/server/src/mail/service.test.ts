import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MailAccountInput } from '@harness/core';
import { memoryVault, type SecretVault } from '../vault.js';
import { mailHandlers } from '../rpcMail.js';
import type { RpcDeps } from '../rpc.js';
import { MailService, addressesIn } from './service.js';
import { checkedServer, type ImapClient, type MailWire } from './wire.js';

/* A mail server in memory: enough IMAP for the service, and what a real one does about folders, numbers and moves. */
interface Msg {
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
}
class Server {
  boxes = new Map<string, { validity: number; next: number; list: Msg[]; use?: string }>();
  password = 'right-password';
  logins = 0;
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

class Client extends EventEmitter {
  usable = false;
  mailbox: unknown = false;
  private open = 'INBOX';
  constructor(private readonly s: Server, private readonly pass: string) {
    super();
  }
  private get b(): NonNullable<ReturnType<Server['boxes']['get']>> {
    return this.s.boxes.get(this.open)!;
  }
  async connect(): Promise<void> {
    this.s.logins += 1;
    if (this.pass !== this.s.password) throw Object.assign(new Error('NO'), { authenticationFailed: true });
    this.usable = true;
  }
  async logout(): Promise<void> { this.close(); }
  close(): void { this.usable = false; this.emit('close'); }
  async list() { return [...this.s.boxes].map(([path, b]) => ({ path, name: path, flags: new Set<string>(), specialUse: b.use })); }
  async status(path: string) { const l = this.s.boxes.get(path)!.list; return { messages: l.length, unseen: l.filter((m) => !m.flags.has('\\Seen')).length }; }
  async mailboxCreate(path: string) { this.s.box(path); return { path, created: true }; }
  async mailboxOpen(path: string) { this.open = path; }
  async getMailboxLock(path: string) { this.open = path; this.mailbox = { uidValidity: BigInt(this.b.validity) }; return { path, release: () => undefined }; }
  async search(q: { all?: boolean; seen?: boolean; flagged?: boolean; text?: string; header?: Record<string, string> }) {
    return this.b.list
      .filter((m) => (q.seen === undefined || m.flags.has('\\Seen') === q.seen) && (!q.flagged || m.flags.has('\\Flagged')) && (!q.text || `${m.subject} ${m.text}`.includes(q.text)))
      .filter((m) => Object.entries(q.header ?? {}).every(([k, v]) => (k === 'message-id' ? m.id : (m.refs ?? '')).includes(v)))
      .map((m) => m.uid);
  }
  private pick(r: string | number[]): Msg[] { const u = Array.isArray(r) ? r : String(r).split(',').map(Number); return this.b.list.filter((m) => u.includes(m.uid)); }
  async fetchAll(r: string | number[]) {
    return this.pick(r).map((m) => ({
      uid: m.uid, seq: m.uid, flags: m.flags, internalDate: m.at,
      envelope: { date: m.at, subject: m.subject, messageId: m.id, inReplyTo: m.refs?.split(' ').at(-1), from: [at(m.from)], to: [at(m.to)], replyTo: [at(m.from)] },
      headers: Buffer.from(m.refs ? `References: ${m.refs.split(' ').join('\r\n ')}\r\n` : ''),
      bodyStructure: m.file
        ? { type: 'multipart/mixed', childNodes: [{ part: '1', type: 'text/plain' }, { part: '2', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: m.file.name }, size: m.file.body.length }] }
        : { type: 'text/plain' },
      bodyParts: new Map([['1', Buffer.from(m.text)]]),
    }));
  }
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

const tls = (host: string, port: number) => ({ host, port, security: 'tls' as const });
const input: MailAccountInput = { kind: 'other', name: 'Dana Reyes', address: 'dana@example.com', password: 'right-password', imap: tls('imap.example.com', 993), smtp: tls('smtp.example.com', 465) };
let dir = '';
let server: Server;
let vault: SecretVault;
let mail: MailService;
let sent: Array<{ to: string[]; raw: string }>;
let wire: MailWire;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mail-'));
  server = new Server();
  vault = memoryVault();
  sent = [];
  wire = {
    imap: (_s, l) => new Client(server, l.password) as unknown as ImapClient,
    smtpCheck: async () => undefined,
    smtpSend: async (_s, _l, e, raw) => {
      if (e.to.includes('nobody@example.com')) throw Object.assign(new Error('550'), { responseCode: 550, rejected: ['nobody@example.com'] });
      sent.push({ to: e.to, raw: raw.toString() });
    },
  };
  mail = new MailService({ file: join(dir, 'mail.json'), vault, changed: () => undefined, wire, downloads: join(dir, 'Downloads'), watch: false });
});
afterEach(() => {
  mail.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('mail accounts', () => {
  it('are refused to anyone who is not at this computer, every method', async () => {
    const sam = { caller: { name: 'Sam', role: 'admin', kind: 'person' }, mail } as unknown as RpcDeps;
    for (const [name, handler] of Object.entries(mailHandlers)) {
      await expect((handler as (p: unknown, d: RpcDeps) => Promise<unknown>)({}, sam), name).rejects.toThrow(/someone else's computer/);
    }
  });

  it('keep the password in the vault and nowhere else', async () => {
    const a = await mail.add(input);
    expect(readFileSync(join(dir, 'mail.json'), 'utf8')).not.toContain('right-password');
    expect(JSON.stringify([a, mail.accounts()])).not.toContain('right-password');
    expect(await vault.get(`mail:${a.id}`)).toEqual({ password: 'right-password' });
    await mail.remove(a.id);
    expect(await vault.has(`mail:${a.id}`)).toBe(false);
  });

  it('are not kept when the password is wrong, and say Outlook takes none', async () => {
    await expect(mail.add({ ...input, password: 'wrong-password' })).rejects.toThrow('The mail server didn’t take that password');
    expect(mail.accounts()).toEqual([]);
    expect(existsSync(join(dir, 'mail.json'))).toBe(false);
    server.logins = 0;
    await expect(mail.add({ ...input, address: 'dana@hotmail.com' })).rejects.toThrow(/Microsoft/);
    expect(server.logins).toBe(0);
  });

  it('never send a password in the clear to another computer', () => {
    expect(() => checkedServer({ host: 'mail.example.com', port: 143, security: 'none' }, 'incoming')).toThrow(/without encryption/);
    expect(checkedServer({ host: '127.0.0.1', port: 1143, security: 'none' }, 'incoming').security).toBe('none');
    expect(checkedServer({ host: 'mail.example.com', port: 143, security: 'nonsense' as 'tls' }, 'incoming').security).toBe('tls');
  });

  it('stop knocking once a password is refused, until there is a new one', async () => {
    const a = await mail.add(input);
    server.password = 'changed-password';
    await expect(mail.folders(a.id)).rejects.toThrow(/didn’t take/);
    const n = server.logins;
    await expect(mail.folders(a.id)).rejects.toThrow(/didn’t take/);
    expect(server.logins).toBe(n);
    expect(mail.accounts()[0]!.state).toBe('password');
    expect((await mail.password(a.id, 'changed-password')).state).toBe('on');
    expect((await mail.folders(a.id)).unread).toBe(0);
  });
});

describe('reading mail', () => {
  it('lists conversations newest first, a page at a time', async () => {
    const a = await mail.add(input);
    for (let i = 1; i <= 45; i += 1) server.put('INBOX', { id: `<m${i}@x>`, subject: `Number ${i}`, ...(i === 45 ? { refs: '<m44@x>' } : {}) });
    const one = await mail.list({ accountId: a.id, box: 'inbox' });
    expect(one.rows[0]).toMatchObject({ subject: 'Number 45', unread: true, preview: 'Hi' });
    expect(one.rows[0]!.ids).toHaveLength(2);
    const two = await mail.list({ accountId: a.id, box: 'inbox', before: one.next! });
    expect(two.rows.map((r) => r.subject)).toEqual(['Number 5', 'Number 4', 'Number 3', 'Number 2', 'Number 1']);
    expect(two.next).toBeNull();
  });

  it('puts the person’s own answers in the conversation, and leaves out drafts', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>' });
    server.put('Sent', { id: '<b@x>', refs: '<a@x>', from: 'dana@example.com', text: 'My answer', at: new Date(Date.UTC(2026, 11, 2)) });
    server.put('INBOX', { id: '<c@x>', refs: '<a@x> <b@x>', text: 'And theirs', at: new Date(Date.UTC(2026, 11, 3)) });
    const { rows } = await mail.list({ accountId: a.id, box: 'inbox' });
    const got = await mail.thread(a.id, rows[0]!.id, false);
    expect(got.messages.map((m) => [m.mine, m.text])).toEqual([[false, 'Hi'], [true, 'My answer'], [false, 'And theirs']]);
  });

  it('will not act on a number the server has given to another email', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>' });
    const { rows } = await mail.list({ accountId: a.id, box: 'inbox' });
    server.boxes.get('INBOX')!.validity = 8;
    await expect(mail.move(a.id, rows[0]!.ids, 'trash')).rejects.toThrow(/isn’t there any more/);
    expect(server.boxes.get('INBOX')!.list).toHaveLength(1);
  });

  it('moves to Archive and Trash, making them when they are missing, and back again', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>' });
    const { rows } = await mail.list({ accountId: a.id, box: 'inbox' });
    const there = await mail.move(a.id, rows[0]!.ids, 'archive');
    expect(there).toEqual(['1.7.Archive']);
    expect((await mail.list({ accountId: a.id, box: 'inbox' })).rows).toEqual([]);
    await mail.move(a.id, there, 'inbox');
    expect((await mail.list({ accountId: a.id, box: 'inbox' })).rows).toHaveLength(1);
    await expect(mail.move(a.id, there, 'INBOX/../x')).rejects.toThrow(/Inbox, Archive or Trash/);
  });

  it('saves an attachment into Downloads under a safe name, over nothing', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>', file: { name: '../evil.pdf', body: 'pdf!' } });
    const { rows } = await mail.list({ accountId: a.id, box: 'inbox' });
    const one = await mail.saveAttachment(a.id, rows[0]!.id, '2');
    const two = await mail.saveAttachment(a.id, rows[0]!.id, '2');
    expect([one.name, two.name]).toEqual(['_evil.pdf', '_evil (2).pdf']);
    expect(readdirSync(join(dir, 'Downloads')).sort()).toEqual(['_evil (2).pdf', '_evil.pdf']);
    expect(readFileSync(one.path, 'utf8')).toBe('pdf!');
    await expect(mail.saveAttachment(a.id, rows[0]!.id, '9')).rejects.toThrow(/isn’t in the email/);
  });
});

describe('writing mail', () => {
  it('sends an answer into its conversation, keeps a copy, and drops the draft', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>' });
    const { rows } = await mail.list({ accountId: a.id, box: 'inbox' });
    const draft = await mail.draft(a.id, { to: 'pri', subject: 'Re: Hello', text: 'half' });
    expect(server.boxes.get('Drafts')!.list).toHaveLength(1);
    await mail.send(a.id, { to: 'Priya <priya@acme.example>', bcc: 'boss@example.com', subject: 'Re: Hello\r\nBcc: x@evil.example', text: 'Yes', answers: rows[0]!.id, draftId: draft! });
    expect(sent[0]!.to).toEqual(['priya@acme.example', 'boss@example.com']);
    expect(sent[0]!.raw).toMatch(/In-Reply-To: <a@x>/);
    expect(sent[0]!.raw).not.toMatch(/^Bcc:/im);
    expect(server.boxes.get('Sent')!.list).toHaveLength(1);
    expect(server.boxes.get('Drafts')!.list).toHaveLength(0);
    expect(server.boxes.get('INBOX')!.list[0]!.flags.has('\\Answered')).toBe(true);
  });

  it('says plainly when nothing was sent', async () => {
    const a = await mail.add(input);
    await expect(mail.send(a.id, { to: '', subject: 'x', text: 'x' })).rejects.toThrow(/Who is it to/);
    await expect(mail.send(a.id, { to: 'priya', subject: 'x', text: 'x' })).rejects.toThrow('“priya” in To isn’t an email address');
    await expect(mail.send(a.id, { to: 'nobody@example.com', subject: 'x', text: 'x' })).rejects.toThrow('smtp.example.com won’t deliver to nobody@example.com. Nothing was sent');
    expect(server.boxes.get('Sent')!.list).toHaveLength(0);
  });

  it('reads who it is to the way people type it', () => {
    expect(addressesIn('"Nair, Priya" <priya@acme.example>, tom@acme.example', 'To')).toEqual([{ name: 'Nair, Priya', address: 'priya@acme.example' }, { name: '', address: 'tom@acme.example' }]);
  });
});
