/** Text -> HTML text, every special character escaped. Same rule as markdown.ts. */
export function esc(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A link target we are willing to put in an href. Anything else is text. */
export function safeLink(url: string): string | null {
  const u = url.trim();
  return /^(https?:|mailto:)/i.test(u) ? u : null;
}

/** A six-digit hex colour from a file, or null. Never anything a style could be smuggled through. */
export function hexColour(v: string | undefined): string | null {
  return v && /^[0-9a-f]{6}$/i.test(v) ? `#${v}` : null;
}

/** Base64 for a byte array, without a 100MB call-stack spread. */
export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

/** Raster images we will inline as data: URLs, by magic number. */
export function sniffImage(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return 'image/webp';
  }
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  return null;
}

/** A data: URL for raster image bytes, or null when they are not a raster image. */
export function imageDataUrl(bytes: Uint8Array): string | null {
  const type = sniffImage(bytes);
  return type ? `data:${type};base64,${toBase64(bytes)}` : null;
}
