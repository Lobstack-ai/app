import { describe, expect, it } from 'vitest';
import { CanvasState, MAX_TABS, fileKey } from './canvasState.js';

const file = (series: string, version = 1) => ({
  sha256: `${series}-${version}`,
  name: `${series}.md`,
  mediaType: 'text/markdown',
  bytes: 1,
  artifactId: `${series}_v${version}`,
  seriesId: series,
  version,
});

const keys = (s: CanvasState): string[] => s.getSnapshot().items.map((i) => i.key);

describe('the canvas’s tabs', () => {
  it('opens a file in front, and its revision replaces its own tab where it stands', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.open(file('b'));
    s.open(file('a', 2));
    expect(keys(s)).toEqual(['file:a', 'file:b']);
    expect(s.getSnapshot().active).toBe('file:a');
    expect(s.getSnapshot().target?.version).toBe(2);
  });

  /* A bot posting while the person reads something else does not take the screen. */
  it('adds a bot’s file behind the one in front, marked unseen, until it is looked at', () => {
    const s = new CanvasState(1600);
    s.open(file('a'), true);
    s.add(file('b'));
    expect(s.getSnapshot()).toMatchObject({ active: 'file:a', unseen: ['file:b'], focus: true });
    expect(s.getSnapshot().target?.seriesId).toBe('a');
    s.activate('file:b');
    expect(s.getSnapshot()).toMatchObject({ active: 'file:b', unseen: [] });
  });

  it('opens the canvas on a bot’s file when it was closed', () => {
    const s = new CanvasState(1600);
    s.add(file('a'));
    expect(s.getSnapshot()).toMatchObject({ active: 'file:a', unseen: [], focus: false });
  });

  it('keeps a revision of the tab in front in front, and one behind behind', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.add(file('b'));
    s.add(file('a', 2));
    expect(s.getSnapshot().active).toBe('file:a');
    expect(s.getSnapshot().target?.version).toBe(2);
    s.add(file('b', 2));
    expect(s.getSnapshot()).toMatchObject({ active: 'file:a', unseen: ['file:b'] });
    expect(keys(s)).toEqual(['file:a', 'file:b']);
  });

  it('brings the left neighbour forward when the front tab closes, or the next for the first', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.open(file('b'));
    s.open(file('c'));
    s.closeItem('file:b');
    expect(s.getSnapshot().active).toBe('file:c');
    s.closeItem('file:c');
    expect(s.getSnapshot().active).toBe('file:a');
    s.open(file('d'));
    s.activate('file:a');
    s.closeItem('file:a');
    expect(s.getSnapshot().active).toBe('file:d');
    s.closeItem('file:d');
    expect(s.getSnapshot()).toMatchObject({ items: [], active: null, target: null });
  });

  it('closes the oldest tab behind when there are too many, never the one in front', () => {
    const s = new CanvasState(1600);
    s.open(file('first'));
    for (let n = 1; n <= MAX_TABS; n += 1) s.add(file(`f${n}`));
    const now = keys(s);
    expect(now).toHaveLength(MAX_TABS);
    expect(now[0]).toBe('file:first');
    expect(now).not.toContain('file:f1');
    expect(s.getSnapshot().unseen).not.toContain('file:f1');
  });

  it('keys everything else by what it shows, so a second Watch brings the same tab forward', () => {
    const s = new CanvasState(1600);
    s.openBrowser('bot_a');
    s.openRoutine('rt_1');
    s.openBrowser('bot_a');
    expect(keys(s)).toEqual(['browser:bot_a', 'routine:rt_1']);
    expect(s.getSnapshot()).toMatchObject({ active: 'browser:bot_a', browser: 'bot_a', target: null });
  });

  it('closes everything at once', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.openRun('run_1');
    s.close();
    expect(s.getSnapshot()).toMatchObject({ items: [], active: null, unseen: [] });
  });

  it('keys a file by its series, then its id, then its bytes', () => {
    expect(fileKey({ sha256: 's', name: 'n', mediaType: 't', bytes: 1, seriesId: 'ser', artifactId: 'id' })).toBe('file:ser');
    expect(fileKey({ sha256: 's', name: 'n', mediaType: 't', bytes: 1, artifactId: 'id' })).toBe('file:id');
    expect(fileKey({ sha256: 's', name: 'n', mediaType: 't', bytes: 1 })).toBe('file:s');
  });
});

describe('closing the other tabs', () => {
  it('keeps the one asked for, in front, and nothing unseen', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.add(file('b'));
    s.openRun('run_1');
    s.closeOthers('file:b');
    expect(s.getSnapshot()).toMatchObject({ active: 'file:b', unseen: [] });
    expect(keys(s)).toEqual(['file:b']);
  });
});
