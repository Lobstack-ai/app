import { describe, expect, it } from 'vitest';
import { appAllowed, auditDetail, containsCardNumber, refuseDesktopAction } from './computer.js';
import { splitToolImages, TOOL_IMAGES } from './runtime.js';

describe('desktop rules', () => {
  const ctx = { frontApp: 'Notes', windowTitle: 'Groceries', allowlist: ['notes.app', 'Numbers'] };

  it('matches app names without case or .app/.exe', () => {
    expect(appAllowed('NOTES', ['notes.app'])).toBe(true);
    expect(appAllowed('notepad', ['Notepad.exe'])).toBe(true);
    expect(appAllowed('', ['Notes'])).toBe(false);
  });

  it('refuses outside the list, card numbers anywhere, and typing into sign-in or payment windows', () => {
    expect(refuseDesktopAction({ kind: 'click', x: 1, y: 1 }, ctx)).toBeNull();
    expect(refuseDesktopAction({ kind: 'click', x: 1, y: 1 }, { ...ctx, frontApp: 'Terminal' })).toMatch(/not on the person's list/);
    expect(refuseDesktopAction({ kind: 'screenshot' }, { ...ctx, frontApp: 'Terminal' })).toBeNull();
    expect(refuseDesktopAction({ kind: 'open_app', app: 'Terminal' }, ctx)).toMatch(/not on the person's list/);
    expect(refuseDesktopAction({ kind: 'type', text: 'card 4111-1111-1111-1111 thanks' }, ctx)).toMatch(/card number/);
    expect(refuseDesktopAction({ kind: 'type', text: 'x' }, { ...ctx, windowTitle: 'Checkout — Pay now' })).toMatch(/sign-in or a payment/);
    expect(refuseDesktopAction({ kind: 'type', text: 'invoice 4111111111111112' }, ctx)).toBeNull();
    expect(containsCardNumber('4242424242424242')).toBe(true);
    expect(containsCardNumber('call 555 0100')).toBe(false);
  });

  it('never keeps the words typed', () => {
    expect(auditDetail({ kind: 'type', text: 'secret plans' })).toEqual({ kind: 'type', chars: 12 });
  });
});

describe('pictures from a local tool', () => {
  it('come apart from the text result', () => {
    const out = splitToolImages({ ok: true, text: 'Screen', [TOOL_IMAGES]: [{ mediaType: 'image/jpeg', base64: 'AA==' }, { bad: 1 }] });
    expect(out.result).toEqual({ ok: true, text: 'Screen' });
    expect(out.images).toEqual([{ mediaType: 'image/jpeg', base64: 'AA==' }]);
    expect(splitToolImages('plain')).toEqual({ result: 'plain', images: [] });
  });
});
