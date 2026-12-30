import { describe, expect, it } from 'vitest';
import { CanvasState, MAX_TABS, fileKey, type CanvasItem } from './canvasState.js';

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

describe('a repository’s code', () => {
  it('is one tab per repository, which keeps its branch and moves to a file asked for', () => {
    const s = new CanvasState(1600);
    s.openCode('repo_a', { threadId: 'th_1' });
    expect(s.getSnapshot().items[0]).toMatchObject({ kind: 'code', key: 'code:repo_a', threadId: 'th_1', ref: null, reveal: null });
    s.openCode('repo_a', { ref: 'origin/feature' });
    expect(s.getSnapshot().items[0]).toMatchObject({ threadId: 'th_1', ref: 'origin/feature' });
    s.openCode('repo_a', { reveal: { path: 'src/a.ts', line: 12 } });
    const first = s.getSnapshot().items[0] as Extract<CanvasItem, { kind: 'code' }>;
    expect(first).toMatchObject({ ref: 'origin/feature', reveal: { path: 'src/a.ts', line: 12 } });
    // The same file asked for again still lands: its seq moves.
    s.openCode('repo_a', { reveal: { path: 'src/a.ts', line: 12 } });
    const again = s.getSnapshot().items[0] as Extract<CanvasItem, { kind: 'code' }>;
    expect(again.reveal!.seq).toBeGreaterThan(first.reveal!.seq);
    expect(keys(s)).toEqual(['code:repo_a']);
  });

  it('drops a branch picked by hand when it is opened from another conversation', () => {
    const s = new CanvasState(1600);
    s.openCode('repo_a', { threadId: 'th_1', ref: 'main' });
    s.openCode('repo_a', { threadId: 'th_2' });
    expect(s.getSnapshot().items[0]).toMatchObject({ threadId: 'th_2', ref: null });
  });
});

describe('the Canvas button', () => {
  it('opens on the empty tab, which anything real replaces', () => {
    const s = new CanvasState(1600);
    s.toggle(() => s.openBlank());
    expect(keys(s)).toEqual(['blank']);
    s.openCode('repo_a');
    expect(keys(s)).toEqual(['code:repo_a']);
    expect(s.getSnapshot().active).toBe('code:repo_a');
  });

  it('puts the canvas away with its tabs, and brings it back', () => {
    const s = new CanvasState(1600);
    let opened = 0;
    s.open(file('a'));
    s.openRun('run_1');
    s.toggle(() => opened++);
    expect(s.getSnapshot()).toMatchObject({ hidden: true, active: 'run:run_1' });
    expect(keys(s)).toEqual(['file:a', 'run:run_1']);
    s.toggle(() => opened++);
    expect(s.getSnapshot()).toMatchObject({ hidden: false, active: 'run:run_1' });
    expect(opened).toBe(0);
  });

  it('stays away when a bot posts, and comes back when the person opens something', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.hide();
    s.add(file('b'));
    expect(s.getSnapshot()).toMatchObject({ hidden: true, unseen: ['file:b'] });
    s.openCode('repo_a');
    expect(s.getSnapshot()).toMatchObject({ hidden: false, active: 'code:repo_a' });
  });

  it('forgets being put away when it is closed', () => {
    const s = new CanvasState(1600);
    s.open(file('a'));
    s.hide();
    s.close();
    expect(s.getSnapshot()).toMatchObject({ items: [], hidden: false });
  });
});
