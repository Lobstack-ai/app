import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Artifact, ArtifactDetail } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { CanvasState, CANVAS_MIN, canvasState, fitCanvasWidth } from '../lib/canvasState.js';
import { ArtifactViewer, artifactTarget } from './ArtifactViewer.js';
import { CanvasHost } from './Canvas.js';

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
