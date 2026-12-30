import { textOf } from './injection.js';

/**
 * What is new about a call, compared with the calls this bot was approved for
 * before.
 *
 * The approval card shows the exact call, which is right and not enough: a
 * bot that has been steered by something it read usually asks for something
 * that LOOKS like its normal work with one detail changed -- a different
 * repository, a new upload host, a path outside the usual folder. Reading the
 * whole call every time is how that one detail gets missed. So the card says
 * what differs: a target never approved before, a destination domain never
 * seen before.
 *
 * Compared only against GRANTED calls of the same kind on the same server, by
 * the same bot. A denied call is not a precedent, and another bot's habits say
 * nothing about this one's.
 */

export interface PriorCall {
  target: string;
  args: unknown;
}

export interface CallNovelty {
  /** Granted calls of this kind on this server that were compared against. */
  priorCount: number;
  /** The target was not the target of any of them. False when there are none. */
  newTarget: boolean;
  /** Hostnames in this call's target or arguments that none of them had. */
  newDomains: string[];
  /** A few recent earlier targets, newest first, for context on the card. */
  recentTargets: string[];
}

const URL_HOST = /\bhttps?:\/\/([a-z0-9.-]+)(?::\d+)?/gi;
const BARE_HOST = /\b((?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|ai|co|xyz|me|info|biz|us|uk|de|sh|cloud|gg|ly|so|to|tech|site|online|link|zip|ru|cn))\b/gi;

export function domainsIn(value: unknown): string[] {
  const text = textOf(value);
  const found = new Set<string>();
  for (const m of text.matchAll(URL_HOST)) found.add(m[1]!.toLowerCase().replace(/\.$/, ''));
  for (const m of text.matchAll(BARE_HOST)) found.add(m[1]!.toLowerCase());
  return [...found].sort();
}

export function compareWithPrior(
  current: PriorCall,
  prior: PriorCall[],
): CallNovelty {
  const priorTargets = prior.map((p) => p.target);
  const seenDomains = new Set(prior.flatMap((p) => domainsIn([p.target, p.args])));
  const domains = domainsIn([current.target, current.args]);
  const recentTargets: string[] = [];
  for (const t of priorTargets) {
    if (t && t !== current.target && !recentTargets.includes(t)) recentTargets.push(t);
    if (recentTargets.length >= 3) break;
  }
  return {
    priorCount: prior.length,
    newTarget: prior.length > 0 && !priorTargets.includes(current.target),
    newDomains: prior.length > 0 ? domains.filter((d) => !seenDomains.has(d)) : [],
    recentTargets,
  };
}
