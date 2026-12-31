import { BRAND_MARKS } from './brandMarks.js';

export { BRAND_MARKS };

/** A connector's mark as an SVG file. Ink that inherits its colour is black there: the page puts it on white. */
export function markSvg(kind: string): string {
  const b = BRAND_MARKS[kind]!;
  const paths = b.paths.map((x) => `<path d="${x.d}"${x.fill ? ` fill="${x.fill}"` : ''}${x.fillRule ? ` fill-rule="${x.fillRule}"` : ''}${x.clipRule ? ` clip-rule="${x.clipRule}"` : ''}/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.viewBox}">${b.image ? `<image href="${b.image}" width="100%" height="100%"/>` : paths.join('')}</svg>\n`;
}
