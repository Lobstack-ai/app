import { knownAs } from './sites.js';
import { strongPassword } from './strong.js';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WebDownload, WebVisit } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { BrowserApp } from '../os/BrowserApp.js';
import { browserKey, desktopKey, pageKey } from './keys.js';
import { stepZoom } from './WebPage.js';
import { byDay, downloadNote, shortAddress, topSites, isProgram } from './webText.js';

const key = (k: string, held: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}, graph = false): Parameters<typeof browserKey>[0] => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held, getModifierState: (m: string) => graph && m === 'AltGraph' });

describe('keys in the Browser', () => {
  it('knows a browser’s own shortcuts, with ⌘ on a Mac', () => {
    expect(browserKey(key('t', { ctrlKey: true }), false)).toBe('new');
    expect(browserKey(key('T', { ctrlKey: true, shiftKey: true }), false)).toBe('reopen');
    expect(browserKey(key('t', { metaKey: true }), true)).toBe('new');
    expect(browserKey(key('t', { ctrlKey: true }), true)).toBeNull();
    expect(browserKey(key('Tab', { ctrlKey: true, shiftKey: true }), false)).toBe('last');
    expect(browserKey(key('ArrowLeft', { altKey: true }), false)).toBe('back');
    expect(browserKey(key('3', { ctrlKey: true }), false)).toBe('tab3');
    expect(browserKey(key('c', { ctrlKey: true }), false)).toBeNull();
  });
  it('leaves the desktop’s own to the desktop', () => {
    expect(desktopKey(key(' ', { ctrlKey: true }))).toBe(true);
    expect(desktopKey(key('ArrowLeft', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(desktopKey(key('a', { ctrlKey: true }))).toBe(false);
  });
  it('sends the page the key, or the character it wrote', () => {
    expect(pageKey(key('a'), 'down', false)).toEqual({ kind: 'key', type: 'down', key: 'a', modifiers: [] });
    expect(pageKey(key('@', { ctrlKey: true, altKey: true }, true), 'down', false)).toEqual({ kind: 'text', text: '@' });
    expect(pageKey(key('é'), 'down', false)).toEqual({ kind: 'text', text: 'é' });
    expect(pageKey(key('é'), 'up', false)).toBeNull();
    expect(pageKey(key('Process'), 'down', false)).toBeNull();
  });
});

describe('words in the Browser', () => {
  const visit = (url: string, at: string): WebVisit => ({ id: `${url}${at}`, url, title: url, at, icon: null }) as unknown as WebVisit;
  it('writes an address the short way, and never hides that it isn’t https', () => {
    expect(shortAddress('https://lobstack.ai/')).toBe('lobstack.ai');
    expect(shortAddress('https://lobstack.ai/a/')).toBe('lobstack.ai/a/');
    expect(shortAddress('http://lobstack.ai/')).toBe('http://lobstack.ai');
  });
  it('says how a download is going without guessing', () => {
    const d = (x: Partial<WebDownload>): string => downloadNote({ state: 'going', got: 0, total: null, from: 'a.com', ...x } as WebDownload);
    expect(d({ got: 512, total: 1024 })).toContain('50%');
    expect(d({ got: 512 })).not.toContain('%');
    expect(d({ state: 'done', got: 1024 })).toContain('from a.com');
  });
  it('groups history by day and counts sites', () => {
    const now = new Date(2026, 11, 26, 12);
    const all = [visit('https://a.com/1', new Date(2026, 11, 26, 9).toISOString()), visit('https://www.a.com/2', new Date(2026, 11, 25, 9).toISOString()), visit('https://b.com/', new Date(2026, 11, 25, 8).toISOString())];
    expect(byDay(all, now).map((d) => [d.day, d.visits.length])).toEqual([['Today', 1], ['Yesterday', 2]]);
    expect(topSites(all, 5).map((t) => t.site)).toEqual(['a.com', 'b.com']);
  });
  it('steps zoom through the sizes and stops at both ends', () => {
    expect(stepZoom(1, 1)).toBeCloseTo(1.1);
    expect(stepZoom(1.1, -1)).toBe(1);
    expect(stepZoom(5, 1)).toBe(5);
    expect(stepZoom(0.25, -1)).toBe(0.25);
  });
});

describe('logins and files', () => {
  it('calls a site by its company, or by its own name and not the door it came in by', () => {
    expect(knownAs('dashboard.stripe.com')).toEqual({ name: 'Stripe', brand: 'stripe' });
    expect(knownAs('fly.io').name).toBe('Fly.io');
    expect(knownAs('https://portal.oakline.example/log-in').name).toBe('Oakline');
    expect(knownAs('http://192.168.1.1')).toEqual({ name: '192.168.1.1', brand: null });
  });
  it('makes a strong password a person can type, another each time', () => {
    const all = Array.from({ length: 50 }, strongPassword);
    for (const p of all) expect(p).toMatch(/^[A-Z][a-z]{5}-[A-Z][a-z]{5}-\d\d-[A-Z][a-z]{5}$/);
    expect(new Set(all).size).toBe(50);
  });
  it('knows a program from a document, whatever is in front of its ending', () => {
    for (const p of ['setup.EXE', 'invoice.pdf.exe', 'run.command', 'app.AppImage']) expect(isProgram(p), p).toBe(true);
    for (const d of ['invoice.pdf', 'exe.txt', 'photos.zip']) expect(isProgram(d), d).toBe(false);
  });
});

describe('the Browser window', () => {
  it('draws before anything has answered', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <BrowserApp front />
      </RuntimeProvider>,
    );
    expect(html).toContain('aria-label="New tab"');
    expect(html).toContain('p-btabs');
    expect(html).not.toMatch(/sign in/i);
  });
});
