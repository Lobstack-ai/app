/*
 * THE WORKSPACE LOGO.
 *
 * Put at the top of every document a bot exports -- the first page's header
 * in Word, above the title in a PDF -- so a report reads as the company's,
 * not the tool's.
 *
 * Stored inline as a data URL, like an avatar (see avatars.ts for why), and
 * checked the same way: the declared type must match the file's own magic
 * number, because the value is rendered as an `<img src>` and SVG bytes behind
 * a `data:image/png` prefix is exactly how script would be smuggled in. PNG
 * and JPEG only -- the two formats Word embeds everywhere.
 */

/** About 256KB of image. The window scales a logo down before it is sent. */
export const MAX_LOGO_CHARS = 350_000;

const LOGO = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

export interface DecodedLogo {
  type: 'png' | 'jpeg';
  bytes: Uint8Array;
  width: number;
  height: number;
}

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pixel size from the file itself: PNG's IHDR, or a JPEG start-of-frame. */
export function imageSize(bytes: Uint8Array, type: 'png' | 'jpeg'): { width: number; height: number } | null {
  if (type === 'png') {
    if (bytes.length < 24) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    // SOF0..SOF15 carry the size, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    }
    i += 2 + len;
  }
  return null;
}

/** Why a value cannot be the logo, or null when it can. Null clears it. */
export function logoProblem(value: string | null): string | null {
  if (value === null) return null;
  if (value.length > MAX_LOGO_CHARS) return 'That logo is too large. Choose a smaller image.';
  const m = LOGO.exec(value);
  if (!m) return 'A logo must be a PNG or JPEG image.';
  let bytes: Uint8Array;
  try {
    bytes = decode(m[2]!);
  } catch {
    return 'That image could not be read.';
  }
  const type = m[1] as 'png' | 'jpeg';
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!((type === 'png' && isPng) || (type === 'jpeg' && isJpeg))) {
    return 'That file is not the kind of image it says it is.';
  }
  const size = imageSize(bytes, type);
  if (!size || size.width < 1 || size.height < 1) return 'That image could not be read.';
  return null;
}

/** The logo's bytes and size, or null for no logo or one that does not check out. */
export function decodeLogo(value: string | null | undefined): DecodedLogo | null {
  if (!value || logoProblem(value) !== null) return null;
  const m = LOGO.exec(value)!;
  const type = m[1] as 'png' | 'jpeg';
  const bytes = decode(m[2]!);
  const size = imageSize(bytes, type)!;
  return { type, bytes, ...size };
}
