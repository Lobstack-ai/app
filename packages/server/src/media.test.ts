import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { downloadMedia, findMedia, hasMediaExtension, mediaFileName, nameFromUrl, sniffMedia, titleFromPrompt, urlsInText } from './media.js';
import { captureMedia, captureMemory, type CaptureFile } from './mediaCapture.js';

/*
 * Media capture (2026-10-04): what counts as media in a connector result,
 * what the bytes really are, and what may be fetched at all. The orchestrator
 * half -- files posted under the reply, the model told their names -- is in
 * mediaCapture.integration.test.ts.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
/* `....ftypisom`: the first box of an ordinary MP4. */
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(400, 2)]);
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(100, 2)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(100, 3)]);
const HTML = Buffer.from('<!doctype html><html><body><script>alert(1)</script></body></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect/></svg>');

describe('sniffMedia', () => {
  it('names images, videos and sound by their first bytes', () => {
    expect(sniffMedia(PNG)).toEqual({ kind: 'image', mediaType: 'image/png', ext: 'png' });
    expect(sniffMedia(JPEG)?.mediaType).toBe('image/jpeg');
    expect(sniffMedia(Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)]))?.mediaType).toBe('image/gif');
    expect(sniffMedia(Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(20)]))?.mediaType).toBe('image/webp');
    expect(sniffMedia(MP4)).toEqual({ kind: 'video', mediaType: 'video/mp4', ext: 'mp4' });
    expect(sniffMedia(MOV)?.mediaType).toBe('video/quicktime');
    expect(sniffMedia(WEBM)?.mediaType).toBe('video/webm');
    expect(sniffMedia(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(40)]))?.kind).toBe('audio');
  });

  it('refuses documents, whatever they are called: HTML, SVG, JSON, text', () => {
    for (const b of [HTML, SVG, Buffer.from('{"url":"https://x.test/a.png"}'), Buffer.from('just some text, long enough')]) {
      expect(sniffMedia(b)).toBeNull();
    }
  });
});

describe('finding media in a result', () => {
  it('takes media URLs from prose, without the punctuation after them, and ignores the rest', () => {
    const text = 'Done! Your image: https://cdn.example.com/u/1/unicorn.png. Page: https://example.com/gallery and https://cdn.example.com/v.mp4?sig=abc).';
    expect(urlsInText(text)).toContain('https://cdn.example.com/u/1/unicorn.png');
    expect(findMedia(text)).toEqual([
      { from: 'url', url: 'https://cdn.example.com/u/1/unicorn.png', confirmed: true, prompt: null },
      { from: 'url', url: 'https://cdn.example.com/v.mp4?sig=abc', confirmed: true, prompt: null },
    ]);
  });

  it('reads JSON results: media-named fields are guesses, extensions are sure, thumbnails are skipped, the prompt comes along', () => {
    const job = {
      jobs: [
        {
          id: 'job_1',
          status: 'completed',
          prompt: 'A unicorn coloring page, thick outlines',
          results: { raw: { url: 'https://d8j0ntlcm91z4.cloudfront.net/user/hf_abc' } },
          thumbnail_url: 'https://d8j0ntlcm91z4.cloudfront.net/user/hf_abc_thumb.webp',
          page: 'https://higgsfield.ai/job/job_1',
        },
        { id: 'job_2', video: 'https://cdn.higgsfield.ai/out/clip.mp4' },
      ],
    };
    const found = findMedia({ content: [{ type: 'text', text: JSON.stringify(job) }] });
    expect(found).toEqual([
      { from: 'url', url: 'https://d8j0ntlcm91z4.cloudfront.net/user/hf_abc', confirmed: false, prompt: 'A unicorn coloring page, thick outlines' },
      { from: 'url', url: 'https://cdn.higgsfield.ai/out/clip.mp4', confirmed: true, prompt: null },
    ]);
  });

  it('reads MCP blocks: image and audio data, resource links, embedded files, structuredContent', () => {
    const result = {
      content: [
        { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' },
        { type: 'resource_link', uri: 'https://cdn.example.com/a', mimeType: 'video/mp4', name: 'a' },
        { type: 'resource', resource: { uri: 'file:///x', mimeType: 'image/jpeg', blob: JPEG.toString('base64') } },
        { type: 'resource_link', uri: 'file:///etc/passwd' },
      ],
      structuredContent: { output: ['https://cdn.example.com/b.webp'] },
    };
    const found = findMedia(result);
    expect(found.map((c) => (c.from === 'url' ? c.url : c.label))).toEqual([
      'an image block',
      'https://cdn.example.com/a',
      'an embedded file',
      'https://cdn.example.com/b.webp',
    ]);
    expect(found[1]).toMatchObject({ confirmed: true });
  });

  it('lists each URL once, upgraded to sure when any mention of it is', () => {
    const text = JSON.stringify({ url: 'https://cdn.example.com/x', note: 'see https://cdn.example.com/x.png' }) + '';
    const found = findMedia({ content: [{ type: 'text', text }, { type: 'text', text }] });
    expect(found.filter((c) => c.from === 'url' && c.url === 'https://cdn.example.com/x')).toHaveLength(1);
    expect(found.filter((c) => c.from === 'url' && c.url === 'https://cdn.example.com/x.png')).toHaveLength(1);
  });

  it('names files from the prompt, uniquely, with the real extension', () => {
    expect(titleFromPrompt('A unicorn coloring page. Thick outlines, no shading.')).toBe('A unicorn coloring page.');
    expect(mediaFileName('A unicorn coloring page.', 'abcdef0123', 'png')).toBe('a-unicorn-coloring-page-abcdef.png');
    expect(nameFromUrl('https://cdn.example.com/out/sunset_beach.mp4')).toBe('sunset beach');
    expect(nameFromUrl('https://cdn.example.com/3f2a9c1e-77aa-4b1c-9d0e-1234567890ab.png')).toBeNull();
    expect(hasMediaExtension('https://x.test/a.PNG?w=200')).toBe(true);
    expect(hasMediaExtension('https://x.test/a?format=png')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Downloading, against a real server                                   */
/* ------------------------------------------------------------------ */

let server: Server;
let base: string;
let port: number;
const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>();
const send = (type: string, body: Buffer, extra: Record<string, string> = {}) => (_req: IncomingMessage, res: ServerResponse) => {
  res.writeHead(200, { 'content-type': type, 'content-length': String(body.length), ...extra });
  res.end(body);
};

beforeAll(async () => {
  routes.set('/unicorn.png', send('image/png', PNG));
  routes.set('/clip.mp4', send('video/mp4', MP4));
  routes.set('/fake.png', send('image/png', HTML));
  routes.set('/picture.svg', send('image/svg+xml', SVG));
  routes.set('/sneaky.png', send('application/octet-stream', SVG));
  routes.set('/page', send('text/html', HTML));
  routes.set('/big.png', send('image/png', Buffer.concat([PNG, Buffer.alloc(5000)])));
  routes.set('/big-chunked.png', (_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png' });
    res.write(PNG);
    res.end(Buffer.alloc(5000));
  });
  routes.set('/missing.png', (_req, res) => {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('nope');
  });
  routes.set('/to-private.png', (_req, res) => {
    res.writeHead(302, { location: `http://127.0.0.1:${port}/unicorn.png` });
    res.end();
  });
  server = createServer((req, res) => {
    const handler = routes.get((req.url ?? '').split('?')[0] ?? '');
    if (handler) handler(req, res);
    else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const local = { allowPrivate: true, timeoutMs: 5000 };

describe('downloadMedia', () => {
  it('fetches a picture and a video, typed by their bytes', async () => {
    const img = await downloadMedia(`${base}/unicorn.png`, true, local);
    expect(img.sniffed.mediaType).toBe('image/png');
    expect(img.data.equals(PNG)).toBe(true);
    const vid = await downloadMedia(`${base}/clip.mp4`, true, local);
    expect(vid.sniffed).toMatchObject({ kind: 'video', mediaType: 'video/mp4' });
  });

  it('refuses an HTML page dressed as a .png, and SVG however it is served', async () => {
    await expect(downloadMedia(`${base}/fake.png`, true, local)).rejects.toThrow(/not a picture, video or sound/);
    await expect(downloadMedia(`${base}/picture.svg`, true, local)).rejects.toThrow(/SVG/);
    await expect(downloadMedia(`${base}/sneaky.png`, true, local)).rejects.toThrow(/not a picture, video or sound/);
  });

  it('refuses a guessed address whose server says it is a page, before reading it', async () => {
    await expect(downloadMedia(`${base}/page`, false, local)).rejects.toThrow(/text\/html, not a picture/);
  });

  it('refuses past the size cap, by the header and while streaming', async () => {
    const caps = { image: 1000 };
    await expect(downloadMedia(`${base}/big.png`, true, { ...local, caps: { image: 1000, video: 1000, audio: 1000 } })).rejects.toThrow(/larger than/);
    await expect(downloadMedia(`${base}/big-chunked.png`, true, { ...local, caps })).rejects.toThrow(/larger than 0 MB|larger than/);
  });

  it('says what an error status was', async () => {
    await expect(downloadMedia(`${base}/missing.png`, true, local)).rejects.toThrow(/HTTP 404/);
  });

  it('refuses private and loopback addresses by default: a literal, a name, and a redirect from an allowed host', async () => {
    await expect(downloadMedia(`${base}/unicorn.png`, true, { timeoutMs: 5000 })).rejects.toThrow(/private or local network/);
    await expect(downloadMedia(`http://localhost:${port}/unicorn.png`, true, { timeoutMs: 5000 })).rejects.toThrow(/private or local network/);
    await expect(downloadMedia('http://169.254.169.254/latest/meta-data/x.png', true, { timeoutMs: 5000 })).rejects.toThrow(/private or local network/);
    /* `localhost` is let through for the first hop only; the redirect lands on 127.0.0.1 and is refused there. */
    const firstHopOnly = { timeoutMs: 5000, allowPrivate: (host: string) => host === 'localhost' };
    await expect(downloadMedia(`http://localhost:${port}/unicorn.png`, true, firstHopOnly)).resolves.toBeTruthy();
    await expect(downloadMedia(`http://localhost:${port}/to-private.png`, true, firstHopOnly)).rejects.toThrow(/private or local network/);
  });

  it('refuses schemes other than http and https', async () => {
    await expect(downloadMedia('file:///etc/passwd', true, local)).rejects.toThrow(/Only http and https/);
    await expect(downloadMedia('ftp://example.com/a.png', true, local)).rejects.toThrow(/Only http and https/);
  });
});

describe('captureMedia', () => {
  function deps() {
    const posted: CaptureFile[] = [];
    return {
      posted,
      deps: {
        memory: captureMemory(),
        download: local,
        publish: async (f: CaptureFile) => {
          posted.push(f);
          return { ok: true as const, name: f.name };
        },
      },
    };
  }

  it('posts each file once per run, named after the prompt, and tells the model the name', async () => {
    const { posted, deps: d } = deps();
    await captureMedia({ server: 'higgsfield', tool: 'generate_image', args: { prompt: 'A unicorn coloring page' }, result: { content: [{ type: 'text', text: '{"job_id":"j1","status":"queued"}' }] } }, d);
    expect(posted).toHaveLength(0);
    const result = { content: [{ type: 'text', text: JSON.stringify({ status: 'completed', results: { raw: { url: `${base}/unicorn.png` } } }) }] };
    const note = await captureMedia({ server: 'higgsfield', tool: 'jobs_wait', args: { ids: ['j1'] }, result }, d);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ title: 'A unicorn coloring page', mediaType: 'image/png', meta: { connector: 'higgsfield', tool: 'jobs_wait', sourceUrl: `${base}/unicorn.png` } });
    expect(posted[0]!.name).toMatch(/^a-unicorn-coloring-page-[0-9a-f]{6}\.png$/);
    expect(note).toContain(`Saved and shown to the person: "${posted[0]!.name}"`);
    expect(note).toMatch(/Do not redraw, trace or recreate it/);

    /* The gallery call returns the same URL: no second file. */
    const again = await captureMedia({ server: 'higgsfield', tool: 'show_generation_by_ids', args: {}, result }, d);
    expect(posted).toHaveLength(1);
    expect(again).toContain('is already in the conversation');
  });

  it('reports a file that could not be brought in, in one line, and stays quiet about a guess that was a page', async () => {
    const { posted, deps: d } = deps();
    const note = await captureMedia(
      { server: 'acme', tool: 'make', args: {}, result: `Here: ${base}/fake.png and also {"url": "${base}/page"}` },
      d,
    );
    expect(posted).toHaveLength(0);
    expect(note).toBe(
      `Media in this result, handled by Lobstack:\n- Could not bring ${base}/fake.png into the conversation: its contents are not a picture, video or sound this app can show. The link still works.`,
    );
    expect(await captureMedia({ server: 'acme', tool: 'make', args: {}, result: { content: [{ type: 'text', text: JSON.stringify({ url: `${base}/page` }) }] } }, d)).toBeNull();
  });

  it('takes an image block as it is, and refuses an SVG block', async () => {
    const { posted, deps: d } = deps();
    const note = await captureMedia(
      {
        server: 'acme',
        tool: 'draw',
        args: { prompt: 'Sunset' },
        result: { content: [{ type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' }, { type: 'image', data: SVG.toString('base64'), mimeType: 'image/svg+xml' }] },
      },
      d,
    );
    expect(posted.map((p) => p.mediaType)).toEqual(['image/png']);
    expect(note).toMatch(/Could not bring an image block into the conversation: its contents are not/);
  });

  it('carries on when the thread will not take the file, saying why', async () => {
    const memory = captureMemory();
    const note = await captureMedia(
      { server: 'acme', tool: 'make', args: {}, result: `${base}/unicorn.png` },
      { memory, download: local, publish: async () => ({ ok: false as const, error: 'You have already posted 10 files in this run, which is the most.' }) },
    );
    expect(note).toMatch(/already posted 10 files/);
    expect(note).toMatch(/The link still works/);
  });
});
