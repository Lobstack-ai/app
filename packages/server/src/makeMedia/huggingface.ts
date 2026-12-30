import type { MakeShape } from '@harness/core';
import { at, bearer, dataUrl, MakeError, PICTURE_MS, RATIO, text, VIDEO_MS, type Company, type CompanyOptions, type Maker, type MakeRequest } from './company.js';

/**
 * Hugging Face, on the person's log in: open models, run by fal through
 * Hugging Face's own router. A job is started, looked at, and its file fetched
 * from the link in the answer. huggingface.co/docs/inference-providers and
 * each model's page at fal.ai, read 2026-12-30.
 *
 * The models are a fixed list. Hugging Face's own lists of what is popular
 * have adult models in them.
 */

interface Open {
  id: string;
  /** fal's name for it, used when Hugging Face can't be asked. */
  at: string;
}
const PICTURE: Open = { id: 'Tongyi-MAI/Z-Image-Turbo', at: 'fal-ai/z-image/turbo' };
const EDIT: Open = { id: 'black-forest-labs/FLUX.2-klein-4B', at: 'fal-ai/flux-2/klein/4b/distilled/edit' };
const VIDEO: Open = { id: 'Wan-AI/Wan2.2-TI2V-5B', at: 'fal-ai/wan/v2.2-5b/text-to-video' };
const FROM_PICTURE: Open = { id: 'MiniMaxAI/MiniMax-H3', at: 'minimax/h3/image-to-video' };

const SIZE: Readonly<Record<MakeShape, string>> = { wide: 'landscape_16_9', square: 'square_hd', tall: 'portrait_16_9' };
const FRAMES = 24;
/** 161 pictures at 24 a second is as long as this model goes. */
const LONGEST = 6;
const MAX_PICTURES = 4;

function job(r: MakeRequest): { open: Open; body: Record<string, unknown> } {
  if (r.kind === 'image') {
    return r.pictures.length
      ? { open: EDIT, body: { prompt: r.prompt, image_urls: r.pictures.map(dataUrl), image_size: SIZE[r.shape] } }
      : { open: PICTURE, body: { prompt: r.prompt, image_size: SIZE[r.shape] } };
  }
  return r.pictures[0]
    ? { open: FROM_PICTURE, body: { prompt: r.prompt, image_url: dataUrl(r.pictures[0]), duration: r.seconds, resolution: '768P' } }
    : { open: VIDEO, body: { prompt: r.prompt, num_frames: r.seconds * FRAMES + 1, frames_per_second: FRAMES, resolution: '720p', aspect_ratio: RATIO[r.shape] } };
}

const PATH = /^(?:\/[\w.-]+)+$/;
const NAME = /^[\w.-]+(?:\/[\w.-]+)+$/;

/** What Hugging Face says fal calls it today. Public, so asked without the key. */
export type AskHub = (model: string) => Promise<unknown>;

export function huggingface(hub: AskHub): Maker & Pick<CompanyOptions, 'headers' | 'reads'> {
  const names = new Map<string, string>();
  /** Null when fal no longer runs it. */
  const nameOf = async (open: Open): Promise<string | null> => {
    const known = names.get(open.id);
    if (known) return known;
    const mapping = at(await hub(open.id).catch(() => null), 'inferenceProviderMapping');
    if (!mapping || typeof mapping !== 'object') return open.at;
    const fal = Array.isArray(mapping) ? mapping.find((m) => at(m, 'provider') === 'fal-ai') : at(mapping, 'fal-ai');
    if (at(fal, 'status') !== 'live') return null;
    const id = text(at(fal, 'providerId'));
    const name = NAME.test(id) && !id.includes('..') ? id : open.at;
    /*
     * One model can stand for several jobs there (words to video, a picture to
     * video), and Hugging Face names one of them. Its name is taken only when
     * it is the job the body below is written for.
     */
    const kept = name.split('/').pop() === open.at.split('/').pop() ? name : open.at;
    names.set(open.id, kept);
    return kept;
  };

  async function run(r: MakeRequest, co: Company): Promise<{ body: unknown; model: string }> {
    const { open, body } = job(r);
    const name = await nameOf(open);
    if (!name) throw new MakeError('not_included', `Hugging Face doesn’t have a company running its ${r.kind === 'image' ? 'picture' : 'video'} model right now.`);
    const started = await co.start(`/fal-ai/${name}?_subdomain=queue`, body, { ms: 120_000 });
    /* Only the path of the address it gives, on Hugging Face's own router: that is where the key may go. */
    const where = text(at(started, 'response_url'));
    const path = URL.canParse(where) ? new URL(where).pathname : '';
    if (!PATH.test(path)) throw co.maybe('answered without saying where to look');
    await co.wait(
      `/fal-ai${path}/status?_subdomain=queue`,
      (b) => {
        const status = text(at(b, 'status'));
        if (/^(FAILED|ERROR|CANCELLED)$/.test(status)) throw new MakeError('failed', 'Hugging Face couldn’t finish it. Nothing came back.');
        return status === 'COMPLETED' ? true : undefined;
      },
      { every: 5_000, ms: r.kind === 'image' ? PICTURE_MS : VIDEO_MS },
    );
    return { body: await co.look(`/fal-ai${path}?_subdomain=queue`), model: open.id };
  }

  return {
    id: 'huggingface',
    origin: 'https://router.huggingface.co',
    needs: 'Needs credits there, or PRO',
    headers: bearer,
    canMake: () => true,
    wont: (r) =>
      r.kind === 'video' && !r.pictures.length && r.seconds > LONGEST
        ? `makes video up to ${LONGEST} seconds long`
        : r.kind === 'video' && r.pictures.length && r.seconds < 5
          ? 'makes a video from a picture at least 5 seconds long'
          : r.pictures.length > MAX_PICTURES
            ? `works from at most ${MAX_PICTURES} pictures`
            : null,
    about: (r) => (r.kind === 'image' ? (r.pictures.length ? 0.014 : 0.005) : r.pictures.length ? 0.06 * r.seconds : 0.15),
    reads: (status, body) => {
      if (status === 402) return new MakeError('ran_out', 'Hugging Face says there are no credits left on your account. Free accounts have to buy some first.');
      if (status === 422 && /content_policy|nsfw|safety/i.test(JSON.stringify(body ?? ''))) return new MakeError('rules', 'Hugging Face won’t make this: it goes against the rules. Asking for the same thing again won’t help.');
      return undefined;
    },
    async make(r, co) {
      const { body, model } = await run(r, co);
      /* Held back by its filter, a picture comes as a plain black one with this beside it. That is a no, not a picture. */
      const flagged = at(body, 'has_nsfw_concepts');
      if (Array.isArray(flagged) && flagged.some((x) => x === true)) throw co.rules(r.kind);
      const url = text(r.kind === 'image' ? at(body, 'images', 0, 'url') : at(body, 'video', 'url'));
      if (!url) throw co.maybe(`finished without a ${r.kind === 'image' ? 'picture' : 'video'}`);
      return { ...(await co.fetched(r.kind, url)), model, usd: null };
    },
  };
}
