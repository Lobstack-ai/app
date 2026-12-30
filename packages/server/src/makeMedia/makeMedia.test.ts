import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MakerId } from '@harness/core';
import { MakeError, MakeMedia, ownMaker, type MakeMediaOptions, type MakerKey, type MakeRequest } from './index.js';

/*
 * Every company against a real server on this computer that answers as its own
 * pages say it does (read 2026-12-30). A second server stands in
 * for the hosts finished files are kept on: what reaches it must never carry
 * a key. No real key was ever used here.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 9)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(900, 4)]);
const HTML = Buffer.from('<!doctype html><title>Sorry</title><p>This is not a picture at all</p>');
const B64 = PNG.toString('base64');
const KEY = 'sk-very-secret-0123456789';

interface Seen {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown> | null;
}
type Reply = { status?: number; json?: unknown; bytes?: Buffer; to?: string; hang?: boolean };

let company: Server;
let files: Server;
let base: string;
let cdn: string;
let seen: Seen[];
let fetched: Seen[];
let answer: (r: Seen) => Reply | undefined;
let file: (r: Seen) => Reply;

const listen = async (into: () => Seen[], reply: (r: Seen) => Reply | undefined): Promise<[Server, string]> => {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(parts).toString();
      const r: Seen = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null };
      into().push(r);
      const a = reply(r) ?? { status: 404, json: { error: { message: `nothing at ${r.path}` } } };
      if (a.hang) return;
      if (a.to) return void res.writeHead(302, { location: a.to }).end();
      if (a.bytes) return void res.writeHead(a.status ?? 200, { 'content-type': 'application/octet-stream' }).end(a.bytes);
      res.writeHead(a.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(a.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return [server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`];
};

beforeAll(async () => {
  [company, base] = await listen(() => seen, (r) => answer(r));
  [files, cdn] = await listen(() => fetched, (r) => file(r));
});
afterAll(() => {
  for (const s of [company, files]) {
    s.closeAllConnections();
    s.close();
  }
});

let connected: MakerId[];
let credit: { left: number; held: number; spent: number[]; keepPrivate: boolean };
beforeEach(() => {
  seen = [];
  fetched = [];
  answer = () => undefined;
  file = (r) => ({ bytes: r.path.endsWith('.mp4') ? MP4 : PNG });
  connected = [];
  credit = { left: 25, held: 0, spent: [], keepPrivate: false };
});

async function media(ids: MakerId[], over: Partial<MakeMediaOptions> = {}): Promise<MakeMedia> {
  connected = ids;
  const m = new MakeMedia({
    keys: async () => connected.map((id): MakerKey => ({ id, key: KEY, baseUrl: `${base}/v1`, planName: null })),
    hereOnly: () => false,
    credits: { leftUsd: () => credit.left - credit.held, hold: (n) => ((credit.held += n), () => void (credit.held -= n)), spent: (n) => void credit.spent.push(n), keepPrivate: () => credit.keepPrivate },
    at: Object.fromEntries((['openai', 'googlegemini', 'x', 'openrouter', 'huggingface', 'minimax'] as const).map((id) => [id, base])),
    hub: base,
    download: { allowPrivate: true, timeoutMs: 5000 },
    pause: () => 1,
    ...over,
  });
  await m.look();
  return m;
}
const want = (o: Partial<MakeRequest> = {}): MakeRequest => ({ kind: 'image', prompt: 'A red bicycle', shape: 'wide', seconds: 6, pictures: [], ...o });
const cat = { name: 'cat.png', mediaType: 'image/png', data: PNG };
const CAT = `data:image/png;base64,${B64}`;
const go = new AbortController().signal;
const failure = async (p: Promise<unknown>): Promise<MakeError> => p.then(() => Promise.reject(new Error('it was made')), (e: unknown) => e as MakeError);

/** How each company answers when all goes well, for a picture, an edit and a video. */
const GOOD: Record<MakerId, (r: Seen) => Reply | undefined> = {
  openai: (r) => (/^\/v1\/images\/(generations|edits)$/.test(r.path) ? { json: { data: [{ b64_json: B64 }], usage: {} } } : undefined),
  googlegemini: (r) => {
    if (r.path === '/v1beta/interactions') {
      const video = (r.body!['response_format'] as { type: string }).type === 'video';
      return { json: { steps: [{ type: 'thought' }, { type: 'model_output', content: [video ? { type: 'video', mime_type: 'video/mp4', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc-1:download?alt=media' } : { type: 'image', mime_type: 'image/png', data: B64 }] }] } };
    }
    if (r.path === '/v1beta/files/abc-1') return { json: { state: seen.filter((x) => x.path === r.path).length > 1 ? 'ACTIVE' : 'PROCESSING' } };
    return r.path === '/v1beta/files/abc-1:download?alt=media' ? { bytes: MP4 } : undefined;
  },
  x: (r) => {
    if (/^\/v1\/images\//.test(r.path)) return { json: { data: [{ b64_json: B64 }], usage: { cost_in_usd_ticks: 450_000_000 } } };
    if (r.path === '/v1/videos/generations') return { json: { request_id: 'vid_1' } };
    return r.path === '/v1/videos/vid_1' ? { json: seen.filter((x) => x.path === r.path).length > 2 ? { status: 'done', video: { url: `${cdn}/out.mp4`, respect_moderation: true } } : { status: 'pending' } } : undefined;
  },
  openrouter: (r) => {
    if (r.path === '/api/v1/images') return { json: { data: [{ b64_json: B64, media_type: 'image/png' }], usage: { cost: 0.0312 } } };
    if (r.path === '/api/v1/videos') return { status: 202, json: { id: 'job-9', polling_url: `${cdn}/steal`, status: 'pending' } };
    if (r.path === '/api/v1/videos/job-9') return { json: seen.filter((x) => x.path === r.path).length > 1 ? { status: 'completed', unsigned_urls: [`${cdn}/steal`], usage: { cost: 0.41 } } : { status: 'in_progress' } };
    return r.path === '/api/v1/videos/job-9/content?index=0' ? { bytes: MP4 } : undefined;
  },
  huggingface: (r) => {
    const model = /^\/api\/models\/([^?]+)/.exec(r.path)?.[1];
    if (model) return { json: { inferenceProviderMapping: { 'fal-ai': { status: 'live', providerId: { 'Tongyi-MAI/Z-Image-Turbo': 'fal-ai/z-image/turbo', 'black-forest-labs/FLUX.2-klein-4B': 'fal-ai/flux-2/klein/4b/distilled/edit', 'Wan-AI/Wan2.2-TI2V-5B': 'fal-ai/wan/v2.2-5b/text-to-video', 'MiniMaxAI/MiniMax-H3': 'minimax/h3/image-to-video' }[model] } } } };
    if (r.method === 'POST' && r.path.startsWith('/fal-ai/')) return { json: { request_id: 'q1', status: 'IN_QUEUE', response_url: `${cdn}/fal-ai/some/requests/q1` } };
    if (r.path === '/fal-ai/fal-ai/some/requests/q1/status?_subdomain=queue') return { json: { status: seen.filter((x) => x.path === r.path).length > 1 ? 'COMPLETED' : 'IN_PROGRESS' } };
    if (r.path === '/fal-ai/fal-ai/some/requests/q1?_subdomain=queue') return { json: seen.some((x) => /video/.test(x.path)) ? { video: { url: `${cdn}/out.mp4` } } : { images: [{ url: `${cdn}/out.png` }], has_nsfw_concepts: [false] } };
    return undefined;
  },
  minimax: (r) => {
    if (/^\/v1\/images\//.test(r.path)) return { json: { data: [{ b64_json: B64, size: '2048x1152' }] } };
    if (r.path === '/v2/video_generation') return { json: { task_id: '77' } };
    return r.path === '/v2/query/video_generation/77' ? { json: { task: seen.filter((x) => x.path === r.path).length > 1 ? { status: 'succeeded', content: { url: `${cdn}/out.mp4` } } : { status: 'running' } } } : undefined;
  },
};
const ALL = Object.keys(GOOD) as MakerId[];
const VIDEO = ALL.filter((id) => id !== 'openai');

describe('each company, when all goes well', () => {
  it.each(ALL)('%s makes a picture, and one from a picture', async (id) => {
    answer = GOOD[id];
    const m = await media([id]);
    const made = await m.make(id, want(), go);
    expect(made.sniffed.mediaType).toBe('image/png');
    expect(made.data.equals(PNG)).toBe(true);
    seen = [];
    await m.make(id, want({ pictures: [cat], prompt: 'Make it night' }), go);
    const sent = seen.filter((r) => r.method === 'POST');
    /* Sent once, with the picture in it. */
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.body)).toContain(B64);
  });

  it.each(VIDEO)('%s makes a video, and one that starts from a picture', async (id) => {
    answer = GOOD[id];
    const m = await media([id]);
    const made = await m.make(id, want({ kind: 'video' }), go);
    expect(made.sniffed.mediaType).toBe('video/mp4');
    expect(made.data.equals(MP4)).toBe(true);
    seen = [];
    await m.make(id, want({ kind: 'video', pictures: [cat] }), go);
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(JSON.stringify(seen.find((r) => r.method === 'POST')!.body)).toContain(B64);
  });

  it('asks in each company’s own words', async () => {
    const sent = async (id: MakerId, r: MakeRequest): Promise<Seen> => {
      answer = GOOD[id];
      seen = [];
      await (await media([id])).make(id, r, go);
      return seen.find((x) => x.method === 'POST')!;
    };
    const video = want({ kind: 'video' });
    expect(await sent('openai', want())).toMatchObject({ path: '/v1/images/generations', body: { model: 'gpt-image-2.6-flare', prompt: 'A red bicycle', size: '1536x1024', quality: 'medium', output_format: 'png', n: 1 } });
    expect(await sent('openai', want({ pictures: [cat] }))).toMatchObject({ path: '/v1/images/edits', body: { images: [{ image_url: CAT }] } });
    const google = await sent('googlegemini', want({ shape: 'tall' }));
    expect(google.body).toMatchObject({ model: 'gemini-nano-banana-3', input: [{ type: 'text', text: 'A red bicycle' }], response_format: { type: 'image', aspect_ratio: '9:16', image_size: '1K', mime_type: 'image/png' } });
    expect(google.headers['x-goog-api-key']).toBe(KEY);
    expect((await sent('googlegemini', video)).body).toMatchObject({ model: 'gemini-omni-1.2-flash', input: 'A red bicycle', response_format: { type: 'video', duration: '6s', aspect_ratio: '16:9', resolution: '720p', delivery: 'uri' } });
    expect(await sent('x', want({ pictures: [cat] }))).toMatchObject({ path: '/v1/images/edits', body: { model: 'grok-imagine-image-2.0', response_format: 'b64_json', image: { url: CAT, type: 'image_url' } } });
    expect((await sent('x', video)).body).toMatchObject({ model: 'grok-imagine-video-1.5-lite', duration: 6, aspect_ratio: '16:9', resolution: '720p' });
    expect((await sent('openrouter', want({ pictures: [cat] }))).body).toMatchObject({ model: 'google/gemini-nano-banana-3', resolution: '1K', aspect_ratio: '16:9', input_references: [{ type: 'image_url', image_url: { url: CAT } }] });
    const or = await sent('openrouter', want({ kind: 'video', pictures: [cat] }));
    expect(or.body).toMatchObject({ model: 'google/gemini-omni-1.2-flash', duration: 6, frame_images: [{ type: 'image_url', image_url: { url: CAT }, frame_type: 'first_frame' }] });
    expect(or.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await sent('huggingface', want())).toMatchObject({ path: '/fal-ai/fal-ai/z-image/turbo?_subdomain=queue', body: { image_size: 'landscape_16_9' } });
    expect(await sent('huggingface', video)).toMatchObject({ path: '/fal-ai/fal-ai/wan/v2.2-5b/text-to-video?_subdomain=queue', body: { num_frames: 145, frames_per_second: 24, resolution: '720p', aspect_ratio: '16:9' } });
    expect(await sent('minimax', want())).toMatchObject({ path: '/v1/images/generations', body: { model: 'MiniMax-H3-Image', aspect_ratio: '16:9', area: '2K', response_format: 'b64_json' } });
    expect((await sent('minimax', want({ kind: 'video', pictures: [cat] }))).body).toMatchObject({ model: 'MiniMax-H3', resolution: '768P', duration: 6, content: [{ type: 'text' }, { type: 'image_url', image_url: { url: CAT }, role: 'first_frame' }] });
  });

  it('takes the price a company gives, and no other', async () => {
    const usd = async (id: MakerId, kind: 'image' | 'video'): Promise<number | null> => {
      answer = GOOD[id];
      seen = [];
      return (await (await media([id])).make(id, want({ kind }), go)).usd;
    };
    expect(await usd('openrouter', 'image')).toBe(0.0312);
    expect(await usd('openrouter', 'video')).toBe(0.41);
    expect(await usd('x', 'image')).toBeCloseTo(0.045);
    expect(await usd('openai', 'image')).toBeNull();
  });
});

describe('where a key goes', () => {
  it.each(VIDEO)('%s: only to the company, never to where the file is kept or to an address in an answer', async (id) => {
    answer = GOOD[id];
    const m = await media([id]);
    await m.make(id, want({ kind: 'video' }), go);
    seen = [];
    await m.make(id, want(), go);
    expect(fetched.every((r) => !JSON.stringify(r.headers).includes(KEY))).toBe(true);
    /* An address in an answer is never asked with the key, and OpenRouter's not at all. */
    expect(fetched.some((r) => r.path === '/steal')).toBe(false);
  });

  it('asks Hugging Face what a model is called without the key', async () => {
    answer = GOOD.huggingface;
    await (await media(['huggingface'])).make('huggingface', want(), go);
    const asked = seen.find((r) => r.path.startsWith('/api/models/'))!;
    expect(JSON.stringify(asked.headers)).not.toContain(KEY);
  });

  it('a file sent on to another host is fetched there without the key', async () => {
    answer = (r) => (r.path.includes('/content') ? { to: `${cdn}/out.mp4` } : GOOD.openrouter(r));
    const made = await (await media(['openrouter'])).make('openrouter', want({ kind: 'video' }), go);
    expect(made.data.equals(MP4)).toBe(true);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.headers.authorization).toBeUndefined();
  });

  it('a call sent on to another host is not followed', async () => {
    answer = () => ({ to: `${cdn}/v1/images/generations` });
    expect((await failure((await media(['openai'])).make('openai', want(), go))).why).toBe('failed');
    expect(fetched).toEqual([]);
  });

  it('a key saved for another address is not the company’s, so it isn’t used', async () => {
    const m = await media(['openai'], { keys: async () => [{ id: 'openai', key: KEY, baseUrl: 'https://proxy.example/v1', planName: null }] });
    expect(m.can('image')).toBe(false);
    expect((await failure(m.make('openai', want(), go))).message).toContain('isn’t connected');
    expect(seen).toEqual([]);
  });

  it('is in no error, even when the company quotes it back', async () => {
    for (const id of ALL) {
      for (const status of [400, 401, 403, 404, 422, 429, 500]) {
        answer = (r) => (r.path.startsWith('/api/models/') ? GOOD.huggingface(r) : { status, json: { error: { message: `Bad request with ${KEY} in it` } } });
        const e = await failure((await media([id])).make(id, want(), go));
        expect(e).toBeInstanceOf(MakeError);
        expect(e.message).not.toContain(KEY);
      }
    }
  });
});

describe('when a company says no', () => {
  const no = async (id: MakerId, reply: (r: Seen) => Reply | undefined, r = want()): Promise<{ e: MakeError; m: MakeMedia }> => {
    answer = (x) => reply(x) ?? GOOD[id](x);
    const m = await media([id]);
    return { e: await failure(m.make(id, r, go)), m };
  };
  const post = (a: Reply) => (r: Seen) => (r.method === 'POST' ? a : undefined);
  const video = want({ kind: 'video' });

  it('against its rules', async () => {
    const cases: Array<[MakerId, (r: Seen) => Reply | undefined, MakeRequest?]> = [
      ['openai', post({ status: 400, json: { error: { type: 'image_generation_user_error', code: 'moderation_blocked', message: 'no' } } })],
      ['googlegemini', post({ status: 400, json: { error: { code: 'prohibited_content', message: 'no' } } })],
      ['x', post({ json: { data: [{ respect_moderation: false }] } })],
      ['x', (r) => (r.path === '/v1/videos/vid_1' ? { json: { status: 'failed', error: { code: 'invalid_argument', message: 'no' } } } : undefined), video],
      ['x', (r) => (r.path === '/v1/videos/vid_1' ? { json: { status: 'done', video: { url: `${cdn}/out.mp4`, respect_moderation: false } } } : undefined), video],
      ['openrouter', post({ status: 403, json: { error: { message: 'flagged' } } })],
      ['openrouter', (r) => (r.path === '/api/v1/videos/job-9' ? { json: { status: 'failed', error: 'Generated video rejected by content moderation.' } } : undefined), video],
      ['minimax', post({ status: 422, json: { type: 'error', error: { type: 'unprocessable_entity_error', message: 'input new_sensitive (1026)' } } })],
      ['minimax', post({ json: { data: [{ error: { code: '1027' } }] } })],
      ['minimax', (r) => (r.path.startsWith('/v2/query') ? { json: { task: { status: 'failed', error: { code: '1026' } } } } : undefined), video],
    ];
    for (const [id, reply, r] of cases) {
      const { e, m } = await no(id, reply, r);
      expect(e.why, `${id}: ${e.message}`).toBe('rules');
      /* A no to one picture says nothing about the next. */
      expect(m.can(r?.kind ?? 'image')).toBe(true);
    }
  });

  it('a black picture is a no, not a picture', async () => {
    const { e } = await no('huggingface', (r) => (r.path.endsWith('/q1?_subdomain=queue') ? { json: { images: [{ url: `${cdn}/black.png` }], has_nsfw_concepts: [true] } } : undefined));
    expect(e.why).toBe('rules');
    expect(fetched).toEqual([]);
  });

  it('a plan without video is remembered, and the next company is only offered', async () => {
    answer = post({ status: 403, json: { type: 'error', error: { message: 'plan tier (2068)' } } });
    const m = await media(['minimax', 'googlegemini']);
    expect(m.plan(video, null)).toMatchObject({ maker: 'minimax', cost: 'about $0.48 of your plan’s allowance' });
    const e = await failure(m.make('minimax', video, go));
    expect(e).toMatchObject({ why: 'not_included', message: 'Your MiniMax plan doesn’t include video.' });
    expect(seen).toHaveLength(1);
    expect(m.plan(video, null)).toMatchObject({ maker: 'googlegemini', cost: 'about $0.42' });
    /* Its pictures are still in the plan. */
    expect(m.plan(want(), null)).toMatchObject({ maker: 'minimax' });
    expect(m.makes('minimax')).toEqual({ kinds: ['image'], needs: null });
    connected = ['minimax'];
    await m.look();
    expect(m.plan(video, null)).toEqual({ none: 'None of the companies you’ve connected can make this video. Your MiniMax plan doesn’t include video. Google Gemini, xAI, OpenRouter and Hugging Face can. Connect one in Settings, Models and Plans.' });
  });

  it('billing that is off, and money that ran out', async () => {
    expect((await no('googlegemini', post({ status: 429, json: { error: { code: 'resource_exhausted', message: 'Not available on the free tier' } } }))).e.why).toBe('not_included');
    expect((await no('openai', post({ status: 403, json: { error: { message: 'verify' } } }))).e.why).toBe('not_included');
    expect((await no('openai', post({ status: 429, json: { error: { code: 'insufficient_quota' } } }))).e.why).toBe('ran_out');
    expect((await no('openrouter', post({ status: 402, json: {} }))).e.why).toBe('ran_out');
    expect((await no('huggingface', post({ status: 402, json: {} }))).e.why).toBe('ran_out');
    expect((await no('minimax', post({ status: 429, json: { error: { message: 'usage limit (2056)' } } }))).e.why).toBe('ran_out');
  });

  it('an allowance that ran out is asked about again later', async () => {
    let now = 1_000_000;
    answer = post({ status: 402, json: {} });
    const m = await media(['huggingface'], { now: () => now });
    await failure(m.make('huggingface', want(), go));
    expect(m.can('image')).toBe(false);
    now += 31 * 60_000;
    expect(m.can('image')).toBe(true);
  });

  it('a key it doesn’t know, however it says so, until there is another', async () => {
    const cases: Array<[MakerId, Reply]> = [
      ['openai', { status: 401, json: { error: { code: 'invalid_api_key', message: `Incorrect API key provided: ${KEY}` } } }],
      ['googlegemini', { status: 400, json: { error: { code: 400, details: [{ reason: 'API_KEY_INVALID' }] } } }],
      ['x', { status: 400, json: { error: `Incorrect API key provided: ${KEY}` } }],
      ['openrouter', { status: 401, json: {} }],
      ['huggingface', { status: 401, json: {} }],
      ['minimax', { json: { base_resp: { status_code: 1004, status_msg: 'login fail' } } }],
    ];
    for (const [id, reply] of cases) {
      const { e, m } = await no(id, post(reply));
      expect(e.why, id).toBe('bad_key');
      expect(e.message).not.toContain('secret');
      expect(m.can('image'), id).toBe(false);
    }
    let key = KEY;
    answer = post({ status: 401, json: {} });
    const m = await media(['openai'], { keys: async () => [{ id: 'openai', key, baseUrl: base, planName: null }] });
    await failure(m.make('openai', want(), go));
    expect(m.can('image')).toBe(false);
    key = 'another';
    await m.look();
    expect(m.can('image')).toBe(true);
  });
});

describe('a call that costs money is sent once', () => {
  it.each(ALL)('%s: its own failure may still have been charged for, and that is said', async (id) => {
    answer = (r) => (r.method === 'POST' ? { status: 503, json: {} } : GOOD[id](r));
    const e = await failure((await media([id])).make(id, want(), go));
    expect(e.why).toBe('maybe');
    expect(e.message).toContain('It may still have been charged for');
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('looks at a job again when a look fails, and never starts another', async () => {
    let looks = 0;
    answer = (r) => (r.path === '/v1/videos/vid_1' && (looks += 1) <= 3 ? { status: 502, json: {} } : GOOD.x(r));
    const made = await (await media(['x'])).make('x', want({ kind: 'video' }), go);
    expect(made.sniffed.kind).toBe('video');
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('OpenRouter: what went is counted against the monthly limit, and nothing goes past it', async () => {
    answer = GOOD.openrouter;
    const m = await media(['openrouter']);
    await m.make('openrouter', want(), go);
    expect(credit.spent).toEqual([0.0312]);
    expect(credit.held).toBeCloseTo(0);
    answer = () => ({ status: 500, json: {} });
    await failure(m.make('openrouter', want(), go));
    expect(credit.spent).toEqual([0.0312, 0.0336]);
    credit.left = 0.1;
    expect(m.plan(want({ kind: 'video' }), null)).toMatchObject({ none: expect.stringContaining('past the monthly limit') });
  });

  it('OpenRouter: “only companies that keep nothing” holds here too', async () => {
    credit.keepPrivate = true;
    answer = GOOD.openrouter;
    const m = await media(['openrouter']);
    await m.make('openrouter', want(), go);
    expect(seen[0]!.body).toMatchObject({ provider: { zdr: true, data_collection: 'deny' } });
    expect(m.plan(want({ kind: 'video' }), null)).toMatchObject({ none: expect.stringContaining('OpenRouter is set to use only companies that keep nothing, and none makes video that way.') });
  });
});

describe('stopped half way', () => {
  it.each(ALL)('%s: a picture', async (id) => {
    const stop = new AbortController();
    answer = (r) => {
      if (r.method !== 'POST') return GOOD[id](r);
      setTimeout(() => stop.abort(), 10);
      return { hang: true };
    };
    expect((await failure((await media([id])).make(id, want(), stop.signal))).why).toBe('stopped');
  });

  it.each(VIDEO)('%s: a video, and nobody looks at it again', async (id) => {
    const stop = new AbortController();
    const polls = (): number => seen.filter((r) => r.method === 'GET' && !r.path.startsWith('/api/models/')).length;
    answer = (r) => {
      if (r.method === 'POST' || r.path.startsWith('/api/models/')) return GOOD[id](r);
      if (polls() === 2) stop.abort();
      return { json: { status: 'pending', state: 'PROCESSING', task: { status: 'running' } } };
    };
    expect((await failure((await media([id])).make(id, want({ kind: 'video' }), stop.signal))).why).toBe('stopped');
    const before = polls();
    await new Promise((r) => setTimeout(r, 30));
    expect(polls()).toBe(before);
  });
});

describe('what comes back has to be what was asked for', () => {
  /** Whatever this company sends as the finished picture, these bytes instead. */
  const swap = (id: MakerId, bytes: Buffer): void => {
    file = () => ({ bytes });
    answer = (r) => {
      const a = GOOD[id](r);
      return a?.json ? { ...a, json: JSON.parse(JSON.stringify(a.json).split(B64).join(bytes.toString('base64'))) as unknown } : a;
    };
  };
  it.each(ALL)('%s: a web page, a video and a file that is too large are not a picture', async (id) => {
    for (const bytes of [HTML, MP4]) {
      swap(id, bytes);
      const e = await failure((await media([id])).make(id, want(), go));
      expect(e.message, id).toContain('can’t be shown');
    }
    swap(id, Buffer.concat([PNG, Buffer.alloc(4000)]));
    const e = await failure((await media([id], { download: { allowPrivate: true, caps: { image: 2000 } } })).make(id, want(), go));
    expect(e.message, id).toContain('larger than');
  });
  it.each(VIDEO)('%s: nor is a picture a video', async (id) => {
    answer = (r) => {
      const a = GOOD[id](r);
      return a?.bytes ? { bytes: PNG } : a;
    };
    file = () => ({ bytes: PNG });
    expect((await failure((await media([id])).make(id, want({ kind: 'video' }), go))).message).toContain('not a video');
  });
});

describe('who makes it', () => {
  it('is the agent’s own company, then a plan, a key, OpenRouter and Hugging Face', async () => {
    const m = await media([...ALL]);
    const order: MakerId[] = [];
    for (let left = [...ALL]; left.length; left = left.filter((id) => id !== order.at(-1))) {
      connected = left;
      await m.look();
      const p = m.plan(want(), null);
      if ('none' in p) break;
      order.push(p.maker);
    }
    expect(order).toEqual(['minimax', 'googlegemini', 'openai', 'x', 'openrouter', 'huggingface']);
    connected = [...ALL];
    await m.look();
    expect(m.plan(want(), 'x')).toMatchObject({ maker: 'x', cost: 'about $0.04' });
    /* Its own company can't make a video, so the usual order holds. */
    expect(m.plan(want({ kind: 'video' }), 'openai')).toMatchObject({ maker: 'minimax' });
    /* Google makes no square video, so the next one that does is asked. */
    expect(m.plan(want({ kind: 'video', shape: 'square' }), 'googlegemini')).toMatchObject({ maker: 'minimax' });
  });

  it('reads the agent’s own company from what runs it', () => {
    expect(ownMaker('via:gemini:gemini-4-carbon')).toBe('googlegemini');
    expect(ownMaker('via:at-minimax-coding-plan:MiniMax-M4')).toBe('minimax');
    expect(ownMaker('via:openrouter:openai/gpt-6.2')).toBe('openrouter');
    expect(ownMaker('acp:codex')).toBe('openai');
    expect(ownMaker('acp:grok-build')).toBe('x');
    expect(ownMaker('gemini-4-carbon')).toBe('googlegemini');
    expect(ownMaker('claude-sonnet-5-6')).toBeNull();
    expect(ownMaker('acp:claude-code')).toBeNull();
  });

  it('says honestly that nobody can, and who could', async () => {
    const m = await media([]);
    expect(m.plan(want({ kind: 'video' }), null)).toEqual({ none: 'None of the companies you’ve connected can make a video. Google Gemini, xAI, OpenRouter, Hugging Face and MiniMax can. Connect one in Settings, Models and Plans.' });
    expect(m.plan(want(), null)).toEqual({ none: 'None of the companies you’ve connected can make a picture. OpenAI, Google Gemini, xAI, OpenRouter, Hugging Face and MiniMax can. Connect one in Settings, Models and Plans.' });
    connected = ['openai'];
    await m.look();
    expect(m.plan(want({ kind: 'video' }), 'openai')).toEqual({ none: 'None of the companies you’ve connected can make a video. Google Gemini, xAI, OpenRouter, Hugging Face and MiniMax can. Connect one in Settings, Models and Plans.' });
  });

  it('with models kept on this computer, nobody is asked', async () => {
    const m = await media(['openai'], { hereOnly: () => true });
    expect(m.plan(want(), 'openai')).toMatchObject({ none: expect.stringContaining('only use models on this computer') });
    await failure(m.make('openai', want(), go));
    expect(seen).toEqual([]);
  });
});
