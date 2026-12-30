import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { BRAND_MARKS, markSvg } from './markSvg.js';

it('public/marks has every mark, as drawn here (node scripts/gen-marks.mjs)', () => {
  for (const kind of Object.keys(BRAND_MARKS)) expect(readFileSync(new URL(`../../public/marks/${kind}.svg`, import.meta.url), 'utf8'), kind).toBe(markSvg(kind));
});
