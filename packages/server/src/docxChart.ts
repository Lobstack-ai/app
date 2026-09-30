import { strToU8, zipSync } from 'fflate';
import type { ChartSpec } from '@harness/core';

/*
 * A NATIVE WORD CHART.
 *
 * Not a picture of a chart: a DrawingML chart part with its numbers cached in
 * it, plus the spreadsheet those numbers came from embedded beside it. Word
 * draws it with its own chart engine, restyles it with the document theme,
 * and "Edit Data" opens the embedded workbook -- which is the difference
 * between a report somebody can update and one they have to redo.
 *
 * Element order below is not taste. The chart schema is a strict sequence,
 * and Word refuses the whole document ("unreadable content") over one child
 * out of place. Each builder follows CT_* order from ECMA-376 part 1, 21.2.
 */

const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/* The light-theme values of --chart-1..6 (tokens.css): paper is light. */
export const CHART_COLOURS = ['2C6BB0', '876216', '17766A', 'B5544B', '764FB0', '547520'];

/**
 * The colours and face a chart is drawn in. Word documents are always on
 * white paper, so they use the default; a slide deck on a dark theme passes
 * its own, or the axis labels would be dark grey on navy.
 */
export interface ChartPalette {
  series: string[];
  ink: string;
  text: string;
  grid: string;
  font: string;
}

export const DEFAULT_CHART_PALETTE: ChartPalette = {
  series: CHART_COLOURS,
  ink: '1F2328',
  text: '57606A',
  grid: 'D0D7DE',
  font: 'Aptos',
};

function x(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Spreadsheet column for a 0-based index: 0 → A, 1 → B, 26 → AA. */
export function column(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function fill(hex: string): string {
  return `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
}

function rich(pal: ChartPalette, text: string, size: number, bold: boolean, rot = ''): string {
  return (
    `<c:tx><c:rich><a:bodyPr${rot}/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}">${fill(pal.ink)}</a:defRPr></a:pPr>` +
    `<a:r><a:rPr lang="en-US" sz="${size}" b="${bold ? 1 : 0}">${fill(pal.ink)}</a:rPr><a:t>${x(text)}</a:t></a:r></a:p></c:rich></c:tx>`
  );
}

function strCache(ref: string, values: string[]): string {
  return (
    `<c:strRef><c:f>${ref}</c:f><c:strCache><c:ptCount val="${values.length}"/>` +
    values.map((v, i) => `<c:pt idx="${i}"><c:v>${x(v)}</c:v></c:pt>`).join('') +
    `</c:strCache></c:strRef>`
  );
}

function numCache(ref: string, values: number[]): string {
  return (
    `<c:numRef><c:f>${ref}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>` +
    values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('') +
    `</c:numCache></c:numRef>`
  );
}

function labels(pal: ChartPalette, opts: { value?: boolean; percent?: boolean }): string {
  // A percentage sits ON its slice, so it is white and bold to read against
  // the colour; a value sits above its bar, on the paper.
  const text = opts.percent ? `<a:defRPr sz="900" b="1">${fill('FFFFFF')}</a:defRPr>` : `<a:defRPr sz="800">${fill(pal.text)}</a:defRPr>`;
  return (
    `<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${text}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>` +
    `<c:showLegendKey val="0"/><c:showVal val="${opts.value ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/>` +
    `<c:showPercent val="${opts.percent ? 1 : 0}"/><c:showBubbleSize val="0"/></c:dLbls>`
  );
}

const CAT_AX = 500100;
const VAL_AX = 500200;

function axes(pal: ChartPalette, spec: ChartSpec): string {
  const unitTitle = spec.unit
    ? `<c:title>${rich(pal, spec.unit, 900, false, ' rot="-5400000" vert="horz"')}<c:overlay val="0"/></c:title>`
    : '';
  const axisText = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900">${fill(pal.text)}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  return (
    `<c:catAx><c:axId val="${CAT_AX}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>` +
    `<c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/>` +
    `<c:tickLblPos val="low"/><c:spPr><a:ln w="9525">${fill(pal.grid)}</a:ln></c:spPr>${axisText}` +
    `<c:crossAx val="${VAL_AX}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
    `<c:valAx><c:axId val="${VAL_AX}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>` +
    `<c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350">${fill(pal.grid)}</a:ln></c:spPr></c:majorGridlines>${unitTitle}` +
    `<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/>` +
    `<c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${axisText}` +
    `<c:crossAx val="${CAT_AX}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
  );
}

function series(pal: ChartPalette, spec: ChartSpec, i: number, body: (s: { tx: string; cat: string; val: string; colour: string }) => string): string {
  const n = spec.labels.length;
  const col = column(i + 1);
  return (
    `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>` +
    body({
      tx: `<c:tx>${strCache(`Sheet1!$${col}$1`, [spec.series[i]!.name])}</c:tx>`,
      cat: `<c:cat>${strCache(`Sheet1!$A$2:$A$${n + 1}`, spec.labels)}</c:cat>`,
      val: `<c:val>${numCache(`Sheet1!$${col}$2:$${col}$${n + 1}`, spec.series[i]!.values)}</c:val>`,
      colour: pal.series[i % pal.series.length]!,
    }) +
    `</c:ser>`
  );
}

function plot(pal: ChartPalette, spec: ChartSpec): string {
  const idx = spec.series.map((_, i) => i);
  if (spec.type === 'bar') {
    const direct = spec.labels.length * spec.series.length <= 12;
    return (
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
      idx
        .map((i) =>
          series(pal, spec, i, (s) => `${s.tx}<c:spPr>${fill(s.colour)}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>${direct ? labels(pal, { value: true }) : ''}${s.cat}${s.val}`),
        )
        .join('') +
      `<c:gapWidth val="60"/><c:overlap val="-8"/><c:axId val="${CAT_AX}"/><c:axId val="${VAL_AX}"/></c:barChart>` +
      axes(pal, spec)
    );
  }
  if (spec.type === 'line') {
    return (
      `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>` +
      idx
        .map((i) =>
          series(
            pal,
            spec,
            i,
            (s) =>
              `${s.tx}<c:spPr><a:ln w="28575" cap="rnd">${fill(s.colour)}<a:round/></a:ln></c:spPr>` +
              `<c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr>${fill(s.colour)}<a:ln w="9525"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:marker>` +
              `${s.cat}${s.val}<c:smooth val="0"/>`,
          ),
        )
        .join('') +
      `<c:marker val="1"/><c:axId val="${CAT_AX}"/><c:axId val="${VAL_AX}"/></c:lineChart>` +
      axes(pal, spec)
    );
  }
  // A pie is drawn as a doughnut, like on screen: the hole is where the eye
  // compares slices by arc rather than by area, which it does better.
  return (
    `<c:doughnutChart><c:varyColors val="1"/>` +
    series(pal, spec, 0, (s) => {
      const points = spec.labels
        .map(
          (_, p) =>
            `<c:dPt><c:idx val="${p}"/><c:bubble3D val="0"/><c:spPr>${fill(pal.series[p % pal.series.length]!)}<a:ln w="19050"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`,
        )
        .join('');
      return `${s.tx}${points}${labels(pal, { percent: true })}${s.cat}${s.val}`;
    }) +
    `<c:firstSliceAng val="0"/><c:holeSize val="52"/></c:doughnutChart>`
  );
}

/** word/charts/chartN.xml */
export function chartXml(spec: ChartSpec, workbookRel: string, pal: ChartPalette = DEFAULT_CHART_PALETTE): string {
  const legend = spec.type === 'pie' || spec.series.length > 1;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}">` +
    `<c:roundedCorners val="0"/>` +
    `<c:chart>` +
    (spec.title ? `<c:title>${rich(pal, spec.title, 1200, true)}<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : `<c:autoTitleDeleted val="1"/>`) +
    `<c:plotArea><c:layout/>${plot(pal, spec)}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>` +
    (legend ? `<c:legend><c:legendPos val="${spec.type === 'pie' ? 'r' : 't'}"/><c:overlay val="0"/></c:legend>` : '') +
    `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/>` +
    `</c:chart>` +
    `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900">${fill(pal.text)}<a:latin typeface="${pal.font}"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>` +
    `<c:externalData r:id="${workbookRel}"><c:autoUpdate val="0"/></c:externalData>` +
    `</c:chartSpace>`
  );
}

/**
 * The embedded workbook: labels down column A, one column per series.
 *
 * The smallest SpreadsheetML Excel opens without a repair prompt: a
 * workbook, one sheet, and a styles part (Excel repairs a package without
 * one). Strings are inline so there is no shared-strings table to keep in
 * step.
 */
export function chartWorkbook(spec: ChartSpec): Uint8Array {
  const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const cell = (ref: string, v: string | number): string =>
    typeof v === 'number'
      ? `<c r="${ref}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  const header = `<row r="1">${cell('A1', spec.unit ? `(${spec.unit})` : '')}${spec.series.map((s, i) => cell(`${column(i + 1)}1`, s.name)).join('')}</row>`;
  const rows = spec.labels
    .map(
      (l, r) =>
        `<row r="${r + 2}">${cell(`A${r + 2}`, l)}${spec.series.map((s, i) => cell(`${column(i + 1)}${r + 2}`, s.values[r]!)).join('')}</row>`,
    )
    .join('');
  const sheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="${S}"><sheetData>${header}${rows}</sheetData></worksheet>`;
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `</Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="${S}" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/styles.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="${S}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
        `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
        `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ),
  };
  return zipSync(files, { level: 6 });
}

/** EMU: 914400 per inch. A chart is the text width (6.5in) by 3.4in. */
export const CHART_CX = 5943600;
export const CHART_CY = 3108960;

/** The paragraph that places chart `rel` in the document. */
export function chartDrawing(rel: string, docPrId: number, title: string): string {
  return (
    `<w:p><w:pPr><w:pStyle w:val="Figure"/></w:pPr><w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${CHART_CX}" cy="${CHART_CY}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="Chart ${docPrId}" descr="${x(title)}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic xmlns:a="${A}"><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${R}" r:id="${rel}"/></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r></w:p>`
  );
}
