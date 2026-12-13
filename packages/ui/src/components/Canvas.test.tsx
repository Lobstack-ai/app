import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Artifact, ArtifactDetail } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { CanvasState, CANVAS_MIN, canvasState, fitCanvasWidth } from '../lib/canvasState.js';
import { ArtifactViewer, artifactTarget } from './ArtifactViewer.js';
import { CanvasHost, botFileAction } from './Canvas.js';
import { RestoreBar } from './canvas/RestoreBar.js';
import { TabStrip } from './canvas/TabStrip.js';

async function setup() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const wrap = (el: JSX.Element): string =>
    renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
  return { transport, wrap };
}

afterEach(() => canvasState.close());

describe('the canvas width', () => {
  it('starts at 40% of the window and never squeezes the conversation or itself', () => {
    expect(new CanvasState(1600).getSnapshot().width).toBe(640);
    expect(fitCanvasWidth(100, 1600)).toBe(CANVAS_MIN);
    // 1600 - rail 248 - conversation 420
    expect(fitCanvasWidth(5000, 1600)).toBe(932);
  });

  it('keeps the width the person dragged to, for this device', () => {
    const saved = new Map<string, string>();
    const was = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) },
    });
    try {
      const a = new CanvasState(1600);
      a.setWidth(720, 1600);
      expect(saved.get('harness.canvas.width')).toBe('720');
      expect(new CanvasState(1600).getSnapshot().width).toBe(720);
      // The same choice on a narrow window is fitted, not obeyed.
      expect(new CanvasState(1000).getSnapshot().width).toBe(CANVAS_MIN);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: was });
    }
  });

  it('a bot opening it does not take focus; a person opening it does', () => {
    const s = new CanvasState(1600);
    const t = { sha256: 'x', name: 'a.md', mediaType: 'text/markdown', bytes: 1 };
    s.open(t);
    expect(s.getSnapshot().focus).toBe(false);
    s.open(t, true);
    expect(s.getSnapshot()).toMatchObject({ target: t, focus: true });
    s.close();
    expect(s.getSnapshot().target).toBeNull();
  });
});

describe('the canvas', () => {
  it('opens a bot’s file beside the conversation, with a grip to resize it', async () => {
    const { transport, wrap } = await setup();
    expect(wrap(<CanvasHost />)).toBe('');
    const d = (await transport.request('artifact.get', { artifactId: 'art_bp_letter_2' })) as ArtifactDetail;
    canvasState.open(artifactTarget(d.artifact), true);
    const html = wrap(<CanvasHost />);
    expect(html).toContain('class="canvas');
    expect(html).toContain('Q3 letter to the board');
    expect(html).toMatch(/role="separator"[^>]*aria-orientation="vertical"/);
    expect(html).toContain('aria-label="Full screen"');
  });

  /* One pane for every kind of tab: the shell draws the strip and the tab in front, never LiveBrowser's own pane. */
  it('holds files, a browser and an automation as tabs in one pane', async () => {
    const { transport, wrap } = await setup();
    const d = (await transport.request('artifact.get', { artifactId: 'art_bp_letter_2' })) as ArtifactDetail;
    canvasState.open(artifactTarget(d.artifact), true);
    canvasState.openRoutine('rt_x');
    canvasState.openBrowser('bot_ledger');
    const html = wrap(<CanvasHost />);
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toContain('Ledger’s browser');
    expect(html).toMatch(/aria-selected="true"[^>]*>.*Ledger’s browser/);
    expect(html.match(/<aside/g)).toHaveLength(1);
    expect(html).not.toContain('class="canvas lbr');
    expect(html).toContain('aria-label="Close the workbench"');
  });

  it('decides what a bot’s new file does: a revision replaces its tab; a post on screen is gathered', () => {
    expect(botFileAction({ hasTab: true, open: true, onScreen: false, wide: false })).toBe('replace');
    expect(botFileAction({ hasTab: false, open: true, onScreen: true, wide: false })).toBe('gather');
    expect(botFileAction({ hasTab: false, open: false, onScreen: true, wide: true })).toBe('gather');
    // Closed and no room beside the conversation: it waits in the thread.
    expect(botFileAction({ hasTab: false, open: false, onScreen: true, wide: false })).toBe('ignore');
    // Another conversation's post never opens here.
    expect(botFileAction({ hasTab: false, open: true, onScreen: false, wide: true })).toBe('ignore');
  });

  it('keeps a series together: two versions, newest first, the person’s edit marked as theirs', async () => {
    const { transport } = await setup();
    const d = (await transport.request('artifact.get', { artifactId: 'art_bp_letter' })) as ArtifactDetail;
    expect(d.versions.map((v) => [v.version, v.author])).toEqual([
      [2, 'person'],
      [1, 'bot'],
    ]);
    const lib = await transport.request('artifact.list', { kind: 'documents', threadId: 'th_board_pack' });
    const letter = lib.find((e) => e.artifact.seriesId === 'art_bp_letter')!;
    expect(letter.artifact.id).toBe('art_bp_letter_2');
    expect(letter.versions.map((v) => v.id)).toEqual(['art_bp_letter']);
  });

  it('runs an app with scripts on, sandboxed: never the app’s origin', async () => {
    const { transport, wrap } = await setup();
    const apps = await transport.request('artifact.list', { kind: 'apps' });
    expect(apps.map((e) => e.artifact.name)).toEqual(['runway-calculator.html']);
    const app: Artifact = apps[0]!.artifact;
    expect(app.kind).toBe('app');
    // The full-screen viewer renders synchronously enough to see the frame's
    // attributes once the bytes are cached; until then it shows the loader.
    const html = wrap(<ArtifactViewer target={artifactTarget(app)} onClose={() => undefined} />);
    expect(html).not.toContain('allow-same-origin');
    expect(html).not.toContain('Run scripts in this page');
  });
});

describe('the tab strip', () => {
  const tabs = [
    { item: { kind: 'file' as const, key: 'file:a', target: { sha256: 'a', name: 'a.md', mediaType: 'text/markdown', bytes: 1 } }, name: 'Q3 letter', glyph: 'page' as const },
    { item: { kind: 'routine' as const, key: 'routine:r', routineId: 'r' }, name: 'Weekly digest', glyph: 'routine' as const },
  ];
  const draw = (unseen: string[] = []): string =>
    renderToStaticMarkup(
      <TabStrip tabs={tabs} active="file:a" unseen={unseen} panelId="p" onActivate={() => undefined} onClose={() => undefined} onCloseOthers={() => undefined} onCloseAll={() => undefined} />,
    );

  it('is one stop for the keyboard: only the tab in front is in the tab order', () => {
    const html = draw();
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
    expect(html).toContain('aria-label="Close Weekly digest"');
  });

  it('marks a tab a bot added behind, in words as well as a dot', () => {
    expect(draw()).not.toContain('ctabs__dot');
    const html = draw(['routine:r']);
    expect(html).toContain('ctabs__dot');
    expect(html).toContain('(new)');
  });
});

describe('restoring a version', () => {
  it('says which version, by whom and when, with the two ways out', () => {
    const html = renderToStaticMarkup(
      <RestoreBar version={2} of={4} by="You" when="3 days ago" busy={false} onRestore={() => undefined} onLatest={() => undefined} />,
    );
    expect(html).toContain('Version 2 of 4');
    expect(html).toContain('by You · 3 days ago');
    expect(html).toContain('Restore this version');
    expect(html).toContain('Go to Latest');
  });

  it('saves the older version as the newest, by the person, and tells the canvas', async () => {
    const { transport } = await setup();
    const seen: Artifact[] = [];
    transport.on('artifact.created', ({ artifact }) => seen.push(artifact));
    const made = await transport.request('artifact.restore', { artifactId: 'art_bp_letter' });
    expect(made).toMatchObject({ seriesId: 'art_bp_letter', version: 3, author: 'person', sha256: '6ef8ada64d76b33692c2d65f0b091174fcad298ffbf6a8423adedd443a862afe' });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen.map((a) => a.id)).toContain(made.id);
    const d = (await transport.request('artifact.get', { artifactId: made.id })) as ArtifactDetail;
    expect(d.versions.map((v) => v.version)).toEqual([3, 2, 1]);
  });
});

describe('designs in the fixtures', () => {
  it('answers a design’s size, pages, palette and options, and null for a file that is not one', async () => {
    const { transport } = await setup();
    const story = await transport.request('artifact.design', { artifactId: 'art_bp_story' });
    expect(story).toMatchObject({ preset: 'story', width: 1080, height: 1920, pages: 2, fonts: ['Geist', 'JetBrains Mono'] });
    expect(story?.palette).toHaveLength(5);
    const card = await transport.request('artifact.design', { artifactId: 'art_bp_card_3' });
    expect(card?.options.map((o) => o.label)).toEqual(['Bold', 'Quiet', 'Photo-led']);
    expect(card?.options.every((o) => o.previewSha256)).toBe(true);
    expect(await transport.request('artifact.design', { artifactId: 'art_bp_letter' })).toBeNull();
  });
});
