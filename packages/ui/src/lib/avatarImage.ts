import { MAX_AVATAR_CHARS, avatarProblem } from '@harness/core';

/** Square, and this many pixels a side: sharp at 2x in the largest place it is drawn (48px). */
export const AVATAR_PX = 128;

/**
 * Turn a picked file into an avatar value: centre-cropped to a square,
 * scaled to `AVATAR_PX`, re-encoded. Re-encoding is the point as much as the
 * size is -- whatever came in (a 12MB photo, a GIF, a PNG with metadata) goes
 * out as a few kilobytes of plain pixels, and an SVG never gets this far.
 */
export async function imageToAvatar(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) {
    throw new Error('Choose a PNG, JPEG, WebP or GIF image.');
  }
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_PX;
  canvas.height = AVATAR_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This window can’t process images.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_PX, AVATAR_PX);
  bitmap.close?.();

  // WebP where the engine can write it (it falls back to PNG silently when it
  // can't), then JPEG if that is still too big.
  for (const [type, quality] of [
    ['image/webp', 0.86],
    ['image/jpeg', 0.84],
    ['image/jpeg', 0.7],
  ] as const) {
    const url = canvas.toDataURL(type, quality);
    if (url.length <= MAX_AVATAR_CHARS && avatarProblem(url) === null) return url;
  }
  throw new Error('That image could not be made small enough. Try another.');
}
