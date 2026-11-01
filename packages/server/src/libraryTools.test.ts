import { describe, expect, it } from 'vitest';
import type { Bot, Id, LocalToolSpec } from '@harness/core';
import { openStore } from '@harness/store';
import { markdownToDocx } from './docx.js';
import { buildLibraryTools, READ_CHUNK_CHARS } from './libraryTools.js';

/*
 * "File read not working at all. Agents should be able to read files without
 * the need of being attached to a folder or repo etc. This is a channel. Fix."
 * (Brandon, 2026-10-30.) The agent listed a Word document it had made, then
 * every read of it failed. These hold the reader to finding a file by whatever
 * list_library_files showed, reading Word and PDF as text, in parts when long,
 * and saying what to pass when it cannot find one.
 */

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/* Stand-in content hashes, unique across tests: extracted text is cached by hash, as a real hash allows. */
let n = 0;

function world() {
  const store = openStore({ file: ':memory:', workspaceName: 'Lobstack' });
  const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
  const channel = store.channels.create({ kind: 'channel', name: 'growth', memberBotIds: [bot.id] });
  const threadId = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'ICP' }).id;
  const blobs = new Map<string, Buffer>();
  const post = (by: Bot, thread: Id, name: string, title: string, mediaType: string, data: Buffer | null) => {
    const message = store.messages.create({ threadId: thread, authorKind: 'bot', authorId: by.id, bodyMd: '' });
    const run = store.runs.create({ threadId: thread, botId: by.id, messageId: message.id, prompt: 'p', initiator: 'person' });
    const sha = `sha${(n += 1)}`;
    if (data) blobs.set(sha, data);
    return store.artifacts.create({ runId: run.id, messageId: message.id, kind: 'file', title, name, mediaType, bytes: data?.length ?? 0, sha256: sha });
  };
  const tools = new Map<string, LocalToolSpec>(
    buildLibraryTools({ store, botId: bot.id, threadId, readBytes: (sha) => blobs.get(sha) ?? null }).map((t) => [t.name, t]),
  );
  const read = (args: unknown) => tools.get('read_library_file')!.handler(args) as Promise<Record<string, unknown>>;
  const list = (args: unknown = {}) => tools.get('list_library_files')!.handler(args) as Promise<{ files: Array<Record<string, unknown>> }>;
  return { store, bot, channel, threadId, blobs, post, read, list };
}

const TITLE = 'Lobstack.ai — ICP & First-Touch Outreach Playbook';
const BODY = `# ${TITLE}\n\n## Who we sell to\n\nSeed-stage AI teams running agents in production.\n\n## First touch\n\nLead with the 90-second deploy.`;

/** What post_document makes: the Markdown page under the title, and the Word file beside it. */
function postDocument(w: ReturnType<typeof world>) {
  const md = w.post(w.bot, w.threadId, 'lobstack-ai-icp-first-touch-outreach-playbook.md', TITLE, 'text/markdown', Buffer.from(BODY));
  const docx = w.post(
    w.bot,
    w.threadId,
    'lobstack-ai-icp-first-touch-outreach-playbook.docx',
    '',
    DOCX,
    Buffer.from(markdownToDocx({ markdown: BODY, title: TITLE, author: 'Prospecting' })),
  );
  return { md, docx };
}

describe('read_library_file', () => {
  it('finds a file by the id, the name or the title list_library_files gave, in a channel with no folder', async () => {
    const w = world();
    const { md } = postDocument(w);
    const listed = await w.list();
    const page = listed.files.find((f) => f.name === md.name)!;
    expect(page).toMatchObject({ id: md.id, title: TITLE, conversation: 'this one' });

    for (const file of [page.id, page.name, page.title, `${TITLE.slice(0, 30)}…`, 'lobstack-ai-icp-first-touch-outreach-playbook']) {
      const out = await w.read({ file });
      expect(out, String(file)).toMatchObject({ id: md.id, text: BODY, title: TITLE });
    }
    // The argument a model guesses at when it has seen other file tools.
    expect(await w.read({ path: md.name })).toMatchObject({ id: md.id });
    expect(await w.read({ id: md.id, version: 1 })).toMatchObject({ id: md.id, version: 1 });
  });

  it('reads a Word document as its text', async () => {
    const w = world();
    const { docx } = postDocument(w);
    const out = await w.read({ file: docx.id });
    expect(out.readAs).toBe('text extracted from the document');
    expect(out.text).toContain('Who we sell to');
    expect(out.text).toContain('Lead with the 90-second deploy.');
    expect(out.text).not.toMatch(/<w:/);
  }, 30_000);

  it('reads a PDF through the same extractor, and says when one has no text', async () => {
    const w = world();
    const pdf = w.post(w.bot, w.threadId, 'deck.pdf', 'Pitch deck', 'application/pdf', Buffer.from('%PDF-1.4 fake'));
    const tools = buildLibraryTools({
      store: w.store,
      botId: w.bot.id,
      threadId: w.threadId,
      readBytes: (sha) => w.blobs.get(sha) ?? null,
      extract: async ({ kind }) => (kind === 'pdf' ? 'Slide 1\n\n\n\nTraction   \nSlide 2' : ''),
    });
    const read = tools.find((t) => t.name === 'read_library_file')!;
    expect(await read.handler({ file: pdf.id })).toMatchObject({ text: 'Slide 1\n\nTraction\nSlide 2', readAs: 'text extracted from the PDF' });

    const scan = w.post(w.bot, w.threadId, 'scan.pdf', 'Scan', 'application/pdf', Buffer.from('%PDF-1.4 scan'));
    const blank = buildLibraryTools({ store: w.store, botId: w.bot.id, threadId: w.threadId, readBytes: (sha) => w.blobs.get(sha) ?? null, extract: async () => '  ' });
    expect(await blank.find((t) => t.name === 'read_library_file')!.handler({ file: scan.id })).toMatchObject({ note: expect.stringMatching(/no text in it/) });
  });

  it('gives a long file in parts, with where the next one starts', async () => {
    const w = world();
    const line = 'name,company,email\n';
    const csv = w.post(w.bot, w.threadId, 'leads.csv', 'Leads', 'text/csv', Buffer.from(line.repeat(Math.ceil((READ_CHUNK_CHARS * 2.5) / line.length))));
    const first = await w.read({ file: 'leads.csv' });
    expect(first.next_offset).toBeGreaterThan(READ_CHUNK_CHARS * 0.8);
    expect(String(first.text).endsWith('\n')).toBe(true);
    let offset = first.next_offset as number;
    let text = String(first.text);
    for (;;) {
      const next = await w.read({ file: csv.id, offset });
      text += String(next.text);
      if (next.next_offset === undefined) {
        expect(next.note).toMatch(/last part/);
        break;
      }
      offset = next.next_offset as number;
    }
    expect(text).toBe(w.blobs.get(csv.sha256)!.toString('utf8'));
    expect(await w.read({ file: csv.id, limit: 10 })).toMatchObject({ text: 'name,compa', next_offset: 10 });
    await expect(w.read({ file: csv.id, offset: 10_000_000 })).rejects.toThrow(/past the end/);
  });

  it('reads a file a person attached to this conversation', async () => {
    const w = world();
    const msg = w.store.messages.create({ threadId: w.threadId, authorKind: 'human', authorId: 'me', bodyMd: 'here' });
    const att = w.store.attachments.create({ messageId: msg.id, kind: 'text', name: 'notes.txt', mediaType: 'text/plain', bytes: 5, sha256: 'att_sha' });
    w.blobs.set('att_sha', Buffer.from('hello'));
    expect((await w.list()).files.map((f) => f.name)).toContain('notes.txt');
    expect(await w.read({ file: att.id })).toMatchObject({ name: 'notes.txt', text: 'hello' });
  });

  it('says what was wrong and what to pass when it cannot find the file', async () => {
    const w = world();
    const { md } = postDocument(w);
    await expect(w.read({})).rejects.toThrow(new RegExp(`pass "file" with its id or name from list_library_files, e.g. \\{"file": "art_`));
    await expect(w.read({ file: 'budget.xlsx' })).rejects.toThrow(/no file "budget.xlsx".*Files you can read: .*lobstack-ai-icp-first-touch-outreach-playbook.md.*Pass one of those ids or names as "file"/);
    await expect(w.read({ file: md.id, version: 4 })).rejects.toThrow(/has no version 4; it has 1\. Leave "version" out for the newest/);
    // Another agent's file from a conversation this one is not in stays out of reach.
    const other = w.store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const elsewhere = w.store.threads.create({ channelId: w.store.channels.dmFor(other.id, other.name).id, botId: other.id }).id;
    w.post(other, elsewhere, 'payroll.md', 'Payroll', 'text/markdown', Buffer.from('private'));
    await expect(w.read({ file: 'payroll.md' })).rejects.toThrow(/no file "payroll.md"/);
  });

  /*
   * 2026-11-01: a teammate's file from another conversation of the same team
   * is readable -- the Sales writer can use the researcher's deck from last
   * week -- while another agent's DM, a team this agent is not on, and an
   * archived team stay out of reach.
   */
  it('reads files from other conversations of a team it is on, and nothing private', async () => {
    const w = world();
    const mate = w.store.bots.create({ name: 'Research', role: '', systemPrompt: '' });
    w.store.channels.setMembers(w.channel.id, [w.bot.id, mate.id]);
    const lastWeek = w.store.threads.create({ channelId: w.channel.id, botId: mate.id, title: 'Market map' }).id;
    const deck = w.post(mate, lastWeek, 'market-map.md', 'Market map', 'text/markdown', Buffer.from('# Market map'));
    const note = w.store.messages.create({ threadId: lastWeek, authorKind: 'human', authorId: 'me', bodyMd: 'brief' });
    w.store.attachments.create({ messageId: note.id, kind: 'text', name: 'brief.txt', mediaType: 'text/plain', bytes: 5, sha256: 'team_att' });
    w.blobs.set('team_att', Buffer.from('brief'));

    // The mate's DM, a team without this agent, and an archived team it was on.
    const dm = w.store.threads.create({ channelId: w.store.channels.dmFor(mate.id, mate.name).id, botId: mate.id }).id;
    w.post(mate, dm, 'salaries.md', 'Salaries', 'text/markdown', Buffer.from('private'));
    const ops = w.store.channels.create({ kind: 'channel', name: 'ops', memberBotIds: [mate.id] });
    const opsThread = w.store.threads.create({ channelId: ops.id, botId: mate.id, title: 'Vendors' }).id;
    w.post(mate, opsThread, 'vendors.md', 'Vendors', 'text/markdown', Buffer.from('ops only'));
    const old = w.store.channels.create({ kind: 'channel', name: 'old', memberBotIds: [w.bot.id, mate.id] });
    const oldThread = w.store.threads.create({ channelId: old.id, botId: mate.id, title: 'Gone' }).id;
    w.post(mate, oldThread, 'archived.md', 'Archived', 'text/markdown', Buffer.from('archived'));
    w.store.channels.archive(old.id);

    const listed = await w.list();
    const names = listed.files.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['market-map.md', 'brief.txt']));
    expect(names).not.toContain('salaries.md');
    expect(names).not.toContain('vendors.md');
    expect(names).not.toContain('archived.md');
    expect(listed.files.find((f) => f.name === 'market-map.md')).toMatchObject({ conversation: '#growth: Market map' });

    expect(await w.read({ file: deck.id })).toMatchObject({ text: '# Market map' });
    expect(await w.read({ file: 'brief.txt' })).toMatchObject({ text: 'brief' });
    for (const file of ['salaries.md', 'vendors.md', 'archived.md']) {
      await expect(w.read({ file }), file).rejects.toThrow(new RegExp(`no file "${file}"`));
    }

    // Taken off the team, its files go with it.
    w.store.channels.setMembers(w.channel.id, [mate.id]);
    expect((await w.list()).files.map((f) => f.name)).not.toContain('market-map.md');
  });

  it('says an image is an image', async () => {
    const w = world();
    const png = w.post(w.bot, w.threadId, 'logo.png', 'Logo', 'image/png', Buffer.alloc(2048));
    expect(await w.read({ file: png.id })).toMatchObject({ name: 'logo.png', note: expect.stringMatching(/image \(PNG, 2 KB\)/) });
  });
});
