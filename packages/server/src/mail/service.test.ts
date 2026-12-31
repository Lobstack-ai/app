import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MailAccountInput } from '@harness/core';
import { memoryVault, type SecretVault } from '../vault.js';
import { mailHandlers } from '../rpcMail.js';
import type { RpcDeps } from '../rpc.js';
import { MailService, addressesIn } from './service.js';
import { FakeMail, fakeWire } from './fakeMail.js';
import { checkedServer, type MailWire } from './wire.js';

const tls = (host: string, port: number) => ({ host, port, security: 'tls' as const });
const input: MailAccountInput = { kind: 'other', name: 'Dana Reyes', address: 'dana@example.com', password: 'right-password', imap: tls('imap.example.com', 993), smtp: tls('smtp.example.com', 465) };
let dir = '';
let server: FakeMail;
let vault: SecretVault;
let mail: MailService;
let sent: Array<{ to: string[]; raw: string }>;
let wire: MailWire;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mail-'));
  server = new FakeMail();
  vault = memoryVault();
  sent = [];
  wire = fakeWire(server, sent);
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
    await expect(mail.add({ ...input, password: 'wrong-password' })).rejects.toThrow('didn’t take that password. Many providers want an app password');
    expect(mail.accounts()).toEqual([]);
    expect(existsSync(join(dir, 'mail.json'))).toBe(false);
    server.logins = 0;
    await expect(mail.add({ ...input, address: 'dana@hotmail.com' })).rejects.toThrow(/Microsoft/);
    expect(server.logins).toBe(0);
  });

  it('know Private Email by its servers, and say which of its two passwords to use', async () => {
    const servers = { imap: tls('mail.privateemail.com', 993), smtp: tls('mail.privateemail.com', 465) };
    await expect(mail.add({ ...input, ...servers, password: 'wrong-password' })).rejects.toThrow(/an App Password for every other app/);
    expect(await mail.add({ ...input, ...servers })).toMatchObject({ kind: 'privateemail', address: 'dana@example.com' });
    mail.stop();
    await mail.remove(mail.accounts()[0]!.id);
    expect((await mail.add({ ...input, kind: 'privateemail' })).kind).toBe('privateemail');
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

  it('shows an email that came while the inbox was open', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>' });
    expect((await mail.list({ accountId: a.id, box: 'inbox' })).rows).toHaveLength(1);
    server.put('INBOX', { id: '<b@x>', subject: 'Just now' });
    expect((await mail.list({ accountId: a.id, box: 'inbox' })).rows[0]!.subject).toBe('Just now');
    server.put('INBOX', { id: '<c@x>', subject: 'And now' });
    expect((await mail.look(a.id, 'inbox', 5)).map((f) => f.row.subject)).toContain('And now');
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

describe('without the internet', () => {
  it('keeps what was sent, says it waits, and sends it once when the server answers', async () => {
    const a = await mail.add(input);
    server.away = true;
    const file = join(dir, 'plan.txt');
    writeFileSync(file, 'the plan');
    expect(await mail.send(a.id, { to: 'priya@acme.example', subject: 'Later', text: 'Hi', local: [file] })).toBe(false);
    rmSync(file);
    expect(sent).toHaveLength(0);
    // A restart in between loses nothing.
    mail.stop();
    mail = new MailService({ file: join(dir, 'mail.json'), vault, changed: () => undefined, wire, downloads: join(dir, 'Downloads'), watch: false });
    const [row] = (await mail.list({ accountId: a.id, box: 'drafts' })).rows;
    expect(row).toMatchObject({ subject: 'Later', waits: true, attachments: true });
    await mail.flush();
    expect(sent).toHaveLength(0);
    server.away = false;
    await mail.flush();
    await mail.flush();
    expect(sent.map((s) => s.to)).toEqual([['priya@acme.example']]);
    expect(sent[0]!.raw).toContain('plan.txt');
    expect((await mail.list({ accountId: a.id, box: 'drafts' })).rows).toEqual([]);
    expect((await mail.list({ accountId: a.id, box: 'sent' })).rows).toHaveLength(1);
  });

  it('puts back in Drafts what the server refuses, and says why', async () => {
    mail.stop();
    const back: string[][] = [];
    mail = new MailService({ file: join(dir, 'mail.json'), vault, changed: () => undefined, wire, downloads: join(dir, 'Downloads'), watch: false, returned: (s, w) => back.push([s, w]) });
    const a = await mail.add(input);
    server.away = true;
    await mail.send(a.id, { to: 'nobody@example.com', subject: 'Hello?', text: 'x' });
    server.away = false;
    await mail.flush();
    expect(back).toEqual([['Hello?', expect.stringContaining('won’t deliver to nobody@example.com')]]);
    expect(server.boxes.get('Drafts')!.list.map((m) => m.subject)).toEqual(['Hello?']);
  });
});

describe('what an email holds', () => {
  it('shows a picture only when its bytes are one', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>', file: { name: 'a.png', body: '<script>' } });
    const { rows } = await mail.list({ accountId: a.id, box: 'inbox' });
    await expect(mail.picture(a.id, rows[0]!.id, '2')).rejects.toThrow(/not a picture/);
  });

  it('knows who the person writes with, the ones they write to first, and never the robots', async () => {
    const a = await mail.add(input);
    server.put('INBOX', { id: '<a@x>', from: 'marco@x.example' });
    server.put('INBOX', { id: '<b@x>', from: 'no-reply@shop.example' });
    server.put('Sent', { id: '<c@x>', from: 'dana@example.com', to: 'priya@acme.example' });
    expect((await mail.people()).map((p) => p.address)).toEqual(['priya@acme.example', 'marco@x.example']);
    expect(await mail.knows(a.id, 'priya@acme.example')).toBe(true);
    expect(await mail.knows(a.id, 'marco@x.example')).toBe(false);
  });
});
