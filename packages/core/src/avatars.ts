/**
 * A bot's picture.
 *
 * `Bot.avatar` is one of three things:
 *
 *   - null: its own character, chosen from the id (`autoAvatar`). The default,
 *     and what every bot made before avatars existed keeps.
 *   - `stock:<id>`: a character the person picked, drawn by the client.
 *   - a `data:` URL of a small raster image the person uploaded.
 *
 * WHY AN UPLOAD IS STORED INLINE, WHEN ATTACHMENTS ARE NOT
 *
 * Attachments are served by URL because a 5MB screenshot inline would be 6.7MB
 * of base64 in every thread payload. An avatar is not that: the client crops
 * and scales it to 128px WebP before it leaves the window, which is a few
 * kilobytes, capped below at `MAX_AVATAR_CHARS`. Inline, it needs no route, no
 * blob cache and no CSP change (`img-src` already has `data:`), and it reaches
 * a remote daemon's clients the same way the bot's name does.
 *
 * WHY THE BYTES ARE CHECKED, NOT JUST THE PREFIX
 *
 * The value is rendered as an `<img src>`. SVG is refused for the reason it is
 * refused everywhere in this product -- it is a document that carries script --
 * and a `data:image/png` prefix on SVG bytes is exactly how that would be tried.
 * So the declared type must match the file's own magic number.
 */

/**
 * Lobstack's characters (2026-10-30): sixteen originals, each a rounded body,
 * two eyes and one feature of its own -- claws, an antenna, a visor, ears.
 * `hue` is 1..11, the `--av-N-*` palette in tokens.css: cool hues and a
 * slate, never red (errors) and never gold (a person's yes).
 *
 * The ORDER is load-bearing: `autoAvatar` indexes into it, so reordering or
 * removing one changes the face of every bot that never picked its own. Add
 * at the end.
 */
export const STOCK_AVATARS = [
  { id: 'lob', name: 'Lob', hue: 4 },
  { id: 'antenna', name: 'Antenna', hue: 2 },
  { id: 'visor', name: 'Visor', hue: 11 },
  { id: 'bun', name: 'Bun', hue: 7 },
  { id: 'tufts', name: 'Tufts', hue: 9 },
  { id: 'crest', name: 'Crest', hue: 3 },
  { id: 'sprout', name: 'Sprout', hue: 1 },
  { id: 'drop', name: 'Drop', hue: 5 },
  { id: 'gear', name: 'Gear', hue: 6 },
  { id: 'wisp', name: 'Wisp', hue: 8 },
  { id: 'orbit', name: 'Orbit', hue: 2 },
  { id: 'horns', name: 'Horns', hue: 10 },
  { id: 'beanie', name: 'Beanie', hue: 3 },
  { id: 'jelly', name: 'Jelly', hue: 9 },
  { id: 'spark', name: 'Spark', hue: 1 },
  { id: 'hop', name: 'Hop', hue: 10 },
] as const;

export type StockAvatarId = (typeof STOCK_AVATARS)[number]['id'];

/**
 * The first set's ids (24 animals and objects, 2026-10-12 to 10-30), each
 * mapped to the new character nearest in spirit. Stored values are never
 * rewritten: a bot saved as `stock:fox` keeps that string, the daemon still
 * accepts it, and every client draws Tufts for it. So an older daemon, a pack
 * exported last week and a new client all agree without a migration.
 */
export const LEGACY_AVATARS: Readonly<Record<string, StockAvatarId>> = {
  robot: 'visor',
  bolt: 'antenna',
  cat: 'tufts',
  fox: 'tufts',
  owl: 'tufts',
  bear: 'bun',
  rabbit: 'hop',
  penguin: 'drop',
  octopus: 'jelly',
  frog: 'sprout',
  bird: 'crest',
  whale: 'wisp',
  dog: 'bun',
  panda: 'bun',
  lion: 'gear',
  alien: 'antenna',
  ghost: 'wisp',
  astronaut: 'visor',
  mushroom: 'beanie',
  cactus: 'sprout',
  rocket: 'drop',
  planet: 'orbit',
  bulb: 'spark',
  spark: 'spark',
};

/** A stock id, current or legacy, as the character to draw; null if neither. */
export function stockAvatarId(id: string): StockAvatarId | null {
  if (STOCK_AVATARS.some((a) => a.id === id)) return id as StockAvatarId;
  return LEGACY_AVATARS[id] ?? null;
}

/** FNV-1a, 32-bit. */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Murmur3's finalizer. FNV-1a's low bits are weak for short ids that differ
 * only in their last character (`bot_1`, `bot_2`), and the index below is
 * taken mod 16 -- the low bits exactly -- so they are mixed first.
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

/**
 * The character a bot wears until someone picks one: a pure function of its
 * id. No schema change and nothing to sync -- two clients agree on a face
 * without exchanging anything, and a rename leaves it alone. A test pins a few
 * ids to their characters so a change here cannot quietly re-face every bot.
 */
export function autoAvatar(id: string): StockAvatarId {
  return STOCK_AVATARS[avalanche(fnv1a(`face/${id}`)) % STOCK_AVATARS.length]!.id;
}

/** A character's palette slot (1..11). */
export function avatarHue(id: StockAvatarId): number {
  return STOCK_AVATARS.find((a) => a.id === id)?.hue ?? 11;
}

/** About 36KB of image. A 128px WebP is a tenth of that. */
export const MAX_AVATAR_CHARS = 48_000;

const RASTER = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** What a stored avatar value is. `invalid` covers anything unrecognised. */
export type AvatarKind =
  | { kind: 'none' }
  | { kind: 'stock'; id: StockAvatarId }
  | { kind: 'image'; src: string }
  | { kind: 'invalid' };

export function readAvatar(value: string | null | undefined): AvatarKind {
  if (!value) return { kind: 'none' };
  if (value.startsWith('stock:')) {
    const id = stockAvatarId(value.slice('stock:'.length));
    return id ? { kind: 'stock', id } : { kind: 'invalid' };
  }
  return avatarProblem(value) === null ? { kind: 'image', src: value } : { kind: 'invalid' };
}

/**
 * Why a value cannot be a bot's avatar, or null when it can.
 *
 * Runs on the daemon for every write. `atob` rather than `Buffer` so core
 * stays usable in the browser too.
 */
export function avatarProblem(value: string | null): string | null {
  if (value === null) return null;
  if (value.startsWith('stock:')) {
    return stockAvatarId(value.slice('stock:'.length)) ? null : 'That picture isn’t one of the stock avatars.';
  }
  if (value.length > MAX_AVATAR_CHARS) return 'That picture is too large. Choose a smaller one.';
  const m = RASTER.exec(value);
  if (!m) return 'A picture must be a PNG, JPEG or WebP image.';
  let head: string;
  try {
    head = atob(m[2]!.slice(0, 24));
  } catch {
    return 'That picture could not be read.';
  }
  const bytes = Array.from(head, (ch) => ch.charCodeAt(0));
  const type = m[1];
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp = head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP';
  const ok = (type === 'png' && isPng) || (type === 'jpeg' && isJpeg) || (type === 'webp' && isWebp);
  return ok ? null : 'That file is not the kind of image it says it is.';
}
