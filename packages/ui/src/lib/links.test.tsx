import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Artifact } from '@harness/core';

const opened = vi.hoisted(() => ({ urls: [] as string[], where: [] as string[], fail: false }));
vi.mock('./openUrl.js', async (real) => ({
  ...(await real<typeof import('./openUrl.js')>()),
  openUrl: async (url: string) => {
    if (opened.fail) throw new Error('the system refused');
    opened.urls.push(url);
  },
  openPage: async (url: string, where: string) => {
    if (opened.fail) throw new Error('the system refused');
    opened.urls.push(url);
    opened.where.push(where);
  },
}));

import { isMediaUrl, linkAction, sourceUrlOf } from './links.js';
import { canvasState } from './canvasState.js';
import { followLink } from '../components/Canvas.js';
import { VideoView } from '../components/preview/MediaView.js';
import { LinkView } from '../components/canvas/LinkTab.js';
import { browserFor, installExternalLinks, needsYourBrowser } from './openUrl.js';
import { tabGlyph } from '../components/canvas/tabs.js';

/*
 * Clicking a web link in a bot's message (2026-10-04). It used to be a
 * `target="_blank"` anchor, which does nothing in the desktop webview, so a
 * link to a generated image was dead and the person pasted it into their own
 * browser. Each kind of link now goes somewhere that works.
 */

const captured: Artifact = {
  id: 'art_img',
  runId: 'run_1',
  messageId: 'msg_1',
  kind: 'file',
  title: 'A dreamy sunset',
  uri: '',
  name: 'a-dreamy-sunset-c5d257.png',
  mediaType: 'image/png',
  bytes: 10,
  sha256: 'c'.repeat(64),
  metaJson: JSON.stringify({ source: 'connector', connector: 'higgsfield', sourceUrl: 'https://cdn.higgsfield.ai/u/sunset.png' }),
  createdAt: new Date().toISOString(),
  author: 'bot',
};
const find = (url: string): Artifact | null => (sourceUrlOf(captured) === url ? captured : null);

afterEach(() => {
  canvasState.close();
  opened.urls = [];
  opened.where = [];
  opened.fail = false;
});

describe('what a link does', () => {
  it('opens the file already in the thread when the link is where it came from', () => {
    expect(linkAction('https://cdn.higgsfield.ai/u/sunset.png', find)).toEqual({ kind: 'artifact', artifact: captured });
  });

  it('previews a media address in the canvas, and sends a page to the browser', () => {
    expect(linkAction('https://cdn.example.com/out/clip.MP4?sig=1', find)).toEqual({ kind: 'media', url: 'https://cdn.example.com/out/clip.MP4?sig=1' });
    expect(linkAction('https://higgsfield.ai/create', find)).toEqual({ kind: 'external', url: 'https://higgsfield.ai/create' });
    expect(linkAction('http://example.com/a', find)).toEqual({ kind: 'external', url: 'http://example.com/a' });
  });

  it('leaves everything that is not a web address to its default', () => {
    for (const href of ['/attachments/abc', 'mailto:a@b.c', 'javascript:alert(1)', '#fn-1', 'file:///etc/passwd']) {
      expect(linkAction(href, find), href).toBeNull();
    }
  });

  it('decides "media" by the path, not the query', () => {
    expect(isMediaUrl('https://x.test/a.webp')).toBe(true);
    expect(isMediaUrl('https://x.test/view?file=a.png')).toBe(false);
    expect(sourceUrlOf({ metaJson: '{"sourceUrl":"javascript:alert(1)"}' })).toBeNull();
    expect(sourceUrlOf({ metaJson: 'not json' })).toBeNull();
  });
});

describe('following a link', () => {
  it('a captured file opens in the canvas, in front, with where it came from', () => {
    followLink({ kind: 'artifact', artifact: captured }, () => undefined);
    const snap = canvasState.getSnapshot();
    expect(snap.target).toMatchObject({ artifactId: 'art_img', sourceUrl: 'https://cdn.higgsfield.ai/u/sunset.png' });
    expect(snap.focus).toBe(true);
  });

  it('a media link opens a preview tab, fetched by the daemon -- never a frame', () => {
    followLink({ kind: 'media', url: 'https://cdn.example.com/out/clip.mp4' }, () => undefined);
    const snap = canvasState.getSnapshot();
    expect(snap.items).toEqual([{ kind: 'link', key: 'link:https://cdn.example.com/out/clip.mp4', url: 'https://cdn.example.com/out/clip.mp4' }]);
    expect(snap.active).toBe('link:https://cdn.example.com/out/clip.mp4');
    expect(tabGlyph(snap.items[0]!)).toBe('media');
  });

  it('a page opens in Lobstack’s browser, in the person’s own when the click asks, and says so when it cannot', async () => {
    const errors: string[] = [];
    followLink({ kind: 'external', url: 'https://higgsfield.ai/create' }, (t) => errors.push(t));
    followLink({ kind: 'external', url: 'https://higgsfield.ai/mine' }, (t) => errors.push(t), 'yours');
    await Promise.resolve();
    expect(opened.urls).toEqual(['https://higgsfield.ai/create', 'https://higgsfield.ai/mine']);
    expect(opened.where).toEqual(['lobstack', 'yours']);
    opened.fail = true;
    followLink({ kind: 'external', url: 'https://higgsfield.ai/x' }, (t) => errors.push(t));
    followLink({ kind: 'external', url: 'https://higgsfield.ai/y' }, (t) => errors.push(t), 'yours');
    await new Promise((r) => setTimeout(r, 0));
    expect(errors).toEqual([
      'Could not open https://higgsfield.ai/x in Lobstack’s browser: the system refused.',
      'Could not open https://higgsfield.ai/y in your browser: the system refused.',
    ]);
  });

  it('a plain click means Lobstack’s browser; ⌘, Ctrl or Shift means the person’s own', () => {
    expect(browserFor({})).toBe('lobstack');
    expect(browserFor({ metaKey: true })).toBe('yours');
    expect(browserFor({ ctrlKey: true })).toBe('yours');
    expect(browserFor({ shiftKey: true })).toBe('yours');
  });

  it('in the desktop app, any other _blank web link goes to Lobstack’s browser; the daemon’s own links do not', () => {
    let handler: ((e: unknown) => void) | null = null;
    const doc = { addEventListener: (_t: string, h: (e: unknown) => void) => (handler = h), removeEventListener: () => undefined } as unknown as Document;
    installExternalLinks(doc);
    const click = (href: string, keys: { metaKey?: boolean } = {}) => {
      let prevented = false;
      handler!({
        defaultPrevented: false,
        button: 0,
        ...keys,
        target: { closest: () => ({ getAttribute: () => href }) },
        preventDefault: () => (prevented = true),
      });
      return prevented;
    };
    expect(click('https://docs.example.com/page')).toBe(true);
    expect(click('http://127.0.0.1:8787/attachments/abc')).toBe(false);
    expect(click('/relative')).toBe(false);
    expect(click('https://docs.example.com/other', { metaKey: true })).toBe(true);
  });
});

describe('what the canvas shows', () => {
  it('a video has its controls, a first frame to show, and never plays on its own', () => {
    const html = renderToStaticMarkup(<VideoView url="blob:x/1" />);
    expect(html).toContain('<video controls="" preload="metadata" playsinline="" src="blob:x/1#t=0.1">');
    expect(html).not.toMatch(/autoplay/i);
  });

  it('a link it cannot show keeps the address and the way out on screen', () => {
    const html = renderToStaticMarkup(
      <LinkView url="https://images.example.com/ref.jpg" error="That link could not be shown here: the server answered HTTP 403." onOpen={() => undefined} onCopy={() => undefined} />,
    );
    expect(html).toContain('This link can’t be shown here');
    expect(html).toContain('The server answered HTTP 403.');
    expect(html).not.toContain('could not be shown here:');
    expect(html).toContain('Open in Your Browser');
    expect(html).toContain('Copy link');
    expect(html).toContain('>https://images.example.com/ref.jpg</p>');
  });
});

describe('pages that need the person’s own browser (0.11.9)', () => {
  it('the Lobstack Console, Billing and Top up above all, go to the person’s browser', () => {
    expect(needsYourBrowser('https://www.lobstack.ai/dashboard/settings?tab=billing&topup=open')).toBe(true);
    expect(needsYourBrowser('https://lobstack.ai/dashboard/settings?tab=billing')).toBe(true);
    expect(needsYourBrowser('https://www.lobstack.ai/dashboard')).toBe(true);
  });

  it('the rest of lobstack.ai, and look-alike hosts, do not', () => {
    expect(needsYourBrowser('https://www.lobstack.ai/docs')).toBe(false);
    expect(needsYourBrowser('https://www.lobstack.ai/dashboards-are-great')).toBe(false);
    expect(needsYourBrowser('https://lobstack.ai.example.com/dashboard')).toBe(false);
    expect(needsYourBrowser('https://example.com/dashboard')).toBe(false);
    expect(needsYourBrowser('not a url')).toBe(false);
  });
});
