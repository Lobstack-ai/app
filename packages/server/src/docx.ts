import { strToU8, zipSync } from 'fflate';
import {
  decodeLogo,
  firstHeading,
  inlineText,
  parseInline,
  parseMarkdown,
  safeHref,
  type ChartSpec,
  type MdAlign,
  type MdBlock,
  type MdSpan,
} from '@harness/core';
import { chartDrawing, chartWorkbook, chartXml } from './docxChart.js';

/**
 * Markdown into a Word document that looks like somebody made it on purpose.
 *
 * WHY WRITE THE XML BY HAND. A .docx is a zip of a handful of XML parts, and
 * what makes one look professional is almost entirely `styles.xml`: a real
 * type scale, real heading styles (so Word's navigation pane and table of
 * contents work), list numbering that restarts per list, and tables with a
 * header row that repeats across pages. A library would add a dependency to
 * produce the same parts less deliberately. `fflate` was already here.
 *
 * The structure comes from core's `parseMarkdown` -- the same tree the screen
 * renders -- so a document reads the same in the app and in Word.
 *
 * Every piece of text is XML-escaped at the leaf (`xml()` below), which is
 * the same escape-at-the-leaf rule the HTML renderer follows: the source is
 * model output, and a `</w:t>` in it must be text, not structure.
 */

export interface DocxInput {
  markdown: string;
  /** Used for the document properties, and as a title when the text has no heading. */
  title?: string;
  author?: string;
  /** The workspace's logo, set in the first page's header: a letterhead. */
  logo?: DocxLogo | null;
}

export interface DocxLogo {
  data: Uint8Array;
  type: 'png' | 'jpeg';
  /** Pixels, for the aspect ratio. */
  width: number;
  height: number;
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ------------------------------------------------------------------ */
/* The body                                                            */
/* ------------------------------------------------------------------ */

class Body {
  parts: string[] = [];
  links: string[] = [];
  /** Native charts, in order: chart N is `word/charts/chartN.xml`. */
  charts: ChartSpec[] = [];
  /** One numbering instance per ordered list, so each restarts at its own start. */
  nums: Array<{ abstract: 0 | 1; start: number }> = [];

  link(href: string): string {
    this.links.push(href);
    return `rLink${this.links.length}`;
  }

  numFor(ordered: boolean, start: number): number {
    this.nums.push({ abstract: ordered ? 1 : 0, start });
    return this.nums.length; // numId is 1-based
  }
}

function runs(body: Body, raw: string, base: { code?: boolean; bold?: boolean } = {}): string {
  return parseInline(raw)
    .map((span) => run(body, { ...span, ...(base.bold ? { bold: true } : {}), ...(base.code ? { code: true } : {}) }))
    .join('');
}

function run(body: Body, span: MdSpan): string {
  const props: string[] = [];
  if (span.href) props.push('<w:rStyle w:val="Hyperlink"/>');
  else if (span.code) props.push('<w:rStyle w:val="InlineCode"/>');
  if (span.bold) props.push('<w:b/><w:bCs/>');
  if (span.italic) props.push('<w:i/><w:iCs/>');
  if (span.strike) props.push('<w:strike/>');
  const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  // Line breaks inside a run become Word breaks, not lost characters.
  const text = span.text
    .split('\n')
    .map((t) => `<w:t xml:space="preserve">${xml(t)}</w:t>`)
    .join('<w:br/>');
  const r = `<w:r>${rPr}${text}</w:r>`;
  return span.href ? `<w:hyperlink r:id="${body.link(span.href)}" w:history="1">${r}</w:hyperlink>` : r;
}

function para(style: string | null, content: string, extra = ''): string {
  const pPr = style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : '';
  return `<w:p>${pPr}${content}</w:p>`;
}

const JC: Record<Exclude<MdAlign, null>, string> = { left: 'left', center: 'center', right: 'right' };

function blocks(body: Body, list: MdBlock[], depth = 0, quote = false): void {
  for (const b of list) block(body, b, depth, quote);
}

function block(body: Body, b: MdBlock, depth: number, quote: boolean): void {
  switch (b.type) {
    case 'heading': {
      const level = Math.min(b.level, 4);
      body.parts.push(para(`Heading${level}`, runs(body, b.text)));
      return;
    }
    case 'paragraph': {
      const content = b.lines
        .map((line, i) => runs(body, line) + (i < b.lines.length - 1 ? (b.breaks[i] ? '<w:r><w:br/></w:r>' : '<w:r><w:t xml:space="preserve"> </w:t></w:r>') : ''))
        .join('');
      body.parts.push(para(quote ? 'Quote' : null, content));
      return;
    }
    case 'code': {
      const lines = b.text.split('\n');
      lines.forEach((line, i) => {
        const edge = i === 0 ? 'CodeFirst' : i === lines.length - 1 ? 'CodeLast' : 'Code';
        const style = lines.length === 1 ? 'CodeOnly' : edge;
        body.parts.push(para(style, `<w:r><w:t xml:space="preserve">${xml(line)}</w:t></w:r>`));
      });
      return;
    }
    case 'quote':
      blocks(body, b.blocks, depth, true);
      return;
    case 'hr':
      body.parts.push(para('Rule', ''));
      return;
    case 'chart': {
      const n = body.charts.push(b.spec);
      body.parts.push(chartDrawing(`rChart${n}`, n, b.spec.title || 'Chart'));
      return;
    }
    case 'image': {
      const href = safeHref(b.src);
      const label = `${b.alt || 'Image'}`;
      body.parts.push(para('Caption', run(body, href ? { text: label, href } : { text: label })));
      return;
    }
    case 'table': {
      const width = Math.max(b.head.length, ...b.rows.map((r) => r.length));
      const cell = (text: string, align: MdAlign, head: boolean): string => {
        const jc = align ? `<w:jc w:val="${JC[align]}"/>` : '';
        const p = `<w:p><w:pPr><w:pStyle w:val="TableText"/>${jc}</w:pPr>${runs(body, text, { bold: head })}</w:p>`;
        return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${p}</w:tc>`;
      };
      const row = (cells: string[], head: boolean): string =>
        `<w:tr>${head ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${Array.from(
          { length: width },
          (_, c) => cell(cells[c] ?? '', b.align[c] ?? null, head),
        ).join('')}</w:tr>`;
      body.parts.push(
        `<w:tbl><w:tblPr><w:tblStyle w:val="LobTable"/><w:tblW w:w="5000" w:type="pct"/>` +
          `<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>` +
          `<w:tblGrid>${'<w:gridCol/>'.repeat(width)}</w:tblGrid>` +
          row(b.head, true) +
          b.rows.map((r) => row(r, false)).join('') +
          `</w:tbl>`,
      );
      // Word glues a table to whatever follows; a spacer keeps them apart.
      body.parts.push(para('TableAfter', ''));
      return;
    }
    case 'list': {
      const numId = body.numFor(b.ordered, b.start);
      const ilvl = Math.min(depth, 5);
      for (const item of b.items) {
        const [first, ...rest] = item.blocks;
        const mark = item.checked === null ? '' : item.checked ? '☑ ' : '☐ ';
        const lead = first?.type === 'paragraph'
          ? (mark ? run(body, { text: mark }) : '') +
            first.lines.map((l, i) => runs(body, l) + (i < first.lines.length - 1 ? '<w:r><w:t xml:space="preserve"> </w:t></w:r>' : '')).join('')
          : mark ? run(body, { text: mark }) : '';
        // A task item is its box, not a bullet and a box.
        const marker =
          item.checked === null
            ? `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`
            : `<w:ind w:left="${360 + ilvl * 360}"/>`;
        body.parts.push(para('ListParagraph', lead, marker));
        const remaining = first?.type === 'paragraph' ? rest : item.blocks;
        for (const child of remaining) {
          if (child.type === 'list') block(body, child, depth + 1, quote);
          else if (child.type === 'paragraph') {
            body.parts.push(
              para('ListContinue', child.lines.map((l) => runs(body, l)).join('<w:r><w:t xml:space="preserve"> </w:t></w:r>'),
                `<w:ind w:left="${720 * (ilvl + 1)}"/>`),
            );
          } else block(body, child, depth + 1, quote);
        }
      }
      // Contextual spacing keeps items tight; this gives the list room after it.
      if (depth === 0) body.parts.push(para('TableAfter', ''));
      return;
    }
  }
}

/* ------------------------------------------------------------------ */
/* The package                                                         */
/* ------------------------------------------------------------------ */

const FONT = 'Aptos';
const FALLBACK = 'Calibri';
const MONO = 'Consolas';
const INK = '1F2328';
const MUTED = '57606A';
const ACCENT = '1F4E79';
const RULE = 'D0D7DE';
const WASH = 'F4F6F8';

function styles(): string {
  const font = `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FALLBACK}" w:eastAsia="${FALLBACK}"/>`;
  const heading = (id: string, name: string, size: number, before: number, after: number, color = INK, level = 0): string =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}" w:line="259" w:lineRule="auto"/><w:outlineLvl w:val="${level}"/></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const code = (id: string, name: string, top: boolean, bottom: boolean): string =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="39"/>` +
    `<w:pPr><w:spacing w:before="${top ? 120 : 0}" w:after="${bottom ? 200 : 0}" w:line="264" w:lineRule="auto"/>` +
    `<w:shd w:val="clear" w:color="auto" w:fill="${WASH}"/><w:ind w:left="144" w:right="144"/></w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/><w:color w:val="${INK}"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr>${font}<w:color w:val="${INK}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Subtitle"/><w:qFormat/>` +
    `<w:pPr><w:spacing w:before="0" w:after="80"/><w:contextualSpacing/></w:pPr><w:rPr><w:b/><w:color w:val="${INK}"/><w:spacing w:val="-10"/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:spacing w:after="360"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="12" w:color="${RULE}"/></w:pBdr></w:pPr><w:rPr><w:color w:val="${MUTED}"/><w:sz w:val="22"/></w:rPr></w:style>` +
    heading('Heading1', 'heading 1', 36, 480, 160, INK, 0) +
    heading('Heading2', 'heading 2', 28, 360, 120, ACCENT, 1) +
    heading('Heading3', 'heading 3', 24, 280, 80, INK, 2) +
    heading('Heading4', 'heading 4', 22, 240, 60, MUTED, 3) +
    `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${RULE}"/></w:pBdr><w:ind w:left="288"/></w:pPr><w:rPr><w:i/><w:color w:val="${MUTED}"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/><w:contextualSpacing/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="ListContinue"><w:name w:val="List Continue"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr></w:style>` +
    code('Code', 'Code', false, false) +
    code('CodeFirst', 'Code First', true, false) +
    code('CodeLast', 'Code Last', false, true) +
    code('CodeOnly', 'Code Only', true, true) +
    `<w:style w:type="paragraph" w:styleId="Rule"><w:name w:val="Rule"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${RULE}"/></w:pBdr><w:spacing w:before="120" w:after="240"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Figure"><w:name w:val="Figure"/><w:basedOn w:val="Normal"/><w:pPr><w:keepLines/><w:spacing w:before="160" w:after="240"/><w:jc w:val="center"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:i/><w:color w:val="${MUTED}"/><w:sz w:val="20"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="TableAfter"><w:name w:val="Table After"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120" w:line="120" w:lineRule="exact"/></w:pPr><w:rPr><w:sz w:val="8"/></w:rPr></w:style>` +
    `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0B5CAD"/><w:u w:val="single"/></w:rPr></w:style>` +
    `<w:style w:type="character" w:styleId="InlineCode"><w:name w:val="Inline Code"/><w:rPr><w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/><w:sz w:val="20"/><w:shd w:val="clear" w:color="auto" w:fill="${WASH}"/></w:rPr></w:style>` +
    `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>` +
    `<w:style w:type="table" w:styleId="LobTable"><w:name w:val="Lob Table"/><w:basedOn w:val="TableNormal"/>` +
    `<w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${RULE}"/><w:bottom w:val="single" w:sz="4" w:color="${RULE}"/><w:insideH w:val="single" w:sz="4" w:color="${RULE}"/></w:tblBorders>` +
    `<w:tblCellMar><w:top w:w="72" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="72" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="${INK}"/></w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${WASH}"/>` +
    `<w:tcBorders><w:bottom w:val="single" w:sz="8" w:color="${MUTED}"/></w:tcBorders></w:tcPr></w:tblStylePr></w:style>` +
    `</w:styles>`
  );
}

function numbering(nums: Body['nums']): string {
  const bullets = ['•', '◦', '▪', '•', '◦', '▪'];
  const decimals = ['decimal', 'lowerLetter', 'lowerRoman', 'decimal', 'lowerLetter', 'lowerRoman'];
  const lvl = (i: number, ordered: boolean): string => {
    const indent = 360 + i * 360;
    const fmt = ordered ? decimals[i]! : 'bullet';
    const text = ordered ? `%${i + 1}.` : bullets[i]!;
    const font = ordered ? '' : `<w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}"/><w:color w:val="${MUTED}"/></w:rPr>`;
    return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${xml(text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${indent + 360}" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
  };
  const abstract = (id: 0 | 1): string =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 6 }, (_, i) => lvl(i, id === 1)).join('')}</w:abstractNum>`;
  const instances = nums
    .map(
      (n, i) =>
        `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${n.abstract}"/>` +
        (n.abstract === 1 ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${n.start}"/></w:lvlOverride>` : '') +
        `</w:num>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}">${abstract(0)}${abstract(1)}${instances}</w:numbering>`;
}

/** Build the .docx bytes. Pure: no disk, no clock except the document's own dates. */
export function markdownToDocx(input: DocxInput, now = new Date()): Uint8Array {
  const tree = parseMarkdown(input.markdown);
  const body = new Body();

  // A document opens on its title. The first heading becomes it; otherwise the given title does.
  let rest = tree;
  const head = tree[0];
  const title = head?.type === 'heading' && head.level === 1 ? head.text : input.title?.trim() || firstHeading(tree) || '';
  if (head?.type === 'heading' && head.level === 1) rest = tree.slice(1);
  if (title) {
    body.parts.push(para('Title', runs(body, title)));
    const stamp = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    body.parts.push(para('Subtitle', run(body, { text: input.author ? `${input.author} · ${stamp}` : stamp })));
  }
  blocks(body, rest);

  const logo = input.logo ?? null;
  /*
   * A letterhead is the first page's header, and only the first page's:
   * `titlePg` gives page one its own header, and no default header means the
   * pages after it have none -- a logo on every page is a template, not a
   * letter.
   */
  const sect =
    `<w:sectPr>${logo ? '<w:headerReference w:type="first" r:id="rHeader"/>' : ''}<w:pgSz w:w="12240" w:h="15840"/>` +
    `<w:pgMar w:top="1296" w:right="1296" w:bottom="1296" w:left="1296" w:header="576" w:footer="720" w:gutter="0"/>` +
    `${logo ? '<w:titlePg/>' : ''}</w:sectPr>`;
  const document =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}"><w:body>${body.parts.join('')}${sect}</w:body></w:document>`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rStyles" Type="${R}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rNumbering" Type="${R}/numbering" Target="numbering.xml"/>` +
    body.links
      .map((href, i) => `<Relationship Id="rLink${i + 1}" Type="${R}/hyperlink" Target="${xml(href)}" TargetMode="External"/>`)
      .join('') +
    body.charts.map((_, i) => `<Relationship Id="rChart${i + 1}" Type="${R}/chart" Target="charts/chart${i + 1}.xml"/>`).join('') +
    (logo ? `<Relationship Id="rHeader" Type="${R}/header" Target="header1.xml"/>` : '') +
    `</Relationships>`;

  const iso = now.toISOString().replace(/\.\d+Z$/, 'Z');
  const docTitle = input.title?.trim() || inlineText(title) || 'Document';
  const core =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${xml(docTitle)}</dc:title><dc:creator>${xml(input.author ?? 'Lobstack')}</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>` +
    `</cp:coreProperties>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
        `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        (body.charts.length
          ? `<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>` +
            body.charts
              .map((_, i) => `<Override PartName="/word/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`)
              .join('')
          : '') +
        (logo
          ? `<Default Extension="${logo.type === 'png' ? 'png' : 'jpeg'}" ContentType="image/${logo.type}"/>` +
            `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`
          : '') +
        `</Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rDoc" Type="${R}/officeDocument" Target="word/document.xml"/>` +
        `<Relationship Id="rCore" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
        `</Relationships>`,
    ),
    'word/document.xml': strToU8(document),
    'word/styles.xml': strToU8(styles()),
    'word/numbering.xml': strToU8(numbering(body.nums)),
    'word/_rels/document.xml.rels': strToU8(rels),
    'docProps/core.xml': strToU8(core),
  };
  body.charts.forEach((spec, i) => {
    const n = i + 1;
    files[`word/charts/chart${n}.xml`] = strToU8(chartXml(spec, 'rWorkbook'));
    files[`word/charts/_rels/chart${n}.xml.rels`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rWorkbook" Type="${R}/package" Target="../embeddings/Microsoft_Excel_Worksheet${n}.xlsx"/>` +
        `</Relationships>`,
    );
    files[`word/embeddings/Microsoft_Excel_Worksheet${n}.xlsx`] = chartWorkbook(spec);
  });
  if (logo) {
    const ext = logo.type === 'png' ? 'png' : 'jpeg';
    files['word/header1.xml'] = strToU8(headerXml(logo, ext));
    files['word/_rels/header1.xml.rels'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rLogo" Type="${R}/image" Target="media/logo.${ext}"/></Relationships>`,
    );
    files[`word/media/logo.${ext}`] = logo.data;
  }
  return zipSync(files, { level: 6 });
}

const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const DML = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

/** The logo at letterhead size: half an inch tall, never wider than two and a half. */
export function logoExtent(width: number, height: number): { cx: number; cy: number } {
  const EMU = 914400;
  let cy = Math.round(EMU * 0.5);
  let cx = Math.round((cy * Math.max(1, width)) / Math.max(1, height));
  const maxW = Math.round(EMU * 2.5);
  if (cx > maxW) {
    cy = Math.round((cy * maxW) / cx);
    cx = maxW;
  }
  return { cx, cy };
}

function headerXml(logo: DocxLogo, ext: string): string {
  const { cx, cy } = logoExtent(logo.width, logo.height);
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:hdr xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}">` +
    `<w:p><w:pPr><w:pStyle w:val="Header"/><w:spacing w:after="240"/></w:pPr><w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="900" name="Logo" descr="Logo"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${DML}" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="${DML}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}">` +
    `<pic:nvPicPr><pic:cNvPr id="0" name="logo.${ext}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:hdr>`
  );
}

/** The workspace's stored logo as the writer wants it, or null. */
export function docxLogo(value: string | null | undefined): DocxLogo | null {
  const logo = decodeLogo(value);
  return logo ? { data: logo.bytes, type: logo.type, width: logo.width, height: logo.height } : null;
}

/** A file name from a title: lower-case words joined by hyphens, never empty. */
export function documentSlug(title: string): string {
  const slug = inlineText(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'document';
}
