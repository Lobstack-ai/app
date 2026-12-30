/**
 * `make_image` and `make_video`: an agent's way to a real picture or a short
 * video, from a company the person connected (index.ts).
 *
 * THE YES. The card is built here, before anything is sent: what will be made,
 * who makes it, about how much, and which of the person's pictures go with
 * it. The call then runs only as it was shown. If a different company would
 * make it by then, or the price or a picture changed, it is refused and the
 * agent asks again, so nobody's money goes to a company they didn't say yes to.
 *   - a video asks every time, whatever the agent is set to and whatever was
 *     allowed before (outsideAgentGuards.ts `mayMoveMoney`)
 *   - a picture follows the agent's own setting, and a lasting yes is for that
 *     company, and for those pictures when it works from any (core making.ts)
 *   - neither is made with nobody there (orchestrator `basePolicyFor`)
 */

import { createHash } from 'node:crypto';
import { MAKE_SHAPES, MAKER_NAME, makeDetail, makeTarget, makeWord, type LocalToolSpec, type MakeKind, type MakerId, type MakeShape } from '@harness/core';
import { readInside } from '../artifacts.js';
import { mediaFileName, sniffMedia, titleFromPrompt } from '../media.js';
import type { ImageLookup } from '../outputs/design.js';
import { MakeError, type Picture } from './company.js';
import { aboutMoney, type MakeMedia, type MakePlan, type MakeRequest } from './index.js';

/** The run a call belongs to, held from its start: a video can outlast the answer it was asked for in. */
export interface Making {
  /** Aborted when the run is stopped. */
  signal: AbortSignal;
  /** Another file fits in this run. Asked before anything is paid for. */
  room: () => boolean;
  publish: (file: { name: string; title: string; mediaType: string; data: Buffer; meta: Record<string, unknown> }) => Promise<{ ok: true; name: string } | { ok: false; error: string }>;
  /** Written down with the run's costs. Not for a plan's allowance, which is no new money. */
  spent: (what: { kind: MakeKind; model: string; usd: number; said: boolean }) => void;
}

export interface MakeToolContext {
  service: MakeMedia;
  /** The company the agent runs on, when it is one of these. */
  own: MakerId | null;
  /** The agent's program has a picture tool of its own, on the plan it runs on. */
  ownTool: boolean;
  begin: () => Making;
  /** Pictures in this conversation, by name. */
  picture: ImageLookup | null;
  workingDir: string | null;
}

export const SHORTEST = 4;
export const LONGEST = 10;
const USUAL_SECONDS = 6;
const MAX_PROMPT = 4000;
/** What one call may work from. Every company here takes this many, or says how many it does. */
const MAX_PICTURES = 5;
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
const PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function buildMakeTools(ctx: MakeToolContext): LocalToolSpec[] {
  /** A picture by the name it has in this conversation, or a file in the agent's own folder. What it is, is read from its bytes. */
  const pictureOf = (name: string): Picture => {
    let data = ctx.picture?.(name)?.data ?? null;
    if (!data && ctx.workingDir) {
      try {
        data = readInside(ctx.workingDir, name);
      } catch {
        /* Said below, with where a picture can come from. */
      }
    }
    if (!data) throw new Error(`There is no picture called “${name.slice(0, 120)}” in this conversation or in your own folder. Use the name it has here.`);
    const is = sniffMedia(data);
    if (!is || !PICTURE_TYPES.has(is.mediaType)) throw new Error(`“${name.slice(0, 120)}” isn’t a PNG, JPEG or WebP picture, so nothing can be made from it.`);
    if (data.length > MAX_PICTURE_BYTES) throw new Error(`“${name.slice(0, 120)}” is larger than ${MAX_PICTURE_BYTES / 1024 / 1024} MB. Make it smaller first.`);
    return { name: name.split(/[\\/]/).pop() || name, mediaType: is.mediaType, data };
  };

  const requestOf = (kind: MakeKind, args: unknown): MakeRequest => {
    const a = obj(args);
    const prompt = str(a['prompt']);
    if (!prompt) throw new Error(`Say what the ${makeWord(kind)} should show, in "prompt".`);
    if (prompt.length > MAX_PROMPT) throw new Error(`That is too long. Say it in under ${MAX_PROMPT} characters.`);
    const shape = MAKE_SHAPES.find((s) => s === a['shape']) ?? (kind === 'video' ? 'wide' : 'square');
    const seconds = a['seconds'] === undefined || a['seconds'] === null ? USUAL_SECONDS : Math.round(Number(a['seconds']));
    if (kind === 'video' && !(seconds >= SHORTEST && seconds <= LONGEST)) throw new Error(`A video is ${SHORTEST} to ${LONGEST} seconds long.`);
    const names = kind === 'video' ? [str(a['first_picture'])] : Array.isArray(a['pictures']) ? a['pictures'].map(str) : [];
    const wanted = [...new Set(names.filter(Boolean))];
    if (wanted.length > MAX_PICTURES) throw new Error(`At most ${MAX_PICTURES} pictures at once.`);
    return { kind, prompt, shape, seconds, pictures: wanted.map(pictureOf) };
  };

  /** Who, how much, and the card. The same call gives the same card for as long as nothing about it changed. */
  const planned = (kind: MakeKind, args: unknown): { r: MakeRequest; plan: MakePlan; detail: string } => {
    const r = requestOf(kind, args);
    const plan = ctx.service.plan(r, ctx.own);
    if ('none' in plan) throw new Error(plan.none);
    return {
      r,
      plan,
      detail: makeDetail({ maker: MAKER_NAME[plan.maker], cost: plan.cost, shape: r.shape, seconds: kind === 'video' ? r.seconds : null, sends: r.pictures.map((p) => p.name), prompt: r.prompt }),
    };
  };
  const marks = (r: MakeRequest): string => {
    if (!r.pictures.length) return '';
    const all = createHash('sha256');
    for (const p of r.pictures) all.update(createHash('sha256').update(p.data).digest());
    return all.digest('hex').slice(0, 12);
  };

  /** The pictures behind each card, by the card: a file can change between the card and the yes, under the same name. */
  const carded = new Map<string, string>();

  const tool = (kind: MakeKind, spec: Pick<LocalToolSpec, 'description' | 'parameters'>): LocalToolSpec => ({
    name: `make_${kind}`,
    kind: 'custom_tool',
    readOnly: false,
    ...spec,
    /*
     * Both are worked out from the last look at who is connected, which
     * `detailFor` takes just before an engine asks for them.
     */
    targetFor: (args) => {
      const { r, plan } = planned(kind, args);
      return makeTarget(kind, plan.maker, marks(r));
    },
    intentionFor: (args) => {
      const { r, plan } = planned(kind, args);
      return `A ${makeWord(kind)}${r.pictures.length ? ' from yours' : ''}: “${titleFromPrompt(r.prompt).replace(/[.\s]+$/, '')}” · ${MAKER_NAME[plan.maker]} · ${plan.cost}`;
    },
    detailFor: async (args) => {
      await ctx.service.look();
      const { r, detail } = planned(kind, args);
      carded.set(detail, marks(r));
      return detail;
    },
    handler: async (args, shown) => {
      const run = ctx.begin();
      /* An engine that showed nobody a card has nobody's yes. */
      if (!shown) return { ok: false, error: 'The person has to see who makes it and what it costs first. Nothing was made.' };
      await ctx.service.look();
      let now;
      try {
        now = planned(kind, args);
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      const { r, plan } = now;
      const name = MAKER_NAME[plan.maker];
      if (now.detail !== shown.detail || (carded.has(shown.detail) && carded.get(shown.detail) !== marks(r))) return { ok: false, error: `Who would make this, what it costs or what goes with it changed after it was approved. Nothing was made. Call make_${kind} again so the person can see it as it is now.` };
      if (!run.room()) return { ok: false, error: 'This run has already posted as many files as it can, so nothing was made.' };
      let made;
      try {
        made = await ctx.service.make(plan.maker, r, run.signal);
      } catch (err) {
        const e = err instanceof MakeError ? err : new MakeError('failed', `${name} couldn’t make this.`);
        /* Another company is offered, never used: that takes a new card. Not when it was against the rules, or may already be paid for. */
        const next = ['not_included', 'ran_out', 'bad_key'].includes(e.why) ? ctx.service.plan(r, ctx.own) : null;
        return {
          ok: false,
          error: e.message,
          ...(next ? { next: 'none' in next ? next.none : `${MAKER_NAME[next.maker]} can make it instead, for ${next.cost}. Call make_${kind} again and the person is asked about that.` } : {}),
        };
      }
      const usd = made.usd ?? plan.usd;
      if (plan.maker !== 'minimax') run.spent({ kind, model: made.model, usd, said: made.usd !== null });
      const cost = made.usd === null ? plan.cost : aboutMoney(made.usd).replace(/^about /, '');
      const title = titleFromPrompt(r.prompt);
      const file = await run.publish({
        name: mediaFileName(title, createHash('sha256').update(made.data).digest('hex'), made.sniffed.ext),
        title,
        mediaType: made.sniffed.mediaType,
        data: made.data,
        meta: { source: 'made', maker: plan.maker, model: made.model, prompt: r.prompt.slice(0, 2000) },
      });
      if (!file.ok) return { ok: false, error: `${name} made it, but it couldn’t be put in the conversation: ${file.error}`, cost };
      return {
        ok: true,
        file: file.name,
        madeBy: name,
        cost,
        note: 'The person can already see it in the conversation. Refer to it by its name, and say who made it and what it cost if they ask. You have not seen it yourself, so don’t describe details you didn’t ask for.',
      };
    },
  });

  /* Only what is true now: an agent repeats what its tools say it can do. */
  const who = (kind: MakeKind): string =>
    ctx.service.can(kind)
      ? 'A company the person connected makes it, on their account. They are shown who and about how much, so don’t ask them again in the chat.'
      : `Nothing the person has connected can make a ${makeWord(kind)} now, so don’t say you can. Asked for one, call this anyway: it says what to tell them.`;
  const shape = { type: 'string', enum: [...MAKE_SHAPES] };

  return [
    tool('image', {
      description:
        `Make a picture from words, or a new one from pictures already here (change the background, put these two together). ${who('image')} ` +
        (ctx.ownTool ? 'If your own program has a tool that makes pictures, use that one first: it is part of the plan you run on. ' : '') +
        'For a chart, a diagram or a page with text, use post_diagram or post_design instead.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What it should show: the subject, the setting, the style, the light. For a change, say what changes and what stays.' },
          shape: { ...shape, description: 'Square unless you say.' },
          pictures: { type: 'array', items: { type: 'string' }, maxItems: MAX_PICTURES, description: 'Optional: pictures to work from, by their name in this conversation or a path in your own folder. They are sent to the company that makes it.' },
        },
        required: ['prompt'],
      },
    }),
    tool('video', {
      description:
        `Make one short video, ${SHORTEST} to ${LONGEST} seconds, from words or starting from a picture. It takes some minutes and costs much more than a picture, so make one only when the person wants a video. ${who('video')}`,
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What happens in it: who or what, the movement, the camera, the place, the sound.' },
          shape: { ...shape, description: 'Wide unless you say. Few companies make a square one.' },
          seconds: { type: 'number', description: `${SHORTEST} to ${LONGEST}. ${USUAL_SECONDS} unless you say.` },
          first_picture: { type: 'string', description: 'Optional: the picture it starts from, by its name in this conversation or a path in your own folder. It is sent to the company that makes it.' },
        },
        required: ['prompt'],
      },
    }),
  ];
}
