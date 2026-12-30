/**
 * Drop the alpha channel from the iOS app icons.
 *
 *   node scripts/flatten-ios-icons.mjs [appiconset dir]
 *
 * `tauri icon` writes the iOS set into gen/apple/Assets.xcassets as RGBA PNGs,
 * even when every pixel is opaque. App Store Connect refuses an app whose
 * 1024 px icon has an alpha channel at all (ITMS-90717), so the Codemagic
 * build (codemagic.yaml) runs this after `tauri icon`. sharp is the repo
 * root's devDependency.
 */
import { readdirSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] ?? join(here, '../src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset'));
const pngs = readdirSync(dir).filter((f) => f.endsWith('.png'));
if (pngs.length === 0) throw new Error(`no icons in ${dir}`);
for (const name of pngs) {
  const file = join(dir, name);
  await sharp(file).flatten({ background: '#1a1a1d' }).removeAlpha().png({ compressionLevel: 9 }).toFile(`${file}.tmp`);
  renameSync(`${file}.tmp`, file);
}
console.log(`flattened ${pngs.length} icons in ${dir}`);
