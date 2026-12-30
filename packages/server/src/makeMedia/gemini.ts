import { at, MakeError, RATIO, text, type CompanyOptions, type Maker, type Picture } from './company.js';

/**
 * Google Gemini, with a key from AI Studio. Both models are for accounts with
 * billing on; a free key is refused.
 * ai.google.dev/gemini-api/docs (interactions, pricing), read 2026-12-30.
 */

const PICTURE = 'gemini-nano-banana-3';
const VIDEO = 'gemini-omni-1.2-flash';
const MAX_PICTURES = 14;
/** Its answer for a video names a file, which it goes on working on for a while. */
const EVERY = 5_000;
const RULES = new Set(['safety', 'prohibited_content', 'blocklist', 'jailbreak']);

const picture = (p: Picture): Record<string, string> => ({ type: 'image', mime_type: p.mediaType, data: p.data.toString('base64') });

/** The picture or video in an answer: `steps[]`, the model's own one, its `content[]`. */
function output(body: unknown, kind: 'image' | 'video'): Record<string, unknown> | null {
  const steps = at(body, 'steps');
  for (const step of Array.isArray(steps) ? steps : []) {
    const content = at(step, 'type') === 'model_output' ? at(step, 'content') : null;
    for (const part of Array.isArray(content) ? content : []) if (at(part, 'type') === kind) return part as Record<string, unknown>;
  }
  return null;
}

export const gemini: Maker & Pick<CompanyOptions, 'headers' | 'reads'> = {
  id: 'googlegemini',
  origin: 'https://generativelanguage.googleapis.com',
  needs: 'Needs billing on with Google',
  headers: (key) => ({ 'x-goog-api-key': key, 'api-revision': '2026-05-20' }),
  canMake: () => true,
  wont: (r) =>
    r.kind === 'video' && r.shape === 'square' ? 'makes video wide or tall, not square' : r.pictures.length > MAX_PICTURES ? `works from at most ${MAX_PICTURES} pictures` : null,
  about: (r) => (r.kind === 'image' ? 0.0336 : 0.07 * r.seconds),
  reads: (status, body) => {
    if (status < 400) return undefined;
    const code = text(at(body, 'error', 'code')).toLowerCase();
    if (RULES.has(code)) return new MakeError('rules', 'Google Gemini won’t make this: it goes against its rules. Asking for the same thing again won’t help.');
    /* Google answers 400, not 401, for a key it doesn't know. */
    const all = JSON.stringify(body ?? '');
    if (status === 400 && all.includes('API_KEY_INVALID')) return new MakeError('bad_key', 'Google Gemini doesn’t accept your key. Add a new one in Settings, Models and Plans.');
    if (status === 402 || status === 403 || (status < 500 && /billing|free[ _-]?tier|paid (tier|plan)/i.test(all))) {
      return new MakeError('not_included', 'Google Gemini makes pictures and video only for accounts with billing turned on. That is done in Google AI Studio.');
    }
    return undefined;
  },
  async make(r, co) {
    if (r.kind === 'image') {
      const got = await co.start('/v1beta/interactions', {
        model: PICTURE,
        input: [...r.pictures.map(picture), { type: 'text', text: r.prompt }],
        response_format: { type: 'image', aspect_ratio: RATIO[r.shape], image_size: '1K', mime_type: 'image/png' },
        /* It is saved here, so Google needn't keep it for a later change. */
        store: false,
      });
      const data = text(output(got, 'image')?.['data']);
      if (!data) throw co.maybe('answered without a picture');
      return { ...co.bytes('image', data), model: PICTURE, usd: null };
    }
    const got = await co.start(
      '/v1beta/interactions',
      {
        model: VIDEO,
        input: r.pictures[0] ? [picture(r.pictures[0]), { type: 'text', text: `Start the video from this picture. ${r.prompt}` }] : r.prompt,
        response_format: { type: 'video', duration: `${r.seconds}s`, aspect_ratio: RATIO[r.shape], resolution: '720p', delivery: 'uri' },
      },
      { ms: 15 * 60_000 },
    );
    const part = output(got, 'video');
    const inline = text(part?.['data']);
    if (inline) return { ...co.bytes('video', inline), model: VIDEO, usd: null };
    /* Only the file's name is read out of the address. Where to ask for it is ours to say. */
    const file = /\/files\/([a-z0-9-]{1,80})(?=[:/?]|$)/i.exec(text(part?.['uri']))?.[1];
    if (!file) throw co.maybe('answered without a video');
    await co.wait(
      `/v1beta/files/${file}`,
      (b) => {
        const state = at(b, 'state');
        if (state === 'FAILED') throw co.maybe('couldn’t finish the video');
        return state === 'ACTIVE' ? true : undefined;
      },
      { every: EVERY, ms: 15 * 60_000 },
    );
    return { ...(await co.kept('video', `/v1beta/files/${file}:download?alt=media`)), model: VIDEO, usd: null };
  },
};
