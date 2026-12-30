/**
 * Pictures and short videos for agents, made by a company the person already
 * connected in Models and Plans, on their own account.
 *
 * WHO MAKES IT. The company the agent itself runs on, when it can. Then a
 * plan with an allowance in it (MiniMax), then a key with the maker, then
 * OpenRouter, then Hugging Face. The person is told which before anything is
 * sent, and that one makes it or nobody does: when it says no, the next one is
 * only ever offered, through a new yes.
 *
 * WHAT IS REMEMBERED. That a company said this account doesn't have it, or has
 * run out, until the app closes or the key changes (it is kept against the
 * key it was said about). Never on disk: an account is changed on the
 * company's site, where nobody tells us.
 */

import { createHash } from 'node:crypto';
import { MAKER_IDS, MAKER_NAME, makerOfModel, makeWord, type MakeKind, type MakerId, type PlanMakes } from '@harness/core';
import { log } from '../logger.js';
import type { DownloadOptions } from '../media.js';
import { parseVia, sellerOf } from '../models/engines.js';
import { Company, MakeError, type CompanyOptions, type Made, type Maker, type MakeRequest } from './company.js';
import { gemini } from './gemini.js';
import { huggingface, type AskHub } from './huggingface.js';
import { minimax } from './minimax.js';
import { openai } from './openai.js';
import { openrouter } from './openrouter.js';
import { xai } from './xai.js';

export { MakeError, type Made, type MakeRequest, type Picture } from './company.js';

/** A connected company's key, and the address it was saved for. */
export interface MakerKey {
  id: MakerId;
  key: string;
  baseUrl: string;
  /** Which plan it is, when the company says. */
  planName: string | null;
}

export interface MakeMediaOptions {
  /** Every company here that is connected now, read from where Models and Plans keeps them. */
  keys: () => Promise<MakerKey[]>;
  /** The person's switch: agents only think with models on this computer. */
  hereOnly: () => boolean;
  /** OpenRouter's monthly limit, and the person's choice of who may see what is sent. */
  credits: { leftUsd: () => number; hold: (usd: number) => () => void; spent: (usd: number) => void; keepPrivate: () => boolean };
  now?: () => number;
  /** Tests only: a company's address, on this computer. */
  at?: Partial<Record<MakerId, string>>;
  hub?: string;
  download?: DownloadOptions;
  pause?: (ms: number) => number;
}

type Built = Maker & Pick<CompanyOptions, 'headers' | 'reads'>;
/** After the agent's own company. */
const ORDER: readonly MakerId[] = ['minimax', 'googlegemini', 'openai', 'x', 'openrouter', 'huggingface'];
/** An allowance that ran out is asked about again after this, as a plan's is (models/service.ts). */
const REST_MS = 30 * 60_000;
const HUB = 'https://huggingface.co';

/** Who would make it, and for about how much. */
export interface MakePlan {
  maker: MakerId;
  usd: number;
  /** "about $0.03", and for a plan that it comes out of the allowance. */
  cost: string;
}

const money = (usd: number): string => (usd < 0.01 ? 'less than $0.01' : `$${usd.toFixed(2)}`);
export const aboutMoney = (usd: number): string => (usd < 0.01 ? money(usd) : `about ${money(usd)}`);
const andList = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export class MakeMedia {
  private readonly makers: Readonly<Record<MakerId, Built>>;
  /** Who is connected, as of the last look. Never the keys, only a mark that changes with one. */
  private seen = new Map<MakerId, { mark: string; planName: string | null }>();
  private readonly said = new Map<string, { mark: string; until: number; words: string }>();

  constructor(private readonly o: MakeMediaOptions) {
    const hub: AskHub = async (model) => {
      const res = await fetch(`${o.hub ?? HUB}/api/models/${model}?expand[]=inferenceProviderMapping`, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      return res.ok ? res.json() : null;
    };
    this.makers = { openai, googlegemini: gemini, x: xai, openrouter: openrouter(o.credits.keepPrivate), huggingface: huggingface(hub), minimax };
  }

  private get now(): number {
    return (this.o.now ?? Date.now)();
  }
  private origin(id: MakerId): string {
    return this.o.at?.[id] ?? this.makers[id].origin;
  }

  /** The keys that are for the company itself: one saved for another address is never sent here. */
  private async keys(): Promise<MakerKey[]> {
    if (this.o.hereOnly()) return [];
    const all = await this.o.keys();
    return all.filter((k) => URL.canParse(k.baseUrl) && new URL(k.baseUrl).origin === this.origin(k.id));
  }

  /** Look again at who is connected. Everything below answers from the last look. */
  async look(): Promise<void> {
    const keys = await this.keys().catch((err: unknown) => {
      log().warn('make', 'could not read who is connected', { err });
      return [];
    });
    this.seen = new Map(keys.map((k) => [k.id, { mark: markOf(k.key), planName: k.planName }]));
  }

  /** What this company said about the account, while it still stands. */
  private word(id: MakerId, kind: MakeKind): string | null {
    const s = this.said.get(`${id}:${kind}`);
    return s && s.until > this.now && s.mark === this.seen.get(id)?.mark ? s.words : null;
  }

  /** Whether anybody connected can make one at all. */
  can(kind: MakeKind): boolean {
    return [...this.seen.keys()].some((id) => this.makers[id].canMake(kind) && !this.word(id, kind));
  }

  /** What a connected company makes, for its row in Models and Plans. */
  makes(id: string): PlanMakes | null {
    const maker = MAKER_IDS.find((m) => m === id);
    const mine = maker && this.seen.get(maker);
    if (!mine) return null;
    const { canMake, needs } = this.makers[maker];
    const kinds = (['image', 'video'] as const).filter((k) => canMake(k) && !this.word(maker, k));
    return kinds.length ? { kinds, needs: needs && kinds.length === 2 && mine.planName !== 'PRO' ? needs : null } : null;
  }

  /** Who would make this, or why nobody can, as one thing to tell the person. */
  plan(r: MakeRequest, own: MakerId | null): MakePlan | { none: string } {
    const order = [...new Set([...(own ? [own] : []), ...ORDER])];
    const why: string[] = [];
    for (const id of order) {
      const maker = this.makers[id];
      if (!this.seen.has(id) || !maker.canMake(r.kind)) continue;
      const word = this.word(id, r.kind);
      const wont = word ? null : maker.wont(r);
      const usd = maker.about(r);
      if (word) why.push(word);
      else if (wont) why.push(`${MAKER_NAME[id]} ${wont}.`);
      else if (id === 'openrouter' && this.o.credits.leftUsd() < usd) why.push('This would go past the monthly limit you set for OpenRouter.');
      else return { maker: id, usd, cost: id === 'minimax' ? `${aboutMoney(usd)} of your plan’s allowance` : aboutMoney(usd) };
    }
    return { none: this.nobody(r, why) };
  }

  private nobody(r: MakeRequest, why: readonly string[]): string {
    const word = makeWord(r.kind);
    if (this.o.hereOnly()) return `Agents only use models on this computer right now, and none of those can make a ${word}. That can be changed in Settings, Privacy and Security.`;
    const others = MAKER_IDS.filter((id) => !this.seen.has(id) && this.makers[id].canMake(r.kind) && !this.makers[id].wont(r)).map((id) => MAKER_NAME[id]);
    return [
      `None of the companies you’ve connected can make ${why.length ? `this ${word}` : `a ${word}`}.`,
      ...why,
      ...(others.length ? [`${andList(others)} can. Connect one in Settings, Models and Plans.`] : []),
    ].join(' ');
  }

  /** Have this company make it. Throws `MakeError`, in words for the person. */
  async make(id: MakerId, r: MakeRequest, signal: AbortSignal): Promise<Made> {
    const maker = this.makers[id];
    const name = MAKER_NAME[id];
    const kept = (await this.keys()).find((k) => k.id === id);
    if (!kept) throw new MakeError('failed', `${name} isn’t connected any more. Nothing was made.`);
    const usd = maker.about(r);
    const release = id === 'openrouter' ? this.o.credits.hold(usd) : null;
    const co = new Company({
      name,
      kind: r.kind,
      origin: this.origin(id),
      key: kept.key,
      headers: maker.headers,
      signal,
      ...(maker.reads ? { reads: maker.reads } : {}),
      ...(this.o.download ? { download: this.o.download } : {}),
      ...(this.o.pause ? { pause: this.o.pause } : {}),
    });
    try {
      const made = await maker.make(r, co);
      if (id === 'openrouter') this.o.credits.spent(made.usd ?? usd);
      return made;
    } catch (err) {
      const e = err instanceof MakeError ? err : new MakeError('failed', `${name} couldn’t make this.`);
      if (!(err instanceof MakeError)) log().warn('make', 'making something failed', { maker: id, kind: r.kind, err });
      if (e.why === 'not_included' || e.why === 'bad_key' || e.why === 'ran_out') {
        this.said.set(`${id}:${r.kind}`, { mark: markOf(kept.key), until: e.why === 'ran_out' ? this.now + REST_MS : Infinity, words: e.message });
      }
      /* It may have been made: counted against the limit rather than forgotten. */
      if (e.why === 'maybe' && id === 'openrouter') this.o.credits.spent(usd);
      throw e;
    } finally {
      release?.();
    }
  }
}

/** Tells one key from another without being one. */
const markOf = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 16);

const BY_ENGINE: Readonly<Record<string, MakerId>> = { openai: 'openai', gemini: 'googlegemini', xai: 'x', openrouter: 'openrouter' };
const BY_SELLER: Readonly<Record<string, MakerId>> = { huggingface: 'huggingface', 'minimax-coding-plan': 'minimax' };
const BY_PROGRAM: Readonly<Record<string, MakerId>> = { 'acp:codex': 'openai', 'acp:grok-build': 'x', 'acp:gemini': 'googlegemini' };
const BY_MAKER: Readonly<Record<string, MakerId>> = { openai: 'openai', google: 'googlegemini', xai: 'x' };

/** The company an agent runs on: who it is paid through, else whose model it is. */
export function ownMaker(engineModel: string): MakerId | null {
  const via = parseVia(engineModel);
  const seller = via ? sellerOf(via.engine) : null;
  return (
    BY_PROGRAM[engineModel] ??
    (seller ? BY_SELLER[seller] : via ? BY_ENGINE[via.engine] : undefined) ??
    BY_MAKER[makerOfModel(via?.rest ?? engineModel) ?? ''] ??
    null
  );
}

/** Programs with a picture tool of their own, which their plan pays for (runtime acpMade.ts). */
export const makesItself = (engineModel: string): boolean => engineModel === 'acp:codex' || engineModel === 'acp:grok-build';
