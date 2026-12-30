/**
 * Pictures and short videos an agent makes with what the person already
 * connected (server makeMedia/): the names every screen uses, what a card
 * about one is keyed on, and the card's own words.
 *
 * It spends the person's money, or their plan. So the target names the company
 * that would make it: a yes that lasts is for that company, and never covers
 * another one. It names the pictures it works from too, by what is in them:
 * those are sent to that company, and a yes to sending one is not a yes to
 * sending the next.
 */

import type { PlanId } from './plans.js';

export type MakeKind = 'image' | 'video';
export type MakeShape = 'wide' | 'square' | 'tall';
export const MAKE_SHAPES: readonly MakeShape[] = ['wide', 'square', 'tall'];

/** The companies that can, by their id in Models and Plans, in the order a sentence lists them. */
export const MAKER_IDS = ['openai', 'googlegemini', 'x', 'openrouter', 'huggingface', 'minimax'] as const satisfies readonly PlanId[];
export type MakerId = (typeof MAKER_IDS)[number];
export const MAKER_NAME: Readonly<Record<MakerId, string>> = {
  openai: 'OpenAI',
  googlegemini: 'Google Gemini',
  x: 'xAI',
  openrouter: 'OpenRouter',
  huggingface: 'Hugging Face',
  minimax: 'MiniMax',
};

/** `make_video:googlegemini`, and `#` with a mark for the pictures it is made from. */
export const makeTarget = (kind: MakeKind, maker: MakerId, pictures = ''): string => `make_${kind}:${maker}${pictures ? `#${pictures}` : ''}`;

/** What a request to make something is for, or null for any other request. */
export function parseMakeTarget(target: string): { kind: MakeKind; maker: MakerId; pictures: string } | null {
  const m = /^make_(image|video):([a-z]+)(?:#([0-9a-f]+))?$/.exec(target);
  const maker = m ? MAKER_IDS.find((id) => id === m[2]) : undefined;
  return m && maker ? { kind: m[1] as MakeKind, maker, pictures: m[3] ?? '' } : null;
}

/** "a picture", "a video". */
export const makeWord = (kind: MakeKind): string => (kind === 'image' ? 'picture' : 'video');

export interface MakeCard {
  maker: string;
  /** "about $0.03" */
  cost: string;
  shape: MakeShape;
  /** A video's length. */
  seconds: number | null;
  /** Names of the pictures that go to the company with it. */
  sends: string[];
  prompt: string;
}

const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * The card's body. The agent's own words come last and on one line, so
 * nothing in them can pass for the company or the price above.
 */
export function makeDetail(c: MakeCard): string {
  return [
    `Made by: ${c.maker}`,
    `Cost: ${c.cost}`,
    `Shape: ${c.shape[0]!.toUpperCase()}${c.shape.slice(1)}`,
    ...(c.seconds === null ? [] : [`Length: ${c.seconds} seconds`]),
    ...(c.sends.length ? [`Sends: ${c.sends.map(flat).join(', ')}`] : []),
    `Asked for: ${flat(c.prompt)}`,
  ].join('\n');
}

/** The same, read back for a screen: what is asked for, and the rest as rows. */
export function readMakeDetail(detail: string): { prompt: string; rows: Array<[label: string, value: string]> } {
  const rows: Array<[string, string]> = [];
  let prompt = '';
  for (const line of detail.split('\n')) {
    const at = line.indexOf(': ');
    if (at < 0) continue;
    const [label, value] = [line.slice(0, at), line.slice(at + 2)];
    if (label === 'Asked for') {
      prompt = value;
      break;
    }
    rows.push([label, value]);
  }
  return { prompt, rows };
}

/** What a connected company can make for agents, on its row in Models and Plans. */
export interface PlanMakes {
  kinds: MakeKind[];
  /** What the account has to have first, when nobody can tell from here. */
  needs: string | null;
}

/** "Makes pictures and video. Needs billing on". */
export function makesLine(m: PlanMakes | null | undefined): string | null {
  if (!m?.kinds.length) return null;
  const what = [...(m.kinds.includes('image') ? ['pictures'] : []), ...(m.kinds.includes('video') ? ['video'] : [])].join(' and ');
  return `Makes ${what}${m.needs ? `. ${m.needs}` : ''}`;
}
