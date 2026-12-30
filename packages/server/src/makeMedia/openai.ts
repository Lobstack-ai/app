import type { MakeShape } from '@harness/core';
import { at, bearer, dataUrl, MakeError, text, type CompanyOptions, type Maker } from './company.js';

/**
 * OpenAI, with a key. Pictures only: Sora and its API ended on 2026-09-24.
 * developers.openai.com/api/docs/guides/image-generation.md, read 2026-12-30.
 */

const MODEL = 'gpt-image-2.6-flare';
const SIZE: Readonly<Record<MakeShape, string>> = { wide: '1536x1024', square: '1024x1024', tall: '1024x1536' };
/** Its pages give no most, so this is ours. */
const MAX_PICTURES = 5;

export const openai: Maker & Pick<CompanyOptions, 'headers' | 'reads'> = {
  id: 'openai',
  origin: 'https://api.openai.com',
  headers: bearer,
  canMake: (kind) => kind === 'image',
  wont: (r) => (r.pictures.length > MAX_PICTURES ? `works from at most ${MAX_PICTURES} pictures` : null),
  about: (r) => (r.shape === 'square' ? 0.043 : 0.034),
  reads: (status, body) => {
    const code = text(at(body, 'error', 'code'));
    if (code === 'moderation_blocked' || at(body, 'error', 'type') === 'image_generation_user_error') return new MakeError('rules', 'OpenAI won’t make this picture: it goes against its rules. Asking for the same thing again won’t help.');
    if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached') return new MakeError('ran_out', 'OpenAI says there is no money left on your account.');
    if (status === 403) return new MakeError('not_included', 'OpenAI won’t make pictures on this account yet. It asks some organizations to be verified first, on its own site.');
    return undefined;
  },
  async make(r, co) {
    const body = {
      model: MODEL,
      prompt: r.prompt,
      size: SIZE[r.shape],
      /* Always said: with `auto` nobody could say what it will cost. */
      quality: 'medium',
      output_format: 'png',
      n: 1,
      ...(r.pictures.length ? { images: r.pictures.map((p) => ({ image_url: dataUrl(p) })) } : {}),
    };
    const got = await co.start(r.pictures.length ? '/v1/images/edits' : '/v1/images/generations', body);
    const b64 = text(at(got, 'data', 0, 'b64_json'));
    if (!b64) throw co.maybe('answered without a picture');
    return { ...co.bytes('image', b64), model: MODEL, usd: null };
  },
};
