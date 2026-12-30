import { describe, expect, it } from 'vitest';
import type { CanvasItem } from '../../lib/canvasState.js';
import { cycleTab, shellKey, tabGlyph, tabKey } from './tabs.js';

const file = (name: string, mediaType: string, kind?: 'app'): CanvasItem => ({
  kind: 'file',
  key: `file:${name}`,
  target: { sha256: 'x', name, mediaType, bytes: 1, ...(kind ? { kind } : {}) },
});

describe('a tab’s glyph', () => {
  it('says what kind of file it is', () => {
    expect(tabGlyph(file('a.md', 'text/markdown'))).toBe('page');
    expect(tabGlyph(file('a.png', 'image/png'))).toBe('image');
    expect(tabGlyph(file('a.csv', 'text/csv'))).toBe('table');
    expect(tabGlyph(file('a.ts', 'text/plain'))).toBe('code');
    expect(tabGlyph(file('a.pptx', 'application/octet-stream'))).toBe('slides');
    expect(tabGlyph(file('a.html', 'text/html'))).toBe('web');
    expect(tabGlyph(file('a.html', 'text/html'), true)).toBe('design');
    expect(tabGlyph(file('calc.html', 'text/html', 'app'))).toBe('app');
  });

  it('says what everything else is', () => {
    expect(tabGlyph({ kind: 'browser', key: 'browser:b', botId: 'b' })).toBe('browser');
    expect(tabGlyph({ kind: 'routine', key: 'routine:r', routineId: 'r' })).toBe('routine');
    expect(tabGlyph({ kind: 'trigger', key: 'trigger:t', triggerId: 't' })).toBe('trigger');
    expect(tabGlyph({ kind: 'run', key: 'run:r', runId: 'r' })).toBe('run');
    expect(tabGlyph({ kind: 'workflowRun', key: 'workflowRun:w', workflowRunId: 'w' })).toBe('workflow');
    expect(tabGlyph({ kind: 'code', key: 'code:r', repoId: 'r', threadId: null, ref: null, reveal: null })).toBe('code');
    expect(tabGlyph({ kind: 'blank', key: 'blank' })).toBe('page');
  });
});

describe('the tab strip’s keys', () => {
  it('moves with the arrows, wrapping, and jumps with Home and End', () => {
    expect(tabKey('ArrowRight', 0, 3)).toEqual({ move: 1 });
    expect(tabKey('ArrowRight', 2, 3)).toEqual({ move: 0 });
    expect(tabKey('ArrowLeft', 0, 3)).toEqual({ move: 2 });
    expect(tabKey('Home', 2, 3)).toEqual({ move: 0 });
    expect(tabKey('End', 0, 3)).toEqual({ move: 2 });
  });

  it('closes the focused tab with Delete, and leaves other keys alone', () => {
    expect(tabKey('Delete', 1, 3)).toEqual({ close: true });
    expect(tabKey('Backspace', 1, 3)).toEqual({ close: true });
    expect(tabKey('Enter', 1, 3)).toBeNull();
    expect(tabKey('ArrowRight', 0, 0)).toBeNull();
  });
});

describe('the canvas’s own shortcuts', () => {
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  });

  it('closes the tab in front with Ctrl+W or Cmd+W', () => {
    expect(shellKey(k('w', { ctrlKey: true }))).toEqual({ close: true });
    expect(shellKey(k('W', { metaKey: true }))).toEqual({ close: true });
    expect(shellKey(k('w'))).toBeNull();
    expect(shellKey(k('w', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(shellKey(k('w', { ctrlKey: true, altKey: true }))).toBeNull();
  });

  it('cycles with Ctrl+Tab, backwards with Shift', () => {
    expect(shellKey(k('Tab', { ctrlKey: true }))).toEqual({ cycle: 1 });
    expect(shellKey(k('Tab', { ctrlKey: true, shiftKey: true }))).toEqual({ cycle: -1 });
    expect(shellKey(k('Tab'))).toBeNull();
  });

  it('cycles round the ends', () => {
    expect(cycleTab(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(cycleTab(['a', 'b', 'c'], 'a', -1)).toBe('c');
    expect(cycleTab(['a', 'b', 'c'], null, -1)).toBe('a');
    expect(cycleTab([], 'a', 1)).toBeNull();
  });
});
