#!/usr/bin/env node
/**
 * The connectors' marks (packages/ui/src/components/brandMarks.ts) as files,
 * for the one page that has no script: server connectors/arrival.ts.
 *
 *   node scripts/gen-marks.mjs      # after gen-brand-icons.mjs
 *
 * packages/ui/src/components/marks.test.ts fails when they differ.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

register();
const { BRAND_MARKS, markSvg } = await import('../packages/ui/src/components/markSvg.ts');
const dir = fileURLToPath(new URL('../packages/ui/public/marks/', import.meta.url));
mkdirSync(dir, { recursive: true });
for (const f of readdirSync(dir)) rmSync(dir + f);
for (const kind of Object.keys(BRAND_MARKS)) writeFileSync(`${dir}${kind}.svg`, markSvg(kind));
console.log(`${Object.keys(BRAND_MARKS).length} marks -> ${dir}`);
