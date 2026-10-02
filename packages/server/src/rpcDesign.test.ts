import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Artifact, Bot, DesignInfo, EventPayloads } from '@harness/core';
import type { Renderer } from '@harness/browser/render';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { read as readBlob } from './attachments.js';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { acceptArtifact, storeArtifact } from './artifacts.js';
import { buildOutputTools } from './outputTools.js';
import { designDocument } from './outputs/design.js';
import { readDesignMeta } from './outputs/designInfo.js';
import { DraftStore } from './outputs/drafts.js';
import { PALETTES, SIZES } from './outputs/toolkit.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { designRendersSettled } from './rpcDesign.js';
import { memoryVault } from './vault.js';

/*
 * Designs in the canvas, through the protocol and the real orchestrator: a
 * bot posts with post_design (the mock engine's `use:`), the person edits,
 * restores and picks, and what they would notice -- the PNG beside the page
 * -- is what is checked.
 *
 * The renderer is a stand-in that writes the page's <body> into the "PNG",
 * so a test can read which version of the page a rendering was made from.
 * A real browser renders the same calls in outputTools.test.ts.
 */

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

type Fake = Renderer & { calls: string[]; fail: Set<'png' | 'pdf'>; gate: Promise<void> | null };

function fakeRenderer(): Fake {
  const bodyOf = (html: string): string => /<body>([\s\S]*?)<\/body>/.exec(html)?.[1] ?? '';
  const fake: Fake = {
    calls: [],
    fail: new Set(),
    /* Set to hold every render until it resolves: a slow browser. */
    gate: null,
    async available() {
      return true;
    },
    async pdf(html) {
      fake.calls.push('pdf');
      if (fake.fail.has('pdf')) return { ok: false, reason: 'failed', error: 'the printer jammed' };
      return { ok: true, value: Buffer.from(`PDF:${bodyOf(html)}`) };
    },
    async png(html) {
      return { ok: true, value: Buffer.from(`PNG:${bodyOf(html)}`) };
    },
    async pngPages(html, opts) {
      fake.calls.push(`png:${opts.pages}@${opts.width}x${opts.height}`);
      await fake.gate;
      if (fake.fail.has('png')) return { ok: false, reason: 'no-browser', error: 'none' };
      return { ok: true, value: Array.from({ length: opts.pages }, (_, i) => Buffer.from(`PNG ${i + 1}:${bodyOf(html)}`)) };
    },
    async mermaid() {
      return { ok: false, reason: 'failed', error: 'not here' };
    },
    async close() {},
  };
  return fake;
}

async function setup(opts: { renderer?: Renderer | null; rpcRenderer?: Renderer | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'design-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const renderer = opts.renderer === undefined ? fakeRenderer() : opts.renderer;
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
    workDir: dir,
    attachmentDir: dir,
    renderer,
  });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const ada = store.bots.create({ name: 'Ada', role: 'designer', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(ada.id, ada.name);
  const thread = store.threads.create({ channelId: dm.id, botId: ada.id, title: 'Posters' });
  /* The daemon's renderer; `rpcRenderer: null` is a daemon that lost it after the bot posted. */
  const rpcRenderer = opts.rpcRenderer === undefined ? renderer : opts.rpcRenderer;
  const deps = { store, bus, orchestrator, dispatcher, runtime, workspaceDir: dir, renderer: rpcRenderer } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;
  const created: Artifact[] = [];
  const notices: string[] = [];
  bus.onAny((event, data) => {
    if (event === 'artifact.created') created.push((data as EventPayloads['artifact.created']).artifact);
    if (event === 'notice') notices.push((data as EventPayloads['notice']).message);
  });
  const post = async (tool: string, args: unknown): Promise<Artifact[]> => {
    const { runId } = await orchestrator.startRun({ threadId: thread.id, botId: ada.id, prompt: `use:${tool} ${JSON.stringify(args)}` });
    await orchestrator.waitFor(runId);
    return store.artifacts.listByRun(runId);
  };
  const text = (a: Artifact): string => readBlob(dir, a.sha256)!.toString('utf8');
  return {
    store,
    dir,
    renderer: renderer as Fake,
    call,
    post,
    text,
    created,
    notices,
    close: async () => {
      await orchestrator.shutdown();
      await runtime.stop();
    },
  };
}

/**
 * A design as a daemon from before the meta posted it: the same page and PNG,
 * with nothing recorded beside them. Written as rows directly, because no
 * tool posts that way any more.
 */
async function legacyDesign(t: Awaited<ReturnType<typeof setup>>): Promise<{ html: Artifact; png: Artifact }> {
  const [doc] = await t.post('post_document', { title: 'Unrelated', markdown: 'x', formats: ['md'] });
  const page = designDocument({ title: 'Old', body: '<h1>Then</h1>', css: '', size: SIZES.story!, palette: PALETTES.plum! });
  const write = (name: string, mediaType: string, data: Buffer): Artifact => {
    const accepted = acceptArtifact({ name, mediaType, data });
    storeArtifact(t.dir, accepted);
    return t.store.artifacts.create({ runId: doc!.runId, messageId: null, kind: 'file', title: '', name, mediaType, bytes: accepted.bytes, sha256: accepted.sha256 });
  };
  const png = write('old.png', 'image/png', Buffer.from('PNG 1:<h1>Then</h1>'));
  const html = write('old.html', 'text/html', Buffer.from(page));
  expect(readDesignMeta(html.metaJson)).toBeNull();
  t.renderer.calls.length = 0;
  return { html, png };
}

const byName = (files: Artifact[], name: string): Artifact => {
  const f = files.find((a) => a.name === name);
  if (!f) throw new Error(`no ${name} in ${files.map((a) => a.name).join(', ')}`);
  return f;
};

describe('post_design records what it made', () => {
  it('every file carries the size, preset, palette, pages and formats; renderings say which they are', async () => {
    const t = await setup();
    const files = await t.post('post_design', { title: 'Launch poster', html: '<h1>Ship Friday</h1>', size: 'square', palette: 'ink' });
    expect(files.map((a) => a.name).sort()).toEqual(['launch-poster.html', 'launch-poster.png']);
    const html = byName(files, 'launch-poster.html');
    expect(readDesignMeta(html.metaJson)).toEqual({
      design: { width: 1080, height: 1080, preset: 'square', palette: 'ink', pages: 1, formats: ['html', 'png'] },
    });
    expect(readDesignMeta(byName(files, 'launch-poster.png').metaJson)?.export).toEqual({ format: 'png', page: 1 });
    await t.close();
  });
});

describe('artifact.design', () => {
  it('answers for the page and for its PNG, and null for a file that is not a design', async () => {
    const t = await setup();
    const files = await t.post('post_design', { title: 'Card', html: '<p class="eyebrow">Q3</p><h1>Hi</h1>', size: 'og', palette: 'forest' });
    const info = await t.call<DesignInfo>('artifact.design', { artifactId: byName(files, 'card.html').id });
    expect(info).toMatchObject({ width: 1200, height: 630, preset: 'og', pages: 1, paletteName: 'forest', fonts: ['Geist', 'JetBrains Mono'], options: [] });
    expect(info.palette[0]).toEqual({ name: '--bg', value: '#F2EFE6' });
    expect(await t.call('artifact.design', { artifactId: byName(files, 'card.png').id })).toEqual(info);

    const [doc] = await t.post('post_document', { title: 'Plan', markdown: 'Ship.', formats: ['md'] });
    expect(await t.call('artifact.design', { artifactId: doc!.id })).toBeNull();
    await expect(t.call('artifact.design', { artifactId: 'art_nope' })).rejects.toThrow(/no longer exists/);
    await t.close();
  });

  it('reads a design from before the meta from its page alone, and re-renders it', async () => {
    const t = await setup();
    const { html, png } = await legacyDesign(t);
    const info = await t.call<DesignInfo>('artifact.design', { artifactId: png.id });
    expect(info).toMatchObject({ width: 1080, height: 1920, preset: 'story', pages: 1, paletteName: 'plum', fonts: ['Geist'], options: [] });
    // With no record of its formats, the renderings it has are the ones remade.
    await t.call('artifact.saveVersion', { artifactId: html.id, text: t.text(html).replace('Then', 'Now') });
    await designRendersSettled();
    expect(t.renderer.calls).toEqual(['png:1@1080x1920']);
    const png2 = t.store.artifacts.versions(png.id)[0]!;
    expect(png2).toMatchObject({ version: 2, seriesId: png.id });
    expect(t.text(png2)).toContain('Now');
    await t.close();
  });
});

describe('a person’s edit re-renders the design (the stale PNG)', () => {
  it('saving a new .html makes a new PNG and PDF of what was saved, as the next version of each', async () => {
    const t = await setup();
    const files = await t.post('post_design', { title: 'Poster', html: '<h1>Ship Friday</h1>' }); // a4: html, png, pdf
    const html = byName(files, 'poster.html');
    const png = byName(files, 'poster.png');
    const pdf = byName(files, 'poster.pdf');
    t.created.length = 0;

    const edited = t.text(html).replace('Ship Friday', 'Ship Monday');
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: html.id, text: edited });
    expect(v2).toMatchObject({ version: 2, author: 'person' });
    // The design meta came with it.
    expect(readDesignMeta(v2.metaJson)?.design).toMatchObject({ width: 794, height: 1123, preset: 'a4', palette: 'paper', formats: ['html', 'png', 'pdf'] });
    await designRendersSettled();

    const newest = (a: Artifact): Artifact => t.store.artifacts.versions(a.id)[0]!;
    const png2 = newest(png);
    const pdf2 = newest(pdf);
    expect(png2).toMatchObject({ version: 2, seriesId: png.id, author: 'person', runId: html.runId, messageId: null });
    expect(pdf2).toMatchObject({ version: 2, seriesId: pdf.id, author: 'person' });
    expect(t.text(png2)).toContain('Ship Monday');
    expect(t.text(pdf2)).toContain('Ship Monday');
    expect(t.text(png)).toContain('Ship Friday'); // the old one is untouched
    expect(readDesignMeta(png2.metaJson)).toMatchObject({ export: { format: 'png', page: 1 }, source: v2.id });
    // Each one announced, so a canvas showing it updates.
    expect(t.created.map((a) => a.name).sort()).toEqual(['poster.html', 'poster.pdf', 'poster.png']);
    // The library still shows one deliverable, the person's page on top with today's renderings.
    const lib = await t.call<Array<{ artifact: Artifact; exports: Artifact[] }>>('artifact.list', {});
    const row = lib.find((e) => e.artifact.name === 'poster.html')!;
    expect(row.artifact.id).toBe(v2.id);
    expect(row.exports.map((a) => a.id).sort()).toEqual([png2.id, pdf2.id].sort());
    expect(t.notices).toEqual([]);
    await t.close();
  });

  it('follows the page: a size changed in the page renders at the new size, and new pages get PNGs of their own', async () => {
    const t = await setup();
    const files = await t.post('post_design', { title: 'Post', html: '<h1>A</h1>', size: 'square' });
    const html = byName(files, 'post.html');
    t.renderer.calls.length = 0;
    const story = t
      .text(html)
      .replace(/--w:1080px;--h:1080px/, '--w:1080px;--h:1920px')
      .replace(/<body>[\s\S]*<\/body>/, '<body><section class="page"><h1>One</h1></section><section class="page"><h1>Two</h1></section></body>');
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: html.id, text: story });
    await designRendersSettled();
    expect(t.renderer.calls).toEqual(['png:2@1080x1920']);
    expect(t.store.artifacts.listByRun(html.runId).map((a) => a.name)).toEqual(expect.arrayContaining(['post-1.png', 'post-2.png']));
    expect(await t.call('artifact.design', { artifactId: v2.id })).toMatchObject({ preset: 'story', pages: 2 });
    // The version before it is still what it was.
    expect(await t.call('artifact.design', { artifactId: html.id })).toMatchObject({ preset: 'square', pages: 1 });
    await t.close();
  });

  it('a render that fails keeps the save and says so', async () => {
    const t = await setup();
    const files = await t.post('post_design', { title: 'Poster', html: '<h1>Ship Friday</h1>' });
    const html = byName(files, 'poster.html');
    t.renderer.fail.add('pdf');
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: html.id, text: t.text(html).replace('Friday', 'Monday') });
    await designRendersSettled();
    expect(t.store.artifacts.versions(html.id)[0]!.id).toBe(v2.id);
    expect(t.text(t.store.artifacts.versions(byName(files, 'poster.png').id)[0]!)).toContain('Monday');
    expect(t.store.artifacts.versions(byName(files, 'poster.pdf').id)).toHaveLength(1);
    expect(t.notices).toEqual(['Saved poster.html, but its PDF could not be updated: the printer jammed. It still shows the earlier version.']);
    await t.close();
  });

  it('with no renderer the save stands and the person is told the PNG is out of date', async () => {
    const t = await setup({ rpcRenderer: null });
    const files = await t.post('post_design', { title: 'Poster', html: '<h1>Ship Friday</h1>', size: 'square' });
    const html = byName(files, 'poster.html');
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: html.id, text: t.text(html).replace('Friday', 'Monday') });
    await designRendersSettled();
    expect(t.store.artifacts.versions(html.id)[0]!.id).toBe(v2.id);
    expect(t.store.artifacts.versions(byName(files, 'poster.png').id)).toHaveLength(1);
    expect(t.notices).toEqual(['Saved poster.html. Its PNG still shows the earlier version: this app has no renderer here.']);
    await t.close();
  });

  it('only a design is re-rendered, and an edit that is overtaken does not publish a stale rendering', async () => {
    const t = await setup();
    const [doc] = await t.post('post_document', { title: 'Plan', markdown: 'Ship.', formats: ['html'] });
    t.renderer.calls.length = 0;
    await t.call('artifact.saveVersion', { artifactId: doc!.id, text: t.text(doc!).replace('Ship.', 'Ship soon.') });
    await designRendersSettled();
    expect(t.renderer.calls).toEqual([]);

    const files = await t.post('post_design', { title: 'Poster', html: '<h1>A</h1>', size: 'square' });
    const html = byName(files, 'poster.html');
    // A slow browser: B is still rendering when C is saved.
    let release = (): void => undefined;
    t.renderer.gate = new Promise((r) => (release = r));
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: html.id, text: t.text(html).replace('<h1>A</h1>', '<h1>B</h1>') });
    await t.call<Artifact>('artifact.saveVersion', { artifactId: v2.id, text: t.text(html).replace('<h1>A</h1>', '<h1>C</h1>') });
    release();
    await designRendersSettled();
    const pngs = t.store.artifacts.versions(byName(files, 'poster.png').id);
    expect(pngs.map((a) => t.text(a))).toEqual(['PNG 1:<section class="page"><div class="canvas"><h1>C</h1></div></section>', expect.stringContaining('<h1>A</h1>')]);
    await t.close();
  });
});

describe('options side by side', () => {
  const OPTIONS = {
    title: 'Brand card',
    size: 'square',
    options: [
      { label: 'Bold', html: '<h1 class="display">BOLD</h1>', palette: 'ink' },
      { label: 'Quiet', html: '<p class="lede">quiet</p>' },
      { label: 'Photo-led', html: '<h2>photo</h2>', css: 'h2{font-family:Georgia,serif}' },
    ],
  };

  it('posts every option as a version of one file, each with its own preview, and lists them', async () => {
    const t = await setup();
    const files = await t.post('post_design', OPTIONS);
    const pages = files.filter((a) => a.name === 'brand-card.html');
    expect(pages.map((a) => a.version)).toEqual([1, 2, 3]);
    expect(new Set(pages.map((a) => a.seriesId)).size).toBe(1);
    expect(files.filter((a) => a.name === 'brand-card.png')).toHaveLength(3);
    // Previews only: no PDF for options nobody has picked.
    expect(t.renderer.calls).toEqual(['png:1@1080x1080', 'png:1@1080x1080', 'png:1@1080x1080']);

    const info = await t.call<DesignInfo>('artifact.design', { artifactId: pages[2]!.id });
    expect(info.options.map((o) => [o.label, o.version])).toEqual([['Bold', 1], ['Quiet', 2], ['Photo-led', 3]]);
    for (const [i, o] of info.options.entries()) {
      expect(o.artifactId).toBe(pages[i]!.id);
      expect(o.sha256).toBe(pages[i]!.sha256);
      const preview = files.find((a) => a.sha256 === o.previewSha256)!;
      expect(preview.name).toBe('brand-card.png');
      expect(t.text(preview)).toContain(['BOLD', 'quiet', 'photo'][i]!);
    }
    // Each option is read as itself: its own palette and fonts.
    expect(await t.call('artifact.design', { artifactId: pages[0]!.id })).toMatchObject({ paletteName: 'ink' });
    expect((await t.call<DesignInfo>('artifact.design', { artifactId: pages[2]!.id })).fonts).toContain('Georgia');
    // And from an option's preview, the same set.
    const fromPreview = await t.call<DesignInfo>('artifact.design', { artifactId: info.options[0]!.previewSha256 && files.find((a) => a.sha256 === info.options[0]!.previewSha256)!.id });
    expect(fromPreview.paletteName).toBe('ink');
    expect(fromPreview.options).toEqual(info.options);
    await t.close();
  });

  it('picking one restores it as the newest version, renders it in full, and keeps the set', async () => {
    const t = await setup();
    const files = await t.post('post_design', { ...OPTIONS, size: 'a4' });
    const quiet = files.filter((a) => a.name === 'brand-card.html')[1]!;
    t.renderer.calls.length = 0;
    const picked = await t.call<Artifact>('artifact.restore', { artifactId: quiet.id });
    expect(picked).toMatchObject({ version: 4, author: 'person', sha256: quiet.sha256, seriesId: quiet.seriesId });
    expect(readDesignMeta(picked.metaJson)).toMatchObject({ restoredFrom: quiet.id, design: { preset: 'a4' } });
    expect(readDesignMeta(picked.metaJson)?.option).toBeUndefined();
    await designRendersSettled();
    // In full now: its PNG and the PDF a print size asks for.
    expect(t.renderer.calls).toEqual(['png:1@794x1123', 'pdf']);
    const run = t.store.artifacts.listByRun(quiet.runId);
    expect(t.text(run.filter((a) => a.name === 'brand-card.png').at(-1)!)).toContain('quiet');
    expect(t.text(run.find((a) => a.name === 'brand-card.pdf')!)).toContain('quiet');
    // The set is still there, and the pick is the newest version.
    const info = await t.call<DesignInfo>('artifact.design', { artifactId: picked.id });
    expect(info.options.map((o) => o.label)).toEqual(['Bold', 'Quiet', 'Photo-led']);
    expect(info.options.find((o) => o.sha256 === picked.sha256)?.label).toBe('Quiet');
    await t.close();
  });

  it('refuses a bad set before posting any of it, and says why', async () => {
    const posted: string[] = [];
    const [tool] = buildOutputTools({
      store: openStore({ file: ':memory:', workspaceName: 'x' }),
      bot: { id: 'bot_1', name: 'Ada' } as Bot,
      threadId: 'thread_1',
      renderer: fakeRenderer(),
      drafts: new DraftStore(),
      publishArtifact: async (f) => {
        posted.push(f.name);
        return { ok: true, bytes: f.data.length };
      },
    }).filter((x) => x.name === 'post_design');
    const run = (args: unknown): Promise<unknown> => tool!.handler(args, undefined);
    const two = [{ label: 'A', html: '<p>1</p>' }, { label: 'B', html: '<p>2</p>' }];
    expect(await run({ title: 'X', options: [two[0]] })).toMatchObject({ ok: false, error: expect.stringMatching(/2 to 4 options/) });
    expect(await run({ title: 'X', options: [...two, ...two, ...two] })).toMatchObject({ ok: false, error: expect.stringMatching(/2 to 4 options/) });
    expect(await run({ title: 'X', html: '<p>h</p>', options: two })).toMatchObject({ ok: false, error: expect.stringMatching(/not both/) });
    expect(await run({ title: 'X', options: [two[0], { label: 'B', html: '<img src="https://x.io/a.png">' }] })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^Option “B”: The page loads files from the internet/),
    });
    expect(await run({ title: 'X', options: [two[0], { label: 'B', html: '<p>2</p>', palette: 'neon' }] })).toMatchObject({ ok: false, error: expect.stringMatching(/Unknown palette "neon"/) });
    expect(posted).toEqual([]);
    // Two options with one label could not be told apart in the grid.
    expect(await run({ title: 'X', options: [two[0], { ...two[1], label: 'a' }] })).toMatchObject({ ok: true, options: ['A', 'a 2'] });
  });
});

describe('artifact.restore', () => {
  it('brings back a text version as the newest, the person’s, and records it as an edit', async () => {
    const t = await setup();
    const [v1] = await t.post('post_document', { title: 'Plan', markdown: 'Ship Friday.', formats: ['md'] });
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: v1!.id, text: '# Plan\n\nShip Monday.' });
    const v3 = await t.call<Artifact>('artifact.restore', { artifactId: v1!.id });
    expect(v3).toMatchObject({ version: 3, author: 'person', seriesId: v1!.id, sha256: v1!.sha256, name: 'plan.md', messageId: null });
    expect(t.text(v3)).toContain('Friday');
    expect(t.store.artifacts.versions(v1!.id).map((a) => a.id)).toEqual([v3.id, v2.id, v1!.id]);
    expect(t.created.at(-1)?.id).toBe(v3.id);
    await expect(t.call('artifact.restore', { artifactId: v3.id })).rejects.toThrow(/already the newest/);
    await expect(t.call('artifact.restore', { artifactId: 'art_nope' })).rejects.toThrow(/no longer exists/);
    await t.close();
  });

  it('brings back a binary version byte for byte', async () => {
    const t = await setup();
    const a = await t.post('post_design', { title: 'Badge', html: '<h1>One</h1>', size: 'square', formats: ['png'] });
    const b = await t.post('post_design', { title: 'Badge', html: '<h1>Two</h1>', size: 'square', formats: ['png'] });
    const first = byName(a, 'badge.png');
    expect(byName(b, 'badge.png')).toMatchObject({ seriesId: first.id, version: 2 });
    const back = await t.call<Artifact>('artifact.restore', { artifactId: first.id });
    expect(back).toMatchObject({ version: 3, mediaType: 'image/png', sha256: first.sha256, author: 'person' });
    expect(readBlob(t.dir, back.sha256)!.equals(readBlob(t.dir, first.sha256)!)).toBe(true);
    await t.close();
  });

  it('restoring an earlier version of a design re-renders its PNG to match', async () => {
    const t = await setup();
    const files = await t.post('post_design', { title: 'Poster', html: '<h1>Friday</h1>', size: 'square' });
    const html = byName(files, 'poster.html');
    await t.call('artifact.saveVersion', { artifactId: html.id, text: t.text(html).replace('Friday', 'Monday') });
    await designRendersSettled();
    await t.call('artifact.restore', { artifactId: html.id });
    await designRendersSettled();
    const pngs = t.store.artifacts.versions(byName(files, 'poster.png').id);
    expect(pngs.map((p) => /<h1>(\w+)<\/h1>/.exec(t.text(p))?.[1])).toEqual(['Friday', 'Monday', 'Friday']);
    await t.close();
  });
});

describe('wiring', () => {
  /*
   * Every test above hands the handlers a renderer. The daemon only does if
   * main.ts puts its one renderer into the RPC deps -- and without that, every
   * person's edit would save fine and leave the PNG stale with a notice,
   * which no unit test can see (lesson 28).
   */
  it('the daemon gives the RPC handlers its renderer', () => {
    const main = readFileSync(fileURLToPath(new URL('./main.ts', import.meta.url)), 'utf8');
    const deps = /const deps: RpcDeps = \{([\s\S]*?)\n  \};/.exec(main)?.[1] ?? '';
    expect(deps).toMatch(/^\s*renderer,$/m);
    expect(main).toMatch(/const renderer = createRenderer\(\);/);
  });
});
