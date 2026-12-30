import { randomUUID } from 'node:crypto';
import { at, bearer, dataUrl, MakeError, RATIO, text, usd, VIDEO_MS, type CompanyOptions, type Maker } from './company.js';

/**
 * OpenRouter, on its own picture and video addresses (chat completions refuses
 * the models that only make pictures). openrouter.ai/docs, guides ›
 * multimodal, read 2026-12-30.
 *
 * "Only companies that keep nothing" is the person's own choice for OpenRouter
 * (models/service.ts), and it holds here: pictures carry the same words every
 * chat does, and video, which OpenRouter says no company makes that way, is
 * not made with it at all (index.ts).
 */

const PICTURE = 'google/gemini-nano-banana-3';
const VIDEO = 'google/gemini-omni-1.2-flash';
const MAX_PICTURES = 14;

export const openrouter = (privately: () => boolean): Maker & Pick<CompanyOptions, 'headers' | 'reads'> => ({
  id: 'openrouter',
  origin: 'https://openrouter.ai',
  headers: bearer,
  canMake: () => true,
  wont: (r) =>
    r.kind === 'video' && r.shape === 'square'
      ? 'makes video wide or tall, not square'
      : r.kind === 'video' && privately()
        ? 'is set to use only companies that keep nothing, and none makes video that way'
        : r.pictures.length > MAX_PICTURES
          ? `works from at most ${MAX_PICTURES} pictures`
          : null,
  about: (r) => (r.kind === 'image' ? 0.0336 : 0.0695 * r.seconds),
  reads: (status) => {
    if (status === 402) return new MakeError('ran_out', 'OpenRouter says there aren’t enough credits left on your account.');
    if (status === 403) return new MakeError('rules', 'OpenRouter won’t make this: it goes against its rules. Asking for the same thing again won’t help.');
    if (status === 404) return new MakeError('not_included', privately() ? 'OpenRouter has no company for this that keeps nothing, which is what you asked it for.' : 'OpenRouter doesn’t have this right now.');
    return undefined;
  },
  async make(r, co) {
    if (r.kind === 'image') {
      const got = await co.start('/api/v1/images', {
        model: PICTURE,
        prompt: r.prompt,
        resolution: '1K',
        aspect_ratio: RATIO[r.shape],
        ...(r.pictures.length ? { input_references: r.pictures.map((p) => ({ type: 'image_url', image_url: { url: dataUrl(p) } })) } : {}),
        ...(privately() ? { provider: { zdr: true, data_collection: 'deny' } } : {}),
      });
      const b64 = text(at(got, 'data', 0, 'b64_json'));
      if (!b64) throw co.maybe('answered without a picture');
      return { ...co.bytes('image', b64), model: PICTURE, usd: usd(at(got, 'usage', 'cost')) };
    }
    const started = await co.start(
      '/api/v1/videos',
      {
        model: VIDEO,
        prompt: r.prompt,
        duration: r.seconds,
        resolution: '720p',
        aspect_ratio: RATIO[r.shape],
        ...(r.pictures[0] ? { frame_images: [{ type: 'image_url', image_url: { url: dataUrl(r.pictures[0]) }, frame_type: 'first_frame' }] } : {}),
      },
      /* If this same request ever reaches them twice, it is one job. */
      { headers: { 'idempotency-key': randomUUID() } },
    );
    const id = text(at(started, 'id'));
    if (!/^[\w-]{1,200}$/.test(id)) throw co.maybe('answered without a video');
    const done = await co.wait(
      `/api/v1/videos/${id}`,
      (b) => {
        const status = at(b, 'status');
        if (status === 'failed' || status === 'cancelled' || status === 'expired') {
          const why = text(at(b, 'error')) || text(at(b, 'error', 'message'));
          throw /moderation|policy|safety/i.test(why) ? co.rules('video') : new MakeError('failed', 'OpenRouter couldn’t make the video. Nothing came back.');
        }
        return status === 'completed' ? b : undefined;
      },
      { every: 10_000, ms: VIDEO_MS },
    );
    return { ...(await co.kept('video', `/api/v1/videos/${id}/content?index=0`)), model: VIDEO, usd: usd(at(done, 'usage', 'cost')) };
  },
});
