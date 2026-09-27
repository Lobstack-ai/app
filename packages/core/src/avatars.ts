/**
 * A bot's picture.
 *
 * `Bot.avatar` is one of three things:
 *
 *   - null: the generated mark (`BotSigil`), derived from the id. The default,
 *     and what every bot made before avatars existed keeps.
 *   - `stock:<id>`: one of the characters below, drawn by the client.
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

/** Hue is 1..10, the `--bot-N` palette in tokens.css. */
export const STOCK_AVATARS = [
  { id: 'robot', name: 'Robot', hue: 2 },
  { id: 'bolt', name: 'Bolt', hue: 6 },
  { id: 'cat', name: 'Cat', hue: 3 },
  { id: 'fox', name: 'Fox', hue: 9 },
  { id: 'owl', name: 'Owl', hue: 5 },
  { id: 'bear', name: 'Bear', hue: 4 },
  { id: 'rabbit', name: 'Rabbit', hue: 7 },
  { id: 'penguin', name: 'Penguin', hue: 10 },
  { id: 'octopus', name: 'Octopus', hue: 5 },
  { id: 'frog', name: 'Frog', hue: 8 },
  { id: 'bird', name: 'Bird', hue: 1 },
  { id: 'whale', name: 'Whale', hue: 10 },
  { id: 'dog', name: 'Dog', hue: 3 },
  { id: 'panda', name: 'Panda', hue: 1 },
  { id: 'lion', name: 'Lion', hue: 9 },
  { id: 'alien', name: 'Alien', hue: 8 },
  { id: 'ghost', name: 'Ghost', hue: 2 },
  { id: 'astronaut', name: 'Astronaut', hue: 6 },
  { id: 'mushroom', name: 'Mushroom', hue: 4 },
  { id: 'cactus', name: 'Cactus', hue: 8 },
  { id: 'rocket', name: 'Rocket', hue: 7 },
  { id: 'planet', name: 'Planet', hue: 9 },
  { id: 'bulb', name: 'Bright idea', hue: 3 },
  { id: 'spark', name: 'Spark', hue: 5 },
] as const;

export type StockAvatarId = (typeof STOCK_AVATARS)[number]['id'];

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
    const id = value.slice('stock:'.length);
    return STOCK_AVATARS.some((a) => a.id === id) ? { kind: 'stock', id: id as StockAvatarId } : { kind: 'invalid' };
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
    const id = value.slice('stock:'.length);
    return STOCK_AVATARS.some((a) => a.id === id) ? null : 'That picture isn’t one of the stock avatars.';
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
