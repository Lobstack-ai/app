/**
 * Generate packages/ui/src/components/brandMarks.ts.
 *
 *   node scripts/gen-brand-icons.mjs
 *
 * WHY THIS SWITCHED FROM `simple-icons` TO `developer-icons`
 *
 * simple-icons ships one monochrome path per brand, which made for a tidy icon
 * system and a connector list where Notion, Stripe and Postgres were three
 * identical grey silhouettes. People do not recognise a brand by its outline;
 * they recognise it by its colour. Slack in particular is four colours and
 * nothing else — a monochrome Slack mark is just a shape.
 *
 * simple-icons also removes any mark whose owner asks to be removed, and Slack
 * is one of those, so the connector everybody looks for first was the one we
 * could not draw at all.
 *
 * `developer-icons` (MIT, xandemon) ships each vendor's mark in full colour as
 * published. The marks are used nominatively — to say which service a
 * connector reaches — which is the ordinary use for a list like this. The
 * trademarks remain their owners'; the MIT licence covers the collection, not
 * the marks in it, and nothing here is redrawn or restyled.
 *
 * HOW THE ICONS ARE READ
 *
 * The package is a React component bundle, and pulling React components into
 * this app for eight logos would ship 333 of them. So the paths are extracted
 * from the bundle at generation time and emitted as data. Each icon's paths
 * are keyed `<name>__N` in the bundle, which is what the parser below keys on.
 */

import { createRequire } from 'node:module';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/*
 * TWO SOURCES, BECAUSE NEITHER ONE HAS EVERY BRAND.
 *
 * developer-icons is a developer-tooling set: it has Slack, Postgres, GitHub,
 * Supabase, Figma, Jira, Discord and the rest in their real, multi-colour
 * form, and it has never heard of Google Drive, Linear, Stripe or Sentry.
 *
 * simple-icons has all four of those, monochrome, WITH the brand's own hex —
 * and for a brand whose mark is a single colour (Stripe is #635BFF and nothing
 * else; so are Linear and Notion), a simple-icons path filled with that hex is
 * not an approximation of the logo, it IS the logo.
 *
 * So the rule is: multi-colour marks come from developer-icons, single-colour
 * marks come from simple-icons filled with the vendor's own hex, and the
 * output is one shape either way. What must never happen is a grey silhouette
 * beside a full-colour mark, which is what shipping one source alone gives.
 */

/** Connector kind -> the icon's key in the developer-icons bundle. */
const DEV_ICONS = {
  github: 'gitHubDark',
  postgres: 'postgreSQL',
  slack: 'slack',
  supabase: 'supabase',
  figma: 'figma',
  jira: 'jira',
  discord: 'discord',
  cloudflare: 'cloudflare',
  vercel: 'vercelDark',
  mongodb: 'mongoDB',
  gitlab: 'gitLab',
  atlassian: 'atlassian',
  miro: 'miro',
  canva: 'canva',
  aws: 'aWS',
  azure: 'azure',
};

/*
 * Some multi-colour marks carry a near-black part meant to flip on dark
 * backgrounds: AWS's "aws" lettering is #252F3E beside the orange smile, and
 * AWS publishes it white on dark. For these, only the dark parts inherit the
 * tile's ink; the brand colours stay. Scrap.io and Salesloft are the same
 * case: their sites' white-on-dark logos turn the near-black part white. So are
 * Jotform's corner and Whimsical's outline.
 */
const INHERIT_DARK_PARTS = new Set(['aws', 'scrapio', 'salesloft', 'jotform', 'whimsical']);

/*
 * A one-colour mark that only reads as dark by the luminance test below, and
 * whose vendor shows it in that colour on dark backgrounds too. Gong's purple
 * (#7121DB) sits just under the cut-off, and gong.io's dark header keeps the
 * mark purple, so it keeps its fill rather than taking the tile's ink. So does fal's pink (#EC0648).
 */
const KEEP_OWN_COLOUR = new Set(['gong', 'fal']);

/** Connector kind -> simple-icons export, for brands developer-icons lacks. */
const SIMPLE_ICONS = {
  google: 'siGoogledrive',
  notion: 'siNotion',
  linear: 'siLinear',
  stripe: 'siStripe',
  sentry: 'siSentry',
  asana: 'siAsana',
  airtable: 'siAirtable',
  webflow: 'siWebflow',
  dropbox: 'siDropbox',
  zapier: 'siZapier',
  intercom: 'siIntercom',
  todoist: 'siTodoist',
  // developer-icons has Brave, drawn with elements the extractor does not read.
  'brave-search': 'siBrave',
  gmail: 'siGmail',
  'google-calendar': 'siGooglecalendar',
  'google-drive': 'siGoogledrive',
  // developer-icons draws Telegram with elements the extractor does not read.
  telegram: 'siTelegram',
  calcom: 'siCaldotcom',
  perplexity: 'siPerplexity',
  paypal: 'siPaypal',
  calendly: 'siCalendly',
  zoom: 'siZoom',
  x: 'siX',
  'meta-ads': 'siMeta',
  'facebook-pages': 'siFacebook',
  instagram: 'siInstagram',
  whatsapp: 'siWhatsapp',
  shopify: 'siShopify',
  robinhood: 'siRobinhood',
  hubspot: 'siHubspot',
  square: 'siSquare',
  adyen: 'siAdyen',
  alchemy: 'siAlchemy',
  // 2026-10-21, the fifth batch.
  buffer: 'siBuffer',
  resend: 'siResend',
  semrush: 'siSemrush',
  posthog: 'siPosthog',
  mixpanel: 'siMixpanel',
  datadog: 'siDatadog',
  greenhouse: 'siGreenhouse',
  contentful: 'siContentful',
  wordpress: 'siWordpress',
  quickbooks: 'siQuickbooks',
  // 2026-10-22, the team batch. Asana is above; Salesforce is not in simple-icons (scripts/brand-svgs).
  clickup: 'siClickup',
  zendesk: 'siZendesk',
  '1password': 'si1password',
  // 2026-12-30, the store batch. NOT `siFathom`: that is Fathom Analytics, another company.
  trello: 'siTrello',
  basecamp: 'siBasecamp',
  ticktick: 'siTicktick',
  evernote: 'siEvernote',
  coda: 'siCoda',
  lucid: 'siLucid',
  mailchimp: 'siMailchimp',
  hootsuite: 'siHootsuite',
  'help-scout': 'siHelpscout',
  wix: 'siWix',
  framer: 'siFramer',
  huggingface: 'siHuggingface',
  postman: 'siPostman',
  neon: 'siNeon',
  netlify: 'siNetlify',
  railway: 'siRailway',
  grafana: 'siGrafana',
  // 2026-12-30, the second store batch.
  bitly: 'siBitly',
  brevo: 'siBrevo',
  shortcut: 'siShortcut',
  sanity: 'siSanity',
  ifttt: 'siIfttt',
  betterstack: 'siBetterstack',
  trivago: 'siTrivago',
  upstash: 'siUpstash',
  cloudinary: 'siCloudinary',
};

/*
 * Kinds that are the same brand as another kind: the hosted server that
 * replaced a local package, and Figma's desktop app. One mark, looked up
 * through here, so a rebrand is one line and not two.
 *
 * monday.com, MetaMask, Phantom, Coinbase, Coinbase Wallet and eBay are in
 * neither source (or only as a wordmark), and come from the third source
 * below, as do the vendor-published marks the README there lists (HeyGen,
 * Higgsfield, Attio and the rest). A mark that is a gradient or a picture
 * comes whole from the fourth, scripts/brand-images/.
 */
const ALIASES = {
  'linear-hosted': 'linear',
  'notion-hosted': 'notion',
  'supabase-hosted': 'supabase',
  'sentry-hosted': 'sentry',
  'stripe-hosted': 'stripe',
  'airtable-hosted': 'airtable',
  'gitlab-hosted': 'gitlab',
  'alchemy-hosted': 'alchemy',
  'figma-desktop': 'figma',
  // Coinbase Developer Platform is Coinbase's: the same mark, a different server.
  'coinbase-cdp': 'coinbase',
  // The service-account 1Password replaced the desktop-app one; the same mark.
  '1password-vault': '1password',
};

const BUNDLE = require.resolve('developer-icons/dist/main.js');
const src = readFileSync(BUNDLE, 'utf8');

/** Every string literal that looks like `"<name>__<n>"`, with its offset. */
function iconSpan(name) {
  const first = src.indexOf(`"${name}__0"`);
  if (first === -1) return null;
  // The component runs from the `viewBox` just before its key to the last
  // `<name>__N` string. Both ends are anchored on the key rather than on
  // brace matching, because the bundle is minified and braces are unreliable.
  const startsAt = src.lastIndexOf('viewBox:', first);
  let end = first;
  for (let n = 1; ; n += 1) {
    const at = src.indexOf(`"${name}__${n}"`, end);
    if (at === -1) break;
    end = at + `"${name}__${n}"`.length;
  }
  return src.slice(startsAt, end);
}

const PATH_RE = /c\("path",\s*\{([^}]*?)\}/g;
const ATTR = (chunk, key) => {
  const m = new RegExp(`${key}:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(chunk);
  return m ? m[1] : null;
};

function readIcon(name) {
  const span = iconSpan(name);
  if (!span) throw new Error(`developer-icons has no "${name}"`);

  const viewBox = ATTR(span, 'viewBox') ?? '0 0 100 100';
  const paths = [];
  for (const m of span.matchAll(PATH_RE)) {
    const chunk = m[1];
    const d = ATTR(chunk, 'd');
    if (!d) continue;
    const fill = ATTR(chunk, 'fill');
    const fillRule = ATTR(chunk, 'fillRule');
    const clipRule = ATTR(chunk, 'clipRule');
    paths.push({ d, fill, fillRule, clipRule });
  }
  if (paths.length === 0) throw new Error(`no paths extracted for "${name}"`);

  /*
   * A gradient fill cannot come along, because its <defs> do not.
   *
   * Some marks in the set fill with `url(#supabase__a)` and define the
   * gradient in a <defs> block this extractor does not read. Emitted as-is the
   * path resolves to nothing and renders black, or vanishes — so Supabase
   * would have arrived as half a logo.
   *
   * Substituting the mark's own first solid colour gives a flat version of the
   * same shape in the same brand colour. That is a real simplification and it
   * is worth saying out loud: it is the logo, flattened, not a redraw.
   */
  const firstSolid = paths.find((p) => p.fill && !p.fill.startsWith('url('))?.fill ?? null;
  for (const p of paths) {
    if (p.fill?.startsWith('url(')) p.fill = firstSolid;
  }
  return { viewBox, paths };
}

/*
 * THE THIRD SOURCE: VENDORED SVG FILES.
 *
 * scripts/brand-svgs/<kind>.svg, each copied unchanged from an openly licensed
 * set (the README there names the set, version and licence of every file).
 * Only solid-filled <path>, <circle>, <ellipse> and <rect> are read; circles,
 * ellipses and rounded rects become arcs so the output stays one shape. A
 * <title> is a name, not a part of the drawing, and is skipped. Anything else
 * in a file throws, so a mark cannot arrive with a part missing.
 */
const VENDORED_DIR = join(ROOT, 'scripts/brand-svgs');

function readVendored(file) {
  const svg = readFileSync(join(VENDORED_DIR, file), 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
  if (!viewBox) throw new Error(`${file}: no viewBox`);
  const attr = (el, key) => new RegExp(`\\s${key}="([^"]*)"`).exec(el)?.[1] ?? null;
  const paths = [];
  for (const [el, tag] of svg.matchAll(/<([a-z]+)\b[^>]*>/g)) {
    if (tag === 'svg' || tag === 'title') continue;
    let d;
    if (tag === 'path') d = attr(el, 'd');
    else if (tag === 'circle' || tag === 'ellipse') {
      const [cx, cy] = [Number(attr(el, 'cx') ?? 0), Number(attr(el, 'cy') ?? 0)];
      const rx = Number(attr(el, tag === 'circle' ? 'r' : 'rx'));
      const ry = Number(attr(el, tag === 'circle' ? 'r' : 'ry'));
      d = `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`;
    } else if (tag === 'rect') {
      // Apollo.io's mark is its glyph on a rounded yellow square: the square is part of the mark.
      const [x, y] = [Number(attr(el, 'x') ?? 0), Number(attr(el, 'y') ?? 0)];
      const [w, h] = [Number(attr(el, 'width')), Number(attr(el, 'height'))];
      const r = Math.min(Number(attr(el, 'rx') ?? attr(el, 'ry') ?? 0), w / 2, h / 2);
      d = r
        ? `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`
        : `M${x} ${y}h${w}v${h}h${-w}z`;
    } else throw new Error(`${file}: <${tag}> is not read by this extractor`);
    const fill = attr(el, 'fill');
    if (!d || !fill || fill.startsWith('url(')) throw new Error(`${file}: <${tag}> without a solid fill`);
    paths.push({ d, fill, fillRule: attr(el, 'fill-rule'), clipRule: attr(el, 'clip-rule') });
  }
  if (paths.length === 0) throw new Error(`${file}: no shapes`);
  return { viewBox, paths };
}

/*
 * THE FOURTH SOURCE: THE VENDOR'S PICTURE, WHOLE.
 *
 * scripts/brand-images/<kind>.svg|png, for a mark published only with
 * gradients or only as a PNG. Tracing or flattening one would be a redraw, so
 * the file goes in as it is and is shown as an image.
 */
const IMAGES_DIR = join(ROOT, 'scripts/brand-images');
const IMAGE_TYPE = { svg: 'image/svg+xml', png: 'image/png' };

const si = await import('simple-icons');

const entries = [];
for (const [kind, name] of Object.entries(DEV_ICONS)) {
  const read = readIcon(name);
  const icon = INHERIT_DARK_PARTS.has(kind) ? inheritDarkParts(read) : inheritIfMonoDark(read);
  entries.push({ kind, ...icon });
  console.log(`  ${kind.padEnd(12)} developer-icons  ${name.padEnd(14)} ${icon.paths.length} path(s)`);
}
for (const [kind, exportName] of Object.entries(SIMPLE_ICONS)) {
  const icon = si[exportName];
  if (!icon) throw new Error(`simple-icons has no "${exportName}"`);
  entries.push({
    kind,
    // Filled with the vendor's own hex rather than left to inherit. These are
    // one-colour marks and their one colour is part of the mark — unless that
    // colour is near-black, in which case `inheritIfMonoDark` takes it off
    // again so the mark survives a dark tile.
    ...inheritIfMonoDark({
      viewBox: '0 0 24 24',
      paths: [{ d: icon.path, fill: `#${icon.hex}`, fillRule: null, clipRule: null }],
    }),
  });
  console.log(`  ${kind.padEnd(12)} simple-icons     ${icon.title.padEnd(14)} #${icon.hex}`);
}
for (const file of readdirSync(VENDORED_DIR).filter((f) => f.endsWith('.svg')).sort()) {
  const kind = file.replace(/\.svg$/, '');
  if (entries.some((e) => e.kind === kind)) throw new Error(`${kind} is in two sources`);
  const read = readVendored(file);
  const icon = KEEP_OWN_COLOUR.has(kind)
    ? read
    : INHERIT_DARK_PARTS.has(kind)
      ? inheritDarkParts(read)
      : inheritIfMonoDark(read);
  entries.push({ kind, ...icon });
  console.log(`  ${kind.padEnd(12)} brand-svgs      ${file.padEnd(14)} ${icon.paths.length} path(s)`);
}
for (const file of readdirSync(IMAGES_DIR).sort()) {
  const [kind, ext] = file.split('.');
  if (entries.some((e) => e.kind === kind)) throw new Error(`${kind} is in two sources`);
  if (!IMAGE_TYPE[ext]) throw new Error(`${file}: not an SVG or a PNG`);
  entries.push({ kind, viewBox: '0 0 24 24', paths: [], image: `data:${IMAGE_TYPE[ext]};base64,${readFileSync(join(IMAGES_DIR, file)).toString('base64')}` });
  console.log(`  ${kind.padEnd(12)} brand-images    ${file}`);
}
entries.sort((a, b) => a.kind.localeCompare(b.kind));

/*
 * A MARK THAT IS ONLY EVER NEAR-BLACK MUST INHERIT, NOT SPECIFY.
 *
 * GitHub, Notion, Sentry and Vercel are single-ink marks. Pinned to their own
 * hex they are correct on a white tile and invisible on a dark one — which is
 * exactly what the dark theme showed: a black GitHub cat on a #1b1b1f square.
 *
 * Every one of those brands publishes a monochrome treatment for precisely
 * this reason, and "monochrome" in a UI means `currentColor`. So a mark whose
 * every fill is dark loses its fills and takes the tile's ink: white on dark,
 * black on light, the brand's own shape either way.
 *
 * The test is on ALL fills, not any. Slack is four colours one of which is
 * darkish, and Slack must keep every one of them.
 */
function luminance(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function inheritDarkParts(icon) {
  return {
    ...icon,
    paths: icon.paths.map((p) => (p.fill?.startsWith('#') && luminance(p.fill) < 0.25 ? { ...p, fill: null } : p)),
  };
}

function inheritIfMonoDark(icon) {
  const fills = icon.paths.map((p) => p.fill).filter(Boolean);
  if (fills.length === 0) return icon;
  if (!fills.every((f) => f.startsWith('#') && luminance(f) < 0.25)) return icon;
  return { ...icon, paths: icon.paths.map((p) => ({ ...p, fill: null })) };
}

const lit = (v) => (v === null ? 'null' : JSON.stringify(v));
const body = entries
  .map((e) => {
    const paths = e.paths
      .map(
        (p) =>
          `      { d: ${JSON.stringify(p.d)}` +
          (p.fill ? `, fill: ${lit(p.fill)}` : '') +
          (p.fillRule ? `, fillRule: ${lit(p.fillRule)}` : '') +
          (p.clipRule ? `, clipRule: ${lit(p.clipRule)}` : '') +
          ` },`,
      )
      .join('\n');
    return `  ${JSON.stringify(e.kind).replace(/^"([a-z]+)"$/, '$1')}: {\n    viewBox: ${JSON.stringify(e.viewBox)},\n    ${e.image ? `paths: [],\n    image: ${JSON.stringify(e.image)},` : `paths: [\n${paths}\n    ],`}\n  },`;
  })
  .join('\n');

const out = `/**
 * Official brand marks for the connectors that have one.
 *
 * GENERATED by scripts/gen-brand-icons.mjs from \`developer-icons\` (MIT),
 * \`simple-icons\` (CC0) and the files in scripts/brand-svgs/ and brand-images/.
 * Do not edit by hand; re-run it to pick up a rebrand or a new connector.
 *
 * Each mark is the vendor's own, in the vendor's own colours, used
 * nominatively to say which service a connector reaches. Nothing is redrawn —
 * a freehand approximation of a trademark is both worse-looking and a
 * licensing question nobody wants to answer — and nothing is recoloured, so a
 * reader recognises Slack by the four colours that ARE Slack rather than by a
 * grey silhouette that could be anything.
 *
 * NOT EVERY CONNECTOR IS HERE. Filesystem, browser and the two custom-MCP
 * kinds have no brand to borrow, and keep the drawn glyphs in
 * \`ConnectorIcon.tsx\`: a folder, a globe, a plug. A glyph says what the
 * connector DOES, which is the right thing to say when there is no vendor.
 */

export interface BrandPath {
  d: string;
  /** The vendor's own fill. Absent means inherit. */
  fill?: string;
  fillRule?: string;
  clipRule?: string;
}

export interface BrandMark {
  /** The grid the paths are drawn on. Not always 24. */
  viewBox: string;
  paths: BrandPath[];
  /** The vendor's own picture, for a mark that is a gradient or a PNG: it has no paths. */
  image?: string;
}

export const BRAND_MARKS: Record<string, BrandMark> = {
${body}
};

/** Kinds drawn with another kind's mark: the same brand, a different server. */
const ALIASES: Record<string, string> = ${JSON.stringify(ALIASES, null, 2).replace(/"([a-z]+)":/g, '$1:').replace(/"/g, "'")};

/** The mark for a connector kind, or undefined when it has none. */
export function brandMark(kind: string): BrandMark | undefined {
  return BRAND_MARKS[kind] ?? BRAND_MARKS[ALIASES[kind] ?? ''];
}
`;

const dest = join(ROOT, 'packages/ui/src/components/brandMarks.ts');
writeFileSync(dest, out);
console.log(`\n${entries.length} marks -> ${dest}`);
