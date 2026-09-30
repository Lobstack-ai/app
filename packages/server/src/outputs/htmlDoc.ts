import { chartSvg, parseInline, parseMarkdown, safeHref, type MdAlign, type MdBlock, type MdSpan } from '@harness/core';
import { fontFaceCss } from './fonts.js';
import { escapeHtml, type ImageLookup } from './design.js';

/**
 * A document as a standalone web page, and (printed by the renderer) as a PDF.
 *
 * Walks the same tree `parseMarkdown` gives the screen and the Word writer, so
 * a document reads the same in all three. The page carries its own fonts and
 * styles and loads nothing, so it opens the same anywhere, offline included.
 *
 * FOUR THEMES, NOT A THEME ENGINE. Each is a complete, deliberate stylesheet
 * over one shared base -- the base handles what every document needs (a
 * measure, a rhythm, tables that read, charts that print), and a theme only
 * decides character:
 *
 *   clean      white, quiet, blue accent. The default; right for most things.
 *   editorial  a magazine feature: big title, generous leading, pull quotes.
 *   report     a dark title band, numbered sections, striped tables.
 *   brief      dense and short: a one or two page memo that fits on a desk.
 */

export const DOC_THEMES = ['clean', 'editorial', 'report', 'brief'] as const;
export type DocTheme = (typeof DOC_THEMES)[number];
export const PAPERS = { a4: 'A4', letter: 'letter' } as const;
export type Paper = keyof typeof PAPERS;

export interface HtmlDocInput {
  markdown: string;
  title: string;
  author?: string;
  date?: string;
  theme?: DocTheme;
  paper?: Paper;
  logo?: { data: Uint8Array; type: 'png' | 'jpeg' } | null;
  images?: ImageLookup;
}

/* ------------------------------------------------------------------ */
/* Inline and block rendering                                           */
/* ------------------------------------------------------------------ */

function spans(raw: string): string {
  return parseInline(raw).map(span).join('');
}

function span(s: MdSpan): string {
  let out = escapeHtml(s.text);
  if (s.code) out = `<code>${out}</code>`;
  if (s.bold) out = `<strong>${out}</strong>`;
  if (s.italic) out = `<em>${out}</em>`;
  if (s.strike) out = `<s>${out}</s>`;
  if (s.href) out = `<a href="${escapeHtml(s.href)}">${out}</a>`;
  return out;
}

function alignAttr(a: MdAlign): string {
  return a ? ` class="al-${a}"` : '';
}

function image(alt: string, src: string, images?: ImageLookup): string {
  if (/^attachment:/i.test(src) && images) {
    const img = images(decodeURIComponent(src.replace(/^attachment:/i, '')));
    if (img && /^image\//.test(img.mediaType)) {
      return `<figure class="img"><img src="data:${img.mediaType};base64,${img.data.toString('base64')}" alt="${escapeHtml(alt)}">${alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : ''}</figure>`;
    }
  }
  // A remote image would be a request every time the page is opened; a link is not.
  const href = safeHref(src);
  return href
    ? `<p class="img-link"><a href="${escapeHtml(href)}">${escapeHtml(alt || href)}</a></p>`
    : alt
      ? `<p class="img-link">${escapeHtml(alt)}</p>`
      : '';
}

function blocks(list: MdBlock[], images?: ImageLookup): string {
  return list.map((b) => block(b, images)).join('\n');
}

function block(b: MdBlock, images?: ImageLookup): string {
  switch (b.type) {
    case 'heading': {
      const id = b.text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      return `<h${b.level} id="${id}">${spans(b.text)}</h${b.level}>`;
    }
    case 'paragraph': {
      const inner = b.lines.map((l, i) => spans(l) + (i < b.lines.length - 1 ? (b.breaks[i] ? '<br>' : ' ') : '')).join('');
      return `<p>${inner}</p>`;
    }
    case 'code':
      return `<pre><code${b.lang ? ` class="lang-${escapeHtml(b.lang)}"` : ''}>${escapeHtml(b.text)}</code></pre>`;
    case 'quote':
      return `<blockquote>${blocks(b.blocks, images)}</blockquote>`;
    case 'hr':
      return '<hr>';
    case 'table': {
      const head = b.head.map((h, i) => `<th${alignAttr(b.align[i] ?? null)}>${spans(h)}</th>`).join('');
      const rows = b.rows
        .map((r) => `<tr>${b.head.map((_, i) => `<td${alignAttr(b.align[i] ?? null)}>${spans(r[i] ?? '')}</td>`).join('')}</tr>`)
        .join('');
      return `<div class="table"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
    }
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
      const task = b.items.some((i) => i.checked !== null);
      const items = b.items
        .map((it) => {
          const box = it.checked === null ? '' : `<span class="box${it.checked ? ' done' : ''}"></span>`;
          // A one-paragraph item renders without its <p>, so a list stays tight.
          const only = it.blocks.length === 1 && it.blocks[0]!.type === 'paragraph';
          const inner = only ? block(it.blocks[0]!, images).replace(/^<p>|<\/p>$/g, '') : blocks(it.blocks, images);
          return `<li>${box}${inner}</li>`;
        })
        .join('');
      return `<${tag}${start}${task ? ' class="tasks"' : ''}>${items}</${tag}>`;
    }
    case 'image':
      return image(b.alt, b.src, images);
    case 'chart':
      return chartSvg(b.spec);
  }
}

/* ------------------------------------------------------------------ */
/* Styles                                                               */
/* ------------------------------------------------------------------ */

const CHART_CSS = `
.chart{margin:1.6em 0 1.8em;break-inside:avoid}
.chart__title{font-size:.86em;font-weight:600;margin:0 0 .6em;color:var(--ink)}
.chart__svg{display:block;width:100%;height:auto;overflow:visible;font-family:var(--sans);font-variant-numeric:tabular-nums}
.chart__grid{stroke:var(--line);stroke-width:1}.chart__zero{stroke:var(--muted);stroke-width:1}
.chart__tick,.chart__cat,.chart__legend,.chart__pct{font-size:12px;fill:var(--muted)}.chart__legend{fill:var(--ink)}
.chart__value{font-size:11px;font-weight:500;fill:var(--muted)}.chart__total{font-size:20px;font-weight:600;fill:var(--ink)}
.chart__end{font-size:12px;font-weight:500}.chart__hole{fill:var(--paper)}
.chart__line{fill:none;stroke-width:2.25;stroke-linejoin:round;stroke-linecap:round}.chart__slice{stroke:var(--paper);stroke-width:2}
.chart__s1{fill:var(--c1);stroke:var(--c1)}.chart__s2{fill:var(--c2);stroke:var(--c2)}.chart__s3{fill:var(--c3);stroke:var(--c3)}
.chart__s4{fill:var(--c4);stroke:var(--c4)}.chart__s5{fill:var(--c5);stroke:var(--c5)}.chart__s6{fill:var(--c6);stroke:var(--c6)}
rect[class^="chart__s"]{stroke:none}.chart__line[class*="chart__s"]{fill:none}circle[class^="chart__s"]{stroke:var(--paper);stroke-width:1.5}
.chart__s1-text{fill:var(--c1)}.chart__s2-text{fill:var(--c2)}.chart__s3-text{fill:var(--c3)}.chart__s4-text{fill:var(--c4)}.chart__s5-text{fill:var(--c5)}.chart__s6-text{fill:var(--c6)}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;background:var(--paper)}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:var(--size);line-height:var(--leading);font-feature-settings:"ss01","cv11"}
.doc{max-width:var(--measure);margin:0 auto;padding:72px 28px 96px}
.meta{display:flex;flex-wrap:wrap;gap:.35em 1.1em;margin:.9em 0 2.2em;font-family:var(--mono);font-size:.72em;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.logo{height:34px;width:auto;margin:0 0 28px}
h1,h2,h3,h4,h5,h6{color:var(--ink);font-weight:650;letter-spacing:-.02em;line-height:1.15;break-after:avoid}
h1{font-size:2.5em;font-weight:720;letter-spacing:-.035em;line-height:1.04;margin:0;text-wrap:balance}
h2{font-size:1.42em;margin:2.1em 0 .6em}
h3{font-size:1.1em;margin:1.7em 0 .45em}
h4,h5,h6{font-size:1em;margin:1.4em 0 .4em}
p{margin:0 0 .95em}
h1+p,.meta+p,header+p,.band+.doc>p:first-child{font-size:1.16em;line-height:1.55;color:var(--lede)}
a{color:var(--accent);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.18em}
strong{font-weight:620;color:var(--ink)}
ul,ol{margin:0 0 1em;padding-left:1.35em}
li{margin:.3em 0}li::marker{color:var(--muted)}
ul.tasks{list-style:none;padding-left:.2em}
.box{display:inline-block;width:.9em;height:.9em;border:1.5px solid var(--muted);border-radius:3px;margin-right:.55em;vertical-align:-.1em}
.box.done{background:var(--accent);border-color:var(--accent)}
blockquote{margin:1.4em 0;padding:.2em 0 .2em 1.1em;border-left:3px solid var(--accent);color:var(--lede)}
blockquote p:last-child{margin:0}
hr{border:0;height:1px;background:var(--line);margin:2.2em 0}
code{font-family:var(--mono);font-size:.86em;background:var(--code-bg);padding:.12em .36em;border-radius:5px}
pre{background:var(--code-bg);border:1px solid var(--line);border-radius:10px;padding:14px 16px;overflow-x:auto;margin:1.2em 0;break-inside:avoid}
pre code{background:none;padding:0;font-size:.8em;line-height:1.6}
.table{margin:1.4em 0 1.6em;overflow-x:auto;break-inside:avoid}
table{width:100%;border-collapse:collapse;font-size:.9em;font-variant-numeric:tabular-nums}
th{text-align:left;font-weight:600;color:var(--ink);padding:.6em .8em;border-bottom:1.5px solid var(--ink);vertical-align:bottom}
td{padding:.58em .8em;border-bottom:1px solid var(--line);vertical-align:top}
tr{break-inside:avoid}
.al-right{text-align:right}.al-center{text-align:center}
figure.img{margin:1.6em 0}figure.img img{max-width:100%;border-radius:8px;display:block}
figcaption{font-size:.8em;color:var(--muted);margin-top:.6em}
.img-link{font-size:.9em}
@media print{.doc{max-width:none;padding:0}}
`;

const THEMES: Record<DocTheme, string> = {
  clean: `:root{--paper:#FFFFFF;--ink:#15171C;--lede:#3E434C;--muted:#737883;--line:#E5E7EB;--accent:#2F54EB;--code-bg:#F5F6F8;
--size:15.5px;--leading:1.62;--measure:44rem;--c1:#2F54EB;--c2:#F0883E;--c3:#17A08B;--c4:#D9485F;--c5:#8957E5;--c6:#8C9A2B}
@page{margin:20mm 19mm 22mm}@media print{body{font-size:10.4pt}}`,

  editorial: `:root{--paper:#FCFBF8;--ink:#141412;--lede:#44423D;--muted:#7C7970;--line:#E7E3DA;--accent:#D2461E;--code-bg:#F3F0E9;
--size:16.5px;--leading:1.72;--measure:40rem;--c1:#D2461E;--c2:#1F3B5C;--c3:#C49A2C;--c4:#5E7F5B;--c5:#8A4F7D;--c6:#6B6B6B}
h1{font-size:3.35em;font-weight:800;letter-spacing:-.045em;line-height:.98}
h1::before{content:"";display:block;width:56px;height:5px;background:var(--accent);margin-bottom:28px;border-radius:3px}
h2{font-size:1.6em;font-weight:720;letter-spacing:-.03em;margin-top:2.4em}
h1+p,.meta+p,header+p{font-size:1.3em;line-height:1.5;font-weight:420}
blockquote{border:0;padding:0;margin:2em 0;font-size:1.45em;line-height:1.3;font-weight:600;letter-spacing:-.02em;color:var(--ink)}
blockquote::before{content:"\\201C";display:block;color:var(--accent);font-size:2em;line-height:.6;height:.4em}
th{border-bottom-color:var(--accent)}
@page{margin:22mm 24mm 24mm}
/* Print margins cannot take a colour, so on paper the page is white. */
@media print{:root{--paper:#FFFFFF}body{font-size:10.8pt}}`,

  report: `:root{--paper:#FFFFFF;--ink:#101828;--lede:#344054;--muted:#667085;--line:#E4E7EC;--accent:#0F766E;--code-bg:#F2F4F7;
--size:15px;--leading:1.6;--measure:46rem;--c1:#0F766E;--c2:#3B5BDB;--c3:#E8590C;--c4:#AE3EC9;--c5:#2B8A3E;--c6:#868E96}
.doc{counter-reset:sec}
.band{background:#0B1220;color:#F2F4F7;padding:64px 0 40px;margin-bottom:8px}
.band .inner{max-width:var(--measure);margin:0 auto;padding:0 28px}
.band h1{color:#FFFFFF;font-size:2.7em}
.band .meta{color:#98A2B3;margin-bottom:0}
.band .logo{filter:none}
.doc{padding-top:40px}
h2{counter-increment:sec;padding-top:.9em;border-top:1px solid var(--line)}
h2::before{content:counter(sec,decimal-leading-zero);display:inline-block;min-width:2.6em;font-family:var(--mono);font-size:.62em;font-weight:500;color:var(--accent);letter-spacing:.04em;vertical-align:.18em}
tbody tr:nth-child(even) td{background:#F8FAFB}
th{border-bottom-color:var(--accent);font-size:.82em;text-transform:uppercase;letter-spacing:.05em;color:var(--lede)}
@page{margin:18mm 18mm 20mm}
@media print{body{font-size:10.2pt}.band{border-radius:12px;padding:30px 32px 26px;margin:0}.band .inner{padding:0}.doc{padding-top:6mm}}`,

  brief: `:root{--paper:#FFFFFF;--ink:#111111;--lede:#333333;--muted:#6E6E6E;--line:#E6E6E6;--accent:#E0431C;--code-bg:#F5F5F5;
--size:14px;--leading:1.5;--measure:42rem;--c1:#E0431C;--c2:#1C1C1C;--c3:#8A8A8A;--c4:#2F6FDB;--c5:#C9A227;--c6:#4A8C5E}
.doc{padding-top:48px}
h1{font-size:1.9em;font-weight:720;letter-spacing:-.03em;padding-bottom:.5em;border-bottom:3px solid var(--accent)}
.meta{margin:.7em 0 1.4em}
h2{font-size:1.12em;margin:1.5em 0 .4em;text-transform:uppercase;letter-spacing:.04em;font-weight:680}
h3{font-size:1em;margin:1.2em 0 .3em}
p{margin-bottom:.7em}
h1+p,.meta+p,header+p{font-size:1.06em;font-weight:500;color:var(--ink)}
@page{margin:15mm 16mm 16mm}@media print{body{font-size:9.6pt}}`,
};

/* ------------------------------------------------------------------ */

export function markdownToHtmlPage(input: HtmlDocInput): string {
  const theme: DocTheme = input.theme && DOC_THEMES.includes(input.theme) ? input.theme : 'clean';
  const paper = PAPERS[input.paper ?? 'a4'] ?? 'A4';
  const tree = parseMarkdown(input.markdown);

  // The first # heading is the title block; everything after it is the body.
  const first = tree.findIndex((b) => b.type === 'heading' && b.level === 1);
  const title = first >= 0 ? (tree[first] as { text: string }).text : input.title;
  const body = first >= 0 ? [...tree.slice(0, first), ...tree.slice(first + 1)] : tree;

  const meta = [input.author, input.date].filter((s): s is string => Boolean(s && s.trim()));
  const logo = input.logo
    ? `<img class="logo" alt="" src="data:image/${input.logo.type};base64,${Buffer.from(input.logo.data).toString('base64')}">`
    : '';
  const head =
    `${logo}<h1>${spans(title)}</h1>` +
    (meta.length ? `<div class="meta">${meta.map((m) => `<span>${escapeHtml(m)}</span>`).join('')}</div>` : '');

  const main = blocks(body, input.images);
  const page =
    theme === 'report'
      ? `<header class="band"><div class="inner">${head}</div></header><main class="doc">${main}</main>`
      : `<main class="doc"><header>${head}</header>${main}</main>`;

  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${escapeHtml(input.title)}</title>` +
    `<style>${fontFaceCss()}</style>` +
    `<style>:root{--sans:"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;` +
    `--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}` +
    `@page{size:${paper}}${BASE_CSS}${CHART_CSS}${THEMES[theme]}</style>` +
    `</head><body>${page}</body></html>`
  );
}
