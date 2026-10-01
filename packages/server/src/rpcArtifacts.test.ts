import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Artifact, ArtifactDetail, LibraryEntry } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { read as readBlob } from './attachments.js';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { appDocument, APP_CSP } from './outputs/app.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'canvas-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const ada = store.bots.create({ name: 'Ada', role: 'writer', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(ada.id, ada.name);
  const thread = store.threads.create({ channelId: dm.id, botId: ada.id, title: 'The plan' });
  const deps = { store, bus, orchestrator, dispatcher, runtime, workspaceDir: dir } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;
  const post = async (prompt: string): Promise<Artifact[]> => {
    const { runId } = await orchestrator.startRun({ threadId: thread.id, botId: ada.id, prompt });
    await orchestrator.waitFor(runId);
    return store.artifacts.listByRun(runId);
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 100 && store.runs.active().length > 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  };
  return { store, bus, runtime, dir, ada, thread, call, post, settle, close: async () => { await orchestrator.shutdown(); await runtime.stop(); } };
}

const DOC = 'use:post_document {"title":"Plan","markdown":"# Plan\\n\\nShip on Friday.\\n\\nTell nobody.","formats":["md"]}';

describe('the canvas: versions, edits, changes, compare', () => {
  it('a person’s edit is the next version, theirs, and Compare shows what changed', async () => {
    const t = await setup();
    const [v1] = await t.post(DOC);
    expect(v1).toMatchObject({ name: 'plan.md', version: 1, author: 'bot' });

    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: v1!.id, text: '# Plan\n\nShip on Monday.\n\nTell nobody.' });
    expect(v2).toMatchObject({ seriesId: v1!.id, version: 2, author: 'person', name: 'plan.md', messageId: null });
    expect(readBlob(t.dir, v2.sha256)?.toString('utf8')).toContain('Monday');
    // The first version is untouched.
    expect(readBlob(t.dir, v1!.sha256)?.toString('utf8')).toContain('Friday');

    const detail = await t.call<ArtifactDetail>('artifact.get', { artifactId: v1!.id });
    expect(detail.versions.map((a) => a.version)).toEqual([2, 1]);
    expect(detail).toMatchObject({ botId: t.ada.id, threadId: t.thread.id, threadTitle: 'The plan' });

    const cmp = await t.call<{ diff: string; identical: boolean }>('artifact.compare', { fromId: v1!.id, toId: v2.id });
    expect(cmp.identical).toBe(false);
    expect(cmp.diff).toContain('-Ship on Friday.');
    expect(cmp.diff).toContain('+Ship on Monday.');

    await expect(t.call('artifact.saveVersion', { artifactId: v2.id, text: '# Plan\n\nShip on Monday.\n\nTell nobody.' })).rejects.toThrow(/Nothing has changed/);
    await expect(t.call('artifact.saveVersion', { artifactId: v2.id, text: '  ' })).rejects.toThrow(/empty/);

    // Library shows one entry for the series, with the person's version on top.
    const lib = await t.call<LibraryEntry[]>('artifact.list', { threadId: t.thread.id });
    expect(lib).toHaveLength(1);
    expect(lib[0]!.artifact.id).toBe(v2.id);
    expect(lib[0]!.versions.map((a) => a.id)).toEqual([v1!.id]);
    await t.close();
  });

  it('Ask for a Change sends the selection and the current text, and the bot’s revision joins the series', async () => {
    const t = await setup();
    const [v1] = await t.post(DOC);
    const v2 = await t.call<Artifact>('artifact.saveVersion', { artifactId: v1!.id, text: '# Plan\n\nShip on Monday.\n\nTell nobody.' });
    const revise = 'use:post_document {"title":"Plan","markdown":"# Plan\\n\\nShip on Monday.\\n\\nTell everyone.","formats":["md"]}';
    const out = await t.call<{ messageId: string; runId: string; botId: string }>('artifact.requestChange', {
      artifactId: v2.id,
      selection: 'Tell nobody.',
      instruction: `Make this the opposite. ${revise}`,
    });
    expect(out.botId).toBe(t.ada.id);
    const asked = t.store.messages.get(out.messageId)!;
    expect(asked).toMatchObject({ authorKind: 'human', threadId: t.thread.id });
    expect(asked.bodyMd).toContain('> Tell nobody.');
    expect(asked.bodyMd).toContain('**Change to `plan.md`:**');
    await t.settle();

    const told = t.runtime.lastTurn.last!.prompt;
    expect(told).toContain('version 2');
    expect(told).toContain('> Tell nobody.');
    expect(told).toContain('Ship on Monday.'); // the person's edit, not the bot's own first draft
    expect(told).toContain('exactly the same name, `plan.md`');

    const v3 = t.store.artifacts.listByRun(out.runId)[0]!;
    expect(v3).toMatchObject({ seriesId: v1!.id, version: 3, author: 'bot' });
    expect(t.store.artifacts.versions(v1!.id).map((a) => a.version)).toEqual([3, 2, 1]);

    await expect(t.call('artifact.requestChange', { artifactId: v2.id, instruction: '   ' })).rejects.toThrow(/Say what should change/);
    await t.close();
  });

  it('refuses to compare two different files, and to edit a file that is not text', async () => {
    const t = await setup();
    const [plan] = await t.post(DOC);
    const [other] = await t.post('use:post_document {"title":"Notes","markdown":"x","formats":["md"]}');
    await expect(t.call('artifact.compare', { fromId: plan!.id, toId: other!.id })).rejects.toThrow(/two different files/);
    const [docx] = await t.post('use:post_document {"title":"Memo","markdown":"x","formats":["docx"]}');
    expect(docx!.name).toBe('memo.docx');
    await expect(t.call('artifact.saveVersion', { artifactId: docx!.id, text: 'x' })).rejects.toThrow(/cannot be edited as text/);
    await expect(t.call('artifact.get', { artifactId: 'art_nope' })).rejects.toThrow(/no longer exists/);
    await t.close();
  });
});

describe('post_app', () => {
  it('posts an app artifact that carries a no-network policy, and says what it took out', async () => {
    const t = await setup();
    const [app] = await t.post(
      'use:post_app {"title":"Tip calculator","html":"<input id=a><script src=\\"https://cdn.example/x.js\\"></script><img src=\\"https://x.io/a.png\\">","js":"document.title=\'x\'; // </script>"}',
    );
    expect(app).toMatchObject({ kind: 'app', name: 'tip-calculator.html', mediaType: 'text/html', version: 1 });
    const page = readBlob(t.dir, app!.sha256)!.toString('utf8');
    expect(page).toContain(`content="${APP_CSP}"`);
    expect(page).not.toContain('cdn.example');
    expect(page).not.toContain('x.io');
    expect(page).toContain('<\\/script>');
    expect(t.store.artifacts.listAll({ kind: 'apps', limit: 5 }).map((r) => r.artifact.id)).toEqual([app!.id]);
    // Re-posting under the same title is version 2 of the same app.
    const [again] = await t.post('use:post_app {"title":"Tip calculator","html":"<p>v2</p>"}');
    expect(again).toMatchObject({ seriesId: app!.id, version: 2 });
    await t.close();
  });

  it('builds a self-contained page: no network in its policy, a pasted document unwrapped', () => {
    expect(APP_CSP).toContain("connect-src 'none'");
    expect(APP_CSP).toContain("default-src 'none'");
    expect(APP_CSP).not.toMatch(/https?:/);
    const r = appDocument({
      title: 'A <b>',
      html: '<!doctype html><html><head><style>p{color:red}</style><link rel="stylesheet" href="https://f.io/a.css"><script>var a=1</script></head><body><p>Hi</p></body></html>',
      css: '@import url(https://f.io/b.css); h1{}',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.page).toContain('<title>A &lt;b&gt;</title>');
    expect(r.page).toContain('p{color:red}');
    expect(r.page).toContain('<p>Hi</p>');
    expect(r.page).toContain('<script>var a=1</script>');
    expect(r.page.match(/<html/g)).toHaveLength(1);
    expect(r.removed.join(' ')).toMatch(/f\.io\/a\.css/);
    expect(r.removed.join(' ')).toMatch(/f\.io\/b\.css/);
    expect(appDocument({ title: 'x', html: 'x'.repeat(900_000) }).ok).toBe(false);
  });
});
