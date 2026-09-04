/**
 * What a bot's mark is made of.
 *
 * Split out of the component because this is the part that can silently
 * regress: change the hash, the salt or the modulus and every bot in every
 * existing workspace quietly becomes a different shape. People navigate the
 * rail by these. So the derivation is a pure function with a test that pins
 * it, and the component only draws.
 */

/** How many figures Sigil.tsx defines. Changing this reshuffles every bot. */
export const MOTIF_COUNT = 8;

/** How many quarter-turns a figure can take. */
export const TURN_COUNT = 4;

/** FNV-1a, 32-bit -- the same hash botColor uses. */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Murmur3's finalizer.
 *
 * Needed because salting FNV is not enough on its own, which a test caught:
 * FNV-1a folds left to right, so `hash("bot_3:mark")` is `hash("bot_3")` with
 * five more rounds applied -- a bijection of it, not an independent draw. Each
 * round is a multiply, and multiplication mod 8 depends only on the input mod
 * 8, so the low bits of the two hashes stayed locked together. Hue is taken
 * mod 10 and figure mod 8, both even, and the result was that a bot's colour
 * predicted its figure: 160 distinct marks instead of 320, with each hue only
 * ever wearing four of the eight figures.
 *
 * This avalanches the low bits into the high ones and back, which breaks that
 * relationship. The prefix salt below then keeps the two hashes from sharing a
 * starting state as well.
 */
function avalanche(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export interface SigilShape {
  /** Which figure: 0..MOTIF_COUNT-1. */
  motif: number;
  /** Degrees, one of 0, 90, 180, 270. */
  turn: number;
}

/**
 * The figure and angle for a bot id.
 *
 * Salted and avalanched so that the figure is independent of the hue -- see
 * `avalanche` above for what goes wrong without it. The two decisions read
 * different parts of the result, the low bits for the figure and bits 8 and up
 * for the rotation, so two ids landing on the same figure still differ in
 * angle rather than being identical twice over.
 */
export function sigilShape(id: string): SigilShape {
  const n = avalanche(fnv1a(`mark:${id}`));
  return {
    motif: n % MOTIF_COUNT,
    turn: ((n >>> 8) % TURN_COUNT) * 90,
  };
}
