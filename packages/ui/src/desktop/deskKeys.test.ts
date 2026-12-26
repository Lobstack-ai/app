import { describe, expect, it } from 'vitest';
import type { AppId } from './windows.js';
import { commandFor } from './shell/useDeskKeys.js';

const press = (keys: string, front: AppId | null = 'files', at: { typing?: boolean; shell?: boolean; code?: string } = {}): string | null => {
  const parts = keys.split('+');
  const key = parts.at(-1)!;
  return commandFor(
    { key: key === 'Space' ? ' ' : key, code: at.code ?? (key === 'Space' ? 'Space' : /^\d$/.test(key) ? `Digit${key}` : ''), ctrlKey: parts.includes('Ctrl'), metaKey: parts.includes('Cmd'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift') },
    { front, typing: at.typing ?? false, shell: at.shell ?? false },
  );
};

describe('the desktop’s keys', () => {
  it('does what the menus say', () => {
    expect([press('Ctrl+Space'), press('Cmd+Space'), press('Ctrl+/'), press('Ctrl+w'), press('Ctrl+l'), press('F3'), press('Ctrl+Shift+Escape')]).toEqual(['search', 'search', 'keys', 'close', 'lock', 'overview', 'work']);
    expect([press('Ctrl+ArrowLeft'), press('Ctrl+ArrowRight'), press('Ctrl+m'), press('Ctrl+Alt+ArrowUp'), press('Ctrl+Alt+ArrowRight'), press('Ctrl+Alt+3')]).toEqual(['snap:left', 'snap:right', 'minimize', 'nudge:up', 'nextSpace', 'space:2']);
  });
  it('leaves writing alone', () => {
    expect([press('Ctrl+ArrowLeft', 'mail', { typing: true }), press('Ctrl+m', 'mail', { typing: true }), press('Ctrl+f', 'mail', { typing: true })]).toEqual([null, null, null]);
    expect(press('a')).toBeNull();
    expect(press('Ctrl+c')).toBeNull();
    expect(press('Ctrl+Alt+{', 'mail', { typing: true, code: 'Digit7' })).toBeNull();
  });
  it('leaves the shell its own Ctrl keys', () => {
    expect([press('Ctrl+l', 'terminal', { shell: true }), press('Ctrl+w', 'terminal', { shell: true }), press('Ctrl+p', 'terminal', { shell: true })]).toEqual([null, null, null]);
    expect(press('Ctrl+Space', 'terminal', { shell: true })).toBe('search');
  });
  it('gives New and Find to the window in front', () => {
    expect([press('Ctrl+n', 'mail'), press('Ctrl+n', 'calendar'), press('Ctrl+n', 'wallet'), press('Ctrl+Shift+n', 'files'), press('Ctrl+t', 'browser'), press('Ctrl+l', 'browser')]).toEqual(['new', 'new', null, 'newInFiles', 'new', null]);
    expect(press('Ctrl+w', null)).toBeNull();
  });
});
