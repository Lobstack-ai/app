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

describe('⌘N and ⇧⌘N (UX 11)', () => {
  it('⌘N is a new conversation, ⇧⌘N a new agent, on either platform', () => {
    expect(matchShortcut(key('n', { metaKey: true }), true)).toBe('newConversation');
    expect(matchShortcut(key('n', { ctrlKey: true }), false)).toBe('newConversation');
    expect(matchShortcut(key('N', { metaKey: true, shiftKey: true }), true)).toBe('newAgent');
    expect(matchShortcut(key('N', { ctrlKey: true, shiftKey: true }), false)).toBe('newAgent');
    // By the key's place, on a layout where it types something else.
    expect(matchShortcut(key('т', { ctrlKey: true, code: 'KeyN' }), false)).toBe('newConversation');
  });

  it('works from the composer too: it types nothing, and that is where you are when you want the next one', () => {
    const target = el('TEXTAREA');
    expect(matchShortcut(key('n', { ctrlKey: true, target }), false)).toBe('newConversation');
    expect(matchShortcut(key('N', { ctrlKey: true, shiftKey: true, target }), false)).toBe('newAgent');
    // The rest still stand down there.
    expect(matchShortcut(key('1', { ctrlKey: true, target }), false)).toBeNull();
  });

  it('Shift stays off the others, and Alt off these', () => {
    expect(matchShortcut(key('1', { ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(matchShortcut(key('n', { ctrlKey: true, altKey: true }), false)).toBeNull();
  });

  it('is labelled the way the menu writes it', () => {
    expect(shortcutLabel('newConversation', false)).toBe('Ctrl+N');
    expect(shortcutLabel('newAgent', false)).toBe('Ctrl+Shift+N');
    expect(shortcutLabel('newConversation', true)).toBe('⌘N');
    expect(shortcutLabel('newAgent', true)).toBe('⇧⌘N');
  });
});
