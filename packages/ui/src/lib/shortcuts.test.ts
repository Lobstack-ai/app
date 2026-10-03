import { describe, expect, it } from 'vitest';
import { isTypingTarget, matchShortcut, shortcutLabel } from './shortcuts.js';

type Init = Partial<Parameters<typeof matchShortcut>[0]>;

const key = (k: string, init: Init = {}): Parameters<typeof matchShortcut>[0] => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  target: null,
  ...init,
});

/** Just enough of an element for the check: a tag, and contenteditable. */
const el = (tagName: string, isContentEditable = false): EventTarget =>
  ({ tagName, isContentEditable }) as unknown as EventTarget;

describe('shortcuts', () => {
  it('uses ⌘ on a Mac and Ctrl everywhere else', () => {
    expect(matchShortcut(key('1', { metaKey: true }), true)).toBe('home');
    expect(matchShortcut(key('1', { ctrlKey: true }), true)).toBeNull();
    expect(matchShortcut(key('1', { ctrlKey: true }), false)).toBe('home');
    expect(matchShortcut(key('1', { metaKey: true }), false)).toBeNull();
  });

  it('maps every key in the table', () => {
    const on = (k: string, code?: string) => matchShortcut(key(k, { ctrlKey: true, ...(code ? { code } : {}) }), false);
    expect(on('1')).toBe('home');
    expect(on('2')).toBe('approvals');
    expect(on('3')).toBe('library');
    expect(on('b')).toBe('rail');
    expect(on('B')).toBe('rail');
    expect(on('.')).toBe('drawer');
    expect(on('[')).toBe('back');
    expect(on(']')).toBe('forward');
    expect(on(',')).toBe('settings');
    expect(on('\\')).toBe('canvas');
    // A layout where the backslash key produces another character.
    expect(on('#', 'Backslash')).toBe('canvas');
    // A layout where the bracket key produces another character.
    expect(on('ü', 'BracketLeft')).toBe('back');
    expect(on('k')).toBeNull();
    expect(on('4')).toBeNull();
  });

  it('leaves Alt and Shift chords alone', () => {
    expect(matchShortcut(key('b', { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(matchShortcut(key('B', { ctrlKey: true, shiftKey: true }), false)).toBeNull();
  });

  /*
   * A shortcut that fires from the composer is a keystroke taken out of a
   * sentence. All of them stand down while the caret is in a field.
   */
  it('is ignored inside an input, a textarea, a select and anything contenteditable', () => {
    for (const target of [el('INPUT'), el('textarea'), el('SELECT'), el('DIV', true)]) {
      expect(isTypingTarget(target)).toBe(true);
      expect(matchShortcut(key('b', { ctrlKey: true, target }), false)).toBeNull();
      expect(matchShortcut(key('[', { metaKey: true, target }), true)).toBeNull();
    }
    expect(isTypingTarget(el('BUTTON'))).toBe(false);
    expect(matchShortcut(key('b', { ctrlKey: true, target: el('BUTTON') }), false)).toBe('rail');
  });

  it('labels a chord the way the platform writes it', () => {
    expect(shortcutLabel('rail', true)).toBe('⌘B');
    expect(shortcutLabel('rail', false)).toBe('Ctrl+B');
    expect(shortcutLabel('palette', true)).toBe('⌘K');
    expect(shortcutLabel('back', false)).toBe('Ctrl+[');
    expect(shortcutLabel('canvas', true)).toBe('⌘\\');
    expect(shortcutLabel('canvas', false)).toBe('Ctrl+\\');
    // The terminal's key is Ctrl on a Mac too.
    expect(shortcutLabel('terminal', true)).toBe('⌃`');
    expect(shortcutLabel('terminal', false)).toBe('Ctrl+`');
  });
});
