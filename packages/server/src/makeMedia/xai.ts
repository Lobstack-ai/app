import { at, bearer, dataUrl, MakeError, RATIO, text, usd, VIDEO_MS, type CompanyOptions, type Maker } from './company.js';

/**
 * xAI, with a key. Pictures come back in the answer; a video is started and
 * looked at until it is done. docs.grok.com/developers, read 2026-12-30. The
 * keys people have saved are for api.x.ai, which answers the same.
 */

const PICTURE = 'grok-imagine-image-2.0';
const VIDEO = 'grok-imagine-video-1.5-lite';
const MAX_PICTURES = 5;
/** Its unit of money: this many make a dollar. */
const TICKS = 10_000_000_000;

const spent = (body: unknown): number | null => {
  const ticks = usd(at(body, 'usage', 'cost_in_usd_ticks'));
  return ticks === null ? null : ticks / TICKS;
};

export const xai: Maker & Pick<CompanyOptions, 'headers' | 'reads'> = {
  id: 'x',
  origin: 'https://api.x.ai',
  headers: bearer,
  canMake: () => true,
  wont: (r) => (r.pictures.length > MAX_PICTURES ? `works from at most ${MAX_PICTURES} pictures` : null),
  about: (r) => (r.kind === 'image' ? 0.04 + 0.01 * r.pictures.length : 0.03 * r.seconds),
  reads: (status, body) => {
    /* It answers 400, not 401, for a key it doesn't know, and quotes part of it. */
    if (status === 400 && /incorrect api key/i.test(JSON.stringify(body ?? ''))) return new MakeError('bad_key', 'xAI doesn’t accept your key. Add a new one in Settings, Models and Plans.');
    return undefined;
  },
  async make(r, co) {
    const picture = r.pictures.map((p) => ({ url: dataUrl(p), type: 'image_url' }));
    if (r.kind === 'image') {
      const got = await co.start(picture.length ? '/v1/images/edits' : '/v1/images/generations', {
        model: PICTURE,
        prompt: r.prompt,
        aspect_ratio: RATIO[r.shape],
        resolution: '1k',
        quality: 'low',
        response_format: 'b64_json',
        ...(picture.length === 1 ? { image: picture[0] } : picture.length ? { images: picture } : {}),
      });
      const b64 = text(at(got, 'data', 0, 'b64_json'));
      /* A picture held back by its filter is an answer with no picture in it. */
      if (!b64 || at(got, 'data', 0, 'respect_moderation') === false) throw co.rules('image');
      return { ...co.bytes('image', b64), model: PICTURE, usd: spent(got) };
    }
    const started = await co.start('/v1/videos/generations', {
      model: VIDEO,
      prompt: r.prompt,
      duration: r.seconds,
      resolution: '720p',
      /* From a picture, the video keeps the picture's own shape. */
      ...(picture[0] ? { image: { url: picture[0].url } } : { aspect_ratio: RATIO[r.shape] }),
    });
    const id = text(at(started, 'request_id'));
    if (!/^[\w-]{1,200}$/.test(id)) throw co.maybe('answered without a video');
    const done = await co.wait(
      `/v1/videos/${id}`,
      (b) => {
        const status = at(b, 'status');
        if (at(b, 'video', 'respect_moderation') === false) throw co.rules('video');
        if (status === 'failed') throw at(b, 'error', 'code') === 'invalid_argument' ? co.rules('video') : new MakeError('failed', 'xAI couldn’t make the video. Nothing came back.');
        return status === 'done' ? b : undefined;
      },
      { every: 5_000, ms: VIDEO_MS },
    );
    const url = text(at(done, 'video', 'url'));
    if (!url) throw co.maybe('finished without a video');
    return { ...(await co.fetched('video', url)), model: VIDEO, usd: spent(done) };
  },
};
