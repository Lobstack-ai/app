import { describe, expect, it } from 'vitest';
import { kindOfFile, opensLobstack, shortcutOf, typed, tilde, whenChanged } from './os/files/look.js';
import { AGENTS, agentPlace, chainOf, driveOf, labelOf, RECENTS, TOP, TRASH, upFrom, type World } from './os/files/places.js';
import { textOf } from './os/files/read.js';
import { openFile, sameFile, showIn, shownOf, VIEWERS, viewerIs, viewersOpen } from './openFile.js';

const w: World = {
  name: 'Studio',
  places: [
    { id: 'home', name: 'Home', path: 'C:\\Users\\dan' },
    { id: 'documents', name: 'Documents', path: 'C:\\Users\\dan\\Documents' },
    { id: 'shared', name: 'Shared', path: 'C:\\Users\\Public' },
    { id: 'computer', name: 'This Computer', path: 'C:\\' },
  ],
  drives: [{ name: 'Drive D', path: 'D:\\', free: 1, size: 2 }],
  free: null,
  bots: [{ id: 'l', name: 'Ledger' }] as unknown as World['bots'],
};

describe('where Files is', () => {
  it('goes from the top of the computer to the folder, by the names people know', () => {
    const chain = chainOf(w, 'C:\\Users\\dan\\Documents\\Finance');
    expect(chain.map((x) => labelOf(w, x))).toEqual(['Studio', 'Home', 'Documents', 'Finance']);
    expect(chainOf(w, 'D:\\Archive\\2025').map((x) => labelOf(w, x))).toEqual(['Studio', 'Drive D', 'Archive', '2025']);
    expect(chainOf(w, 'C:\\Windows\\Fonts').map((x) => labelOf(w, x))).toEqual(['Studio', 'System', 'Windows', 'Fonts']);
    expect(chainOf(w, agentPlace('l')).map((x) => labelOf(w, x))).toEqual(['Studio', 'Agents', 'Ledger']);
  });
  it('knows what is above, and that lists have nothing above them', () => {
    expect(upFrom(w, 'C:\\Users\\dan')).toBe(TOP);
    expect(upFrom(w, 'D:\\Archive')).toBe('D:\\');
    expect(upFrom(w, agentPlace('l'))).toBe(AGENTS);
    expect(upFrom(w, TRASH)).toBe(TOP);
    expect(upFrom(w, TOP)).toBeNull();
    expect(upFrom(w, RECENTS)).toBeNull();
    expect(driveOf(w, 'D:\\Archive')?.name).toBe('Drive D');
    expect(driveOf(w, 'C:\\Users')).toBeNull();
  });
  it('reads a typed path the way people type them, and writes it back short', () => {
    expect(typed('~/Documents/', 'C:\\Users\\dan')).toBe('C:\\Users\\dan\\Documents');
    expect(typed('D:', 'C:\\Users\\dan')).toBe('D:\\');
    expect(typed('~', '/home/dan')).toBe('/home/dan');
    expect(typed('/', '/home/dan')).toBe('/');
    expect(tilde('C:\\Users\\dan\\Documents\\a.txt', 'C:\\Users\\dan')).toBe('~/Documents/a.txt');
    expect(tilde('C:\\Users\\danny\\a.txt', 'C:\\Users\\dan')).toBe('C:\\Users\\danny\\a.txt');
  });
});

describe('what a file is', () => {
  it('opens each kind in its own reader, scripts as words, and never a program', () => {
    expect(['a.png', 'a.pdf', 'a.docx', 'a.xlsx', 'a.csv', 'a.pptx', 'a.zip', 'a.mp3', 'a.webm', 'a.eml', 'a.ts', 'a.md', 'a.sketch'].map((n) => kindOfFile(n))).toEqual([
      'img', 'pdf', 'doc', 'sheet', 'sheet', 'deck', 'zip', 'audio', 'video', 'mail', 'code', 'md', 'odd',
    ]);
    expect(kindOfFile('Setup.exe')).toBe('program');
    expect(kindOfFile('run.sh')).not.toBe('program');
  });
  it('writes a file back only when it could read all of it', () => {
    const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
    expect(textOf(bytes('one\r\ntwo'))).toMatchObject({ text: 'one\r\ntwo', whole: true, ends: '\r\n' });
    expect(textOf(new Uint8Array([0, 1, 2, 0, 3]))).toBeNull();
    /* Latin-1: it can be read, and saving it as UTF-8 would change every accent. */
    expect(textOf(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))?.whole ?? false).toBe(false);
  });
  it('says when, in words', () => {
    const now = new Date(2026, 11, 26, 15);
    expect(whenChanged(new Date(2026, 11, 25, 23).toISOString(), now)).toBe('Yesterday');
    expect(whenChanged(new Date(2026, 11, 21, 9).toISOString(), now)).toBe('Monday');
    expect(whenChanged(null, now)).toBe('');
  });
});

describe('a shortcut on the desktop', () => {
  it('goes by the name of what it opens, and Lobstack’s own is left out', () => {
    expect(shortcutOf('Google Chrome.lnk')).toEqual({ name: 'Google Chrome', end: '.lnk' });
    expect(shortcutOf('notes.txt')).toBeNull();
    expect(shortcutOf('.lnk')).toBeNull();
    expect(['Lobstack.lnk', 'Lobstack.desktop'].every(opensLobstack)).toBe(true);
    expect(opensLobstack('Lobstack plan.docx')).toBe(false);
  });
});

describe('the Viewer windows', () => {
  it('opens in the one last in front, or in another when asked, and four at most', () => {
    const shut = (): void => VIEWERS.forEach((v) => viewerIs(v, 'shut'));
    shut();
    openFile('/home/dan/a.txt');
    viewerIs('viewer', 'front');
    openFile('/home/dan/b.txt', { newWindow: true });
    viewerIs('viewer2', 'front');
    viewerIs('viewer', 'front');
    expect(viewersOpen()).toBe(2);
    openFile('/home/dan/c.txt', { newWindow: true });
    viewerIs('viewer3', 'front');
    openFile('/home/dan/d.txt', { newWindow: true });
    viewerIs('viewer4', 'front');
    expect(viewersOpen()).toBe(4);
    openFile('/home/dan/e.txt', { newWindow: true });
    expect(viewersOpen()).toBe(4);
    shut();
    showIn('viewer', shownOf('/home/dan/a.txt'));
  });
  it('knows one file from another of the same name', () => {
    expect(sameFile(shownOf('/a/x.txt'), shownOf('/a/x.txt'))).toBe(true);
    expect(sameFile(shownOf('/a/x.txt'), shownOf('/b/x.txt'))).toBe(false);
    expect(shownOf('C:\\a\\x.txt')).toMatchObject({ name: 'x.txt' });
  });
});
