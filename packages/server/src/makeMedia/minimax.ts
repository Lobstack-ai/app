import type { MakeKind } from '@harness/core';
import { at, bearer, dataUrl, MakeError, RATIO, text, VIDEO_MS, type CompanyOptions, type Maker } from './company.js';

/**
 * MiniMax, with the key of a plan. Pictures and video come out of the plan's
 * weekly allowance. Every tier has pictures; the smallest (Go) and the older
 * Token Plan have no video, which only MiniMax's answer tells.
 * platform.minimax.io/docs, read 2026-12-30.
 */

const PICTURE = 'MiniMax-H3-Image';
const VIDEO = 'MiniMax-H3';
const MAX_PICTURES = 16;
/** Its server goes on working this long, and charges for what it finishes. */
const WAITS_MS = 600_000;

/** Its number for what went wrong: in `error.code`, at the end of the sentence, or in the older shape, which says 200. */
function codeOf(body: unknown): string {
  const old = at(body, 'base_resp', 'status_code');
  if (typeof old === 'number' && old !== 0) return String(old);
  const first = at(body, 'data', 0, 'error', 'code') ?? at(body, 'task', 'error', 'code') ?? at(body, 'error', 'code');
  if (typeof first === 'string' || typeof first === 'number') return String(first);
  return /\((\d{4})\)\s*$/.exec(text(at(body, 'error', 'message')))?.[1] ?? '';
}

function reads(_status: number, body: unknown, kind: MakeKind): MakeError | undefined {
  switch (codeOf(body)) {
    case '1026':
    case '1027':
      return new MakeError('rules', 'MiniMax won’t make this: it goes against its rules. Asking for the same thing again won’t help.');
    case '2068':
      return new MakeError('not_included', `Your MiniMax plan doesn’t include ${kind === 'image' ? 'pictures' : 'video'}.`);
    case '2056':
    case '2067':
      return new MakeError('ran_out', 'Your MiniMax plan’s allowance has run out for now.');
    case '2053':
      return new MakeError('ran_out', 'MiniMax says there is no credit left on your account.');
    case '1004':
      return new MakeError('bad_key', 'MiniMax doesn’t accept your key. Add a new one in Settings, Models and Plans.');
    default:
      return undefined;
  }
}

export const minimax: Maker & Pick<CompanyOptions, 'headers' | 'reads'> = {
  id: 'minimax',
  origin: 'https://api.minimax.io',
  needs: 'Video needs Explore or a bigger plan',
  headers: bearer,
  reads,
  canMake: () => true,
  wont: (r) => (r.pictures.length > MAX_PICTURES ? `works from at most ${MAX_PICTURES} pictures` : null),
  about: (r) => (r.kind === 'image' ? (r.pictures.length ? 0.0266 : 0.0233) : 0.08 * r.seconds),
  async make(r, co) {
    if (r.kind === 'image') {
      const got = await co.start(
        r.pictures.length ? '/v1/images/edits' : '/v1/images/generations',
        {
          model: PICTURE,
          prompt: r.prompt,
          aspect_ratio: RATIO[r.shape],
          /* Left out, it is 4K, which costs half as much again. */
          area: '2K',
          output_format: 'png',
          response_format: 'b64_json',
          ...(r.pictures.length ? { images: r.pictures.map((p) => ({ image_url: dataUrl(p) })) } : {}),
        },
        { ms: WAITS_MS },
      );
      const b64 = text(at(got, 'data', 0, 'b64_json'));
      if (!b64) throw co.maybe('answered without a picture');
      return { ...co.bytes('image', b64), model: PICTURE, usd: null };
    }
    const started = await co.start('/v2/video_generation', {
      model: VIDEO,
      content: [{ type: 'text', text: r.prompt }, ...(r.pictures[0] ? [{ type: 'image_url', image_url: { url: dataUrl(r.pictures[0]) }, role: 'first_frame' }] : [])],
      resolution: '768P',
      duration: r.seconds,
      /* From a picture, the video keeps the picture's own shape. */
      ...(r.pictures.length ? {} : { ratio: RATIO[r.shape] }),
    });
    const id = String(at(started, 'task_id') ?? '');
    if (!/^[\w-]{1,200}$/.test(id)) throw co.maybe('answered without a video');
    const url = await co.wait(
      `/v2/query/video_generation/${id}`,
      (b) => {
        const status = at(b, 'task', 'status');
        if (status === 'failed' || status === 'cancelled') throw reads(200, b, 'video') ?? new MakeError('failed', 'MiniMax couldn’t make the video. Nothing came back.');
        return status === 'succeeded' ? text(at(b, 'task', 'content', 'url')) : undefined;
      },
      { every: 10_000, ms: VIDEO_MS },
    );
    if (!url) throw co.maybe('finished without a video');
    return { ...(await co.fetched('video', url)), model: VIDEO, usd: null };
  },
};
