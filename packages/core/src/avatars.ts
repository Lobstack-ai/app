/**
 * A bot's picture.
 *
 * `Bot.avatar` is one of three things:
 *
 *   - null: Lob in the colour its id lands on (`autoAvatar`). The default,
 *     and what every bot made before avatars existed keeps.
 *   - `stock:<colour>`: a Lob in a colour the person picked.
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
 * Lob, Lobstack's mascot, in one of eleven colours (2026-10-31).
 *
 * Every agent is the same character -- one soft body, two tall eyes, nothing
 * else -- and agents differ only by colour. One shape people learn to read as
 * "an agent", and a colour that says which one. The body is the whole avatar:
 * there is no tile behind it.
 *
 * A stored value is `stock:<colour>`. The colours are the `--lob-<id>` tokens
 * in tokens.css, tuned per theme: saturated and distinct, never red (errors)
 * and never gold (a person's yes).
 *
 * The ORDER is load-bearing: `autoAvatar` indexes into it, so reordering or
 * removing one changes the colour of every agent that never picked its own.
 * Add at the end.
 */
export const STOCK_AVATARS = [
  { id: 'blue', name: 'Blue' },
  { id: 'teal', name: 'Teal' },
  { id: 'violet', name: 'Violet' },
  { id: 'apricot', name: 'Apricot' },
  { id: 'sky', name: 'Sky' },
  { id: 'magenta', name: 'Magenta' },
  { id: 'indigo', name: 'Indigo' },
  { id: 'mint', name: 'Mint' },
  { id: 'purple', name: 'Purple' },
  { id: 'pink', name: 'Pink' },
  { id: 'slate', name: 'Slate' },
] as const;

export type StockAvatarId = (typeof STOCK_AVATARS)[number]['id'];

/**
 * Every key an earlier set stored, as the colour that replaces it. Stored
 * values are never rewritten: a bot saved as `stock:fox` keeps that string,
 * the daemon still accepts it, and every client draws an apricot Lob for it.
 * So an older daemon, a pack exported last week and a new client agree
 * without a migration.
 *
 *   - the first set, 24 animals and objects (shipped 2026-10-12);
 *   - two sets that lived only on branches on 2026-10-30: sixteen creatures,
 *     then Lob in twelve head shapes, stored as `<shape>` or `<shape>-<1..11>`.
 *     A shape with a slot number takes the slot's colour (`SLOTS`).
 */
export const LEGACY_AVATARS: Readonly<Record<string, StockAvatarId>> = {
  // The first set.
  robot: 'slate',
  bolt: 'sky',
  cat: 'apricot',
  fox: 'apricot',
  owl: 'purple',
  bear: 'apricot',
  rabbit: 'pink',
  penguin: 'indigo',
  octopus: 'magenta',
  frog: 'mint',
  bird: 'sky',
  whale: 'blue',
  dog: 'apricot',
  panda: 'slate',
  lion: 'apricot',
  alien: 'mint',
  ghost: 'violet',
  astronaut: 'blue',
  mushroom: 'pink',
  cactus: 'mint',
  rocket: 'indigo',
  planet: 'violet',
  bulb: 'apricot',
  spark: 'teal',
  // The sixteen creatures ('spark' is in both).
  lob: 'blue',
  antenna: 'sky',
  visor: 'slate',
  bun: 'violet',
  tufts: 'magenta',
  crest: 'blue',
  sprout: 'teal',
  drop: 'indigo',
  gear: 'violet',
  wisp: 'purple',
  orbit: 'sky',
  horns: 'pink',
  beanie: 'blue',
  jelly: 'magenta',
  hop: 'pink',
  // The twelve shapes, each in its own slot's colour.
  round: 'blue',
  squircle: 'sky',
  tall: 'violet',
  wide: 'teal',
  egg: 'magenta',
  dome: 'indigo',
  hex: 'blue',
  cloud: 'purple',
  shield: 'violet',
  peak: 'pink',
  screen: 'slate',
  octo: 'sky',
};

/** The shapes set's colour slots, 1..11, as colours. */
const SLOTS: readonly StockAvatarId[] = [
  'teal', 'sky', 'blue', 'blue', 'indigo', 'violet', 'violet', 'purple', 'magenta', 'pink', 'slate',
];

const SHAPES = new Set(['round', 'squircle', 'tall', 'wide', 'egg', 'dome', 'hex', 'cloud', 'shield', 'peak', 'screen', 'octo']);

/** The part after `stock:`, current or legacy, as the colour to draw; null if neither. */
export function stockAvatarId(key: string): StockAvatarId | null {
  if (STOCK_AVATARS.some((a) => a.id === key)) return key as StockAvatarId;
  const slot = /^([a-z]+)-(\d{1,2})$/.exec(key);
  if (slot) {
    const n = Number(slot[2]);
    return SHAPES.has(slot[1]!) && n >= 1 && n <= SLOTS.length ? SLOTS[n - 1]! : null;
  }
  return LEGACY_AVATARS[key] ?? null;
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
 * taken from the low bits, so they are mixed first.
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
 * The colour a bot wears until someone picks one: a pure function of its id.
 * No schema change and nothing to sync -- two clients agree without
 * exchanging anything, and a rename leaves it alone. A test pins a few ids so
 * a change here cannot quietly recolour every bot.
 */
export function autoAvatar(id: string): StockAvatarId {
  return AUTO_AVATARS[avalanche(fnv1a(`face/${id}`)) % AUTO_AVATARS.length]!;
}

/**
 * The colours the automatic pick draws from: every one but slate. Grey reads
 * as "off" or "disabled" beside the others, so it is only worn when somebody
 * chooses it (Brandon, 2026-11-01).
 */
const AUTO_AVATARS: readonly StockAvatarId[] = STOCK_AVATARS.map((a) => a.id).filter((id) => id !== 'slate');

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
