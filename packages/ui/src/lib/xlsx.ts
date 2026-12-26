/** A spreadsheet file, made on this computer: plain sheets with a bold first row, and money that adds up. */
export interface SheetPage {
  name: string;
  cols: readonly string[];
  /** A number is money, in dollars. */
  rows: ReadonlyArray<ReadonlyArray<string | number>>;
}

const enc = new TextEncoder();
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACK = 'http://schemas.openxmlformats.org/package/2006';
const safe = (s: string): string =>
  // Characters XML may not hold at all would make the whole file unreadable.
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function crc(b: Uint8Array): number {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

/** [bytes, value] pairs, little end first. */
function pack(...parts: ReadonlyArray<readonly [2 | 4, number]>): Uint8Array {
  const b = new Uint8Array(parts.reduce((n, [w]) => n + w, 0));
  const d = new DataView(b.buffer);
  let at = 0;
  for (const [w, v] of parts) {
    if (w === 2) d.setUint16(at, v, true);
    else d.setUint32(at, v, true);
    at += w;
  }
  return b;
}

/** Files side by side, not squeezed: these are small. */
export function zipOf(files: ReadonlyArray<readonly [string, string]>): Uint8Array {
  const out: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const b = enc.encode(text);
    const c = crc(b);
    const head = pack([4, 0x04034b50], [2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x5d97], [4, c], [4, b.length], [4, b.length], [2, n.length], [2, 0]);
    list.push(pack([4, 0x02014b50], [2, 20], [2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x5d97], [4, c], [4, b.length], [4, b.length], [2, n.length], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), n);
    out.push(head, n, b);
    at += head.length + n.length + b.length;
  }
  const size = list.reduce((s, x) => s + x.length, 0);
  const all = [...out, ...list, pack([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])];
  const zip = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of all) {
    zip.set(x, p);
    p += x.length;
  }
  return zip;
}

const letters = (i: number): string => (i < 26 ? '' : letters(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
const rels = (list: ReadonlyArray<readonly [string, string]>): string =>
  `${HEAD}<Relationships xmlns="${PACK}/relationships">${list.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE}/${type}" Target="${to}"/>`).join('')}</Relationships>`;

function page(s: SheetPage): string {
  const rows = [s.cols, ...s.rows];
  const cell = (v: string | number, r: number, c: number): string => {
    const at = `r="${letters(c)}${r}"`;
    if (typeof v === 'number') return `<c ${at} s="2"><v>${v}</v></c>`;
    /* Words are always words, so nothing in a name can run as a formula. */
    return v === '' ? '' : `<c ${at}${r === 1 ? ' s="1"' : ''} t="inlineStr"><is><t xml:space="preserve">${safe(v)}</t></is></c>`;
  };
  const wide = s.cols.map((_, c) => Math.min(48, Math.max(9, ...rows.slice(0, 200).map((r) => String(r[c] ?? '').length + 2))));
  return `${HEAD}<worksheet ${MAIN}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${wide.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
}

const STYLES = `${HEAD}<styleSheet ${MAIN}><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export function xlsx(book: readonly SheetPage[]): Uint8Array {
  const names = book.map((b) => safe(b.name.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31)));
  const part = (path: string, type: string): string => `<Override PartName="${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  return zipOf([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part('/xl/workbook.xml', 'sheet.main')}${part('/xl/styles.xml', 'styles')}${book.map((_, i) => part(`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}</Types>`],
    ['_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']])],
    ['xl/_rels/workbook.xml.rels', rels([...book.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`] as const), ['styles', 'styles.xml']])],
    ['xl/workbook.xml', `${HEAD}<workbook ${MAIN} xmlns:r="${OFFICE}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/styles.xml', STYLES],
    ...book.map((b, i) => [`xl/worksheets/sheet${i + 1}.xml`, page(b)] as const),
  ]);
}
