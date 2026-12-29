/**
 * The copy of models.dev that comes with the app, and everyone's logo.
 *
 *   git clone --depth 1 https://github.com/anomalyco/models.dev /tmp/models.dev
 *   npm pack @lobehub/icons-static-svg && tar xzf lobehub-icons-*.tgz -C /tmp
 *   npx tsx scripts/gen-model-catalog.ts /tmp/models.dev /tmp/package/icons
 *
 * Writes packages/server/src/models/catalogData.ts and packages/ui/public/models/.
 * models.dev and LobeHub's icons, which fill the gaps, are MIT
 * (THIRD_PARTY_NOTICES.md). A logo is its owner's: used as it
 * is, only to say whose model it is.
 *
 * Read the diff of the addresses it prints before committing: a key a person
 * adds goes to these.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readCatalog } from '../packages/server/src/models/catalog.js';

const from = process.argv[2];
const icons = process.argv[3];
if (!from) throw new Error('Say where the models.dev repository is.');
const root = join(import.meta.dirname, '..');
const body: unknown = await (await fetch('https://models.dev/api.json')).json();
const makers: Record<string, string> = {};
for (const id of readdirSync(join(from, 'labs'))) {
  const toml = join(from, 'labs', id, 'lab.toml');
  const name = existsSync(toml) ? /^name\s*=\s*"([^"]+)"/m.exec(readFileSync(toml, 'utf8'))?.[1] : undefined;
  if (name) makers[id] = name;
}
const catalog = readCatalog(body, new Date().toISOString(), makers)!;
const gz = gzipSync(JSON.stringify(catalog), { level: 9 }).toString('base64');
writeFileSync(
  join(root, 'packages/server/src/models/catalogData.ts'),
  `/** models.dev as it was on ${catalog.at!.slice(0, 10)}, gzipped. Made by scripts/gen-model-catalog.ts: don't edit. MIT, see THIRD_PARTY_NOTICES.md. */\nexport const CATALOG_GZ =\n  '${gz}';\n`,
);

/* A logo is a drawing and nothing else: no script, no style, no address, no picture inside. */
const SAFE = /^(?:svg|g|path|circle|ellipse|rect|line|polygon|polyline|defs|clipPath|mask|linearGradient|radialGradient|stop|title|desc|use|symbol)$/;
function clean(svg: string): string | null {
  let s = svg;
  // Until nothing more comes out: taking one thing out can make another whole.
  for (let was = ''; was !== s; ) {
    was = s;
    s = s.replace(/<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<title>[\s\S]*?<\/title>|<desc>[\s\S]*?<\/desc>/gi, '');
  }
  s = s.trim();
  if (!s.startsWith('<svg') || s.length > 20_000) return null;
  for (const t of s.matchAll(/<([a-zA-Z:]+)/g)) if (!SAFE.test(t[1]!)) return null;
  /* Anything that isn't a tag by now is refused. */
  if (/<(?![a-zA-Z/])/.test(s)) return null;
  if (/\son\w+\s*=|javascript:|&#|url\(\s*(?!["']?#)|(?:href)\s*=\s*["'](?!#)/i.test(s)) return null;
  return `${s.replace(/\s+/g, ' ').replace(/> </g, '><')}\n`;
}
/** Makers models.dev has no drawing for, by the name LobeHub gives theirs. */
const LOBE: Readonly<Record<string, string>> = {
  amazon: 'aws', microsoft: 'microsoft', ibm: 'ibm', baidu: 'baidu', paddlepaddle: 'baidu', baai: 'baai', nousresearch: 'nousresearch', voyageai: 'voyage', inclusionai: 'antgroup', meituan: 'longcat',
  'aion-labs': 'aionlabs', rekaai: 'reka', relace: 'relace', perceptron: 'perceptron', kwaipilot: 'kwaipilot', allenai: 'ai2', 'aleph-alpha': 'alephalpha', fireworks: 'fireworks', baichuan: 'baichuan', krea: 'krea',
  'black-forest-labs': 'bfl', 'swiss-ai': 'apertis', cognitivecomputations: 'dolphin', 'inference-net': 'inference',
};
const out = join(root, 'packages/ui/public/models');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const had: string[] = [];
const color: string[] = [];
const left: string[] = [];
for (const id of new Set([...Object.keys(catalog.makers), ...Object.keys(catalog.sellers)])) {
  const file = [join(from, 'labs', id, 'logo.svg'), join(from, 'providers', id, 'logo.svg'), ...(icons && LOBE[id] ? [join(icons, `${LOBE[id]}.svg`)] : [])].find(existsSync);
  const svg = file ? clean(readFileSync(file, 'utf8')) : null;
  if (!svg) {
    left.push(id);
    continue;
  }
  writeFileSync(join(out, `${id}.svg`), svg);
  had.push(id);
  const paints = [...svg.matchAll(/(?:fill|stroke|stop-color)="([^"]+)"/g)].map((m) => m[1]!.toLowerCase()).filter((c) => !/^(?:none|currentcolor|url\(.*|#0{3,8}|black|#f{3,8}|white)$/.test(c));
  if (paints.length) color.push(id);
}
writeFileSync(join(root, 'packages/ui/src/desktop/modelLogos.json'), `${JSON.stringify({ has: had.sort(), color: color.sort() })}\n`);
console.log(`${catalog.models.length} models, ${Object.keys(catalog.sellers).length} sellers, ${Object.keys(catalog.makers).length} makers, ${Math.round(gz.length / 1024)} KB`);
console.log(`${had.length} logos (${color.length} in color). None for: ${left.join(', ')}`);
console.log(Object.entries(catalog.sellers).filter(([, s]) => s.api).map(([id, s]) => `${id} ${s.api}`).join('\n'));
