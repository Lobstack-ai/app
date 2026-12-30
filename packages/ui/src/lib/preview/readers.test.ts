import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { excelDate, formatNumber, listZip, readDocx, readPptx, readXlsx } from './ooxml.js';
import { parseIcs } from './ics.js';
import { parseNotebook, stripAnsi } from './notebook.js';
import { parseXml, textOf, first } from './xml.js';

/*
 * The readers against real files -- the fixtures in public/attachments were
 * written by python-docx, openpyxl, python-pptx and reportlab, not by this
 * code, so these tests are reading what other tools actually produce.
 */
const FIXTURES = fileURLToPath(new URL('../../../public/attachments/', import.meta.url));
const fixture = (sha: string): Uint8Array => new Uint8Array(readFileSync(`${FIXTURES}${sha}`));
const DOCX = 'f09713276ae4';
const XLSX = '5ebf4551c516';
const PPTX = '68b601bccd19';
const ZIP = '62795082dcc8';
const IPYNB = 'd90f6208029e';
const ICS = '857d2cefb4ab';
const bySha = (prefix: string): Uint8Array => {
  const name = (readFileSync(`${FIXTURES}../../src/client/fixtures.ts`, 'utf8').match(new RegExp(`sha256: '(${prefix}[0-9a-f]+)'`)) ?? [])[1];
  if (!name) throw new Error(`no fixture ${prefix}`);
  return fixture(name);
};

describe('Excel', () => {
  it('reads sheets, shared strings, number formats and dates', () => {
    const sheets = readXlsx(bySha(XLSX));
    expect(sheets.map((s) => s.name)).toEqual(['Forecast', 'Assumptions']);
    const [head, jan] = sheets[0]!.rows;
    expect(head!.map((c) => c.text)).toEqual(['Month', 'Bookings', 'Revenue', 'Margin', 'Close date']);
    expect(jan!.map((c) => c.text)).toEqual(['Jan 2027', '140,000', '$128,000.00', '68.0%', '2027-01-28']);
    expect(jan![1]!.num).toBe(true);
    expect(sheets[1]!.rows[1]!.map((c) => c.text)).toEqual(['Win rate', '24%', 'Last 4 quarters']);
  });

  it('formats like the file asks', () => {
    expect(formatNumber(1234.5, '#,##0.00')).toBe('1,234.50');
    expect(formatNumber(-0.125, '0.0%')).toBe('-12.5%');
    expect(formatNumber(0.1 + 0.2, 'General')).toBe('0.3');
    expect(excelDate(46023)).toBe('2026-01-01');
  });
});

describe('Word', () => {
  it('turns headings, runs, lists, tables and pictures into markup it wrote', () => {
    const { html, title } = readDocx(bySha(DOCX));
    expect(title).toBe('Board memo: Q3');
    expect(html).toContain('<h1>Board memo: Q3 results</h1>');
    expect(html).toContain('<h2>Where we are</h2>');
    expect(html).toContain('<strong>9.4%</strong>');
    expect(html).toContain('<em>West</em>');
    expect(html).toMatch(/<ol><li>Approve the 2027 hiring plan \(six roles\)\.<\/li><li>/);
    expect(html).toMatch(/<ul><li>Two renewals slipped into Q4\.<\/li>/);
    expect(html).toContain('<th>Metric</th>');
    expect(html).toMatch(/<img src="data:image\/png;base64,[A-Za-z0-9+/=]+" alt="[^"]*">/);
  });

  it('escapes text that looks like markup', () => {
    const { html } = readDocx(bySha(DOCX));
    expect(html).toContain('&lt;script&gt;alert(&quot;this is text, not code&quot;)&lt;/script&gt;');
    expect(html).not.toContain('<script');
  });

  it('refuses a hyperlink that is not http(s) or mailto', () => {
    const doc = `<?xml version="1.0"?><w:document xmlns:w="w" xmlns:r="r"><w:body>
      <w:p><w:hyperlink r:id="rId9"><w:r><w:t>click</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`;
    const rels = `<Relationships><Relationship Id="rId9" Type="x/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>`;
    const bytes = zipSync({ 'word/document.xml': strToU8(doc), 'word/_rels/document.xml.rels': strToU8(rels) });
    const { html } = readDocx(bytes);
    expect(html).toBe('<p>click</p>');
  });
});

describe('PowerPoint', () => {
  it('reads slides in order with titles, text, pictures, tables and notes', () => {
    const deck = readPptx(bySha(PPTX));
    expect(deck.width / deck.height).toBeCloseTo(16 / 9, 2);
    expect(deck.slides.map((s) => s.title)).toEqual(['Q3 Review', 'What moved', 'Revenue by region', 'Asks']);
    const moved = deck.slides[1]!;
    const words = moved.boxes.flatMap((b) => b.paragraphs.map((p) => p.runs.map((r) => r.text).join('')));
    expect(words).toContain('West overtook North');
    /* Placeholders with no position of their own take the layout's. */
    expect(moved.boxes.every((b) => b.w > 0 && b.h > 0)).toBe(true);
    const chart = deck.slides[2]!;
    expect(chart.boxes.some((b) => b.kind === 'image' && b.src?.startsWith('data:image/png;base64,'))).toBe(true);
    const callout = chart.boxes.find((b) => b.fill === '#2C6BB0' || b.fill === '#2c6bb0');
    expect(callout?.paragraphs[0]?.runs[0]).toMatchObject({ text: '+9.4%', size: 48, bold: true });
    expect(chart.notes).toBe('Pause here for questions on the West.');
    expect(deck.slides[3]!.boxes.find((b) => b.kind === 'table')?.rows?.[1]).toEqual(['Hiring plan', 'Ana', 'Oct 20']);
  });
});

describe('ZIP', () => {
  it('lists files without extracting them', () => {
    const names = listZip(bySha(ZIP)).map((e) => e.name);
    expect(names).toContain('board-pack/q3-board-report.pdf');
    expect(names).toContain('board-pack/data/forecast-2027.xlsx');
  });
});

describe('Jupyter', () => {
  it('reads cells, outputs and pictures, and never keeps HTML output', () => {
    const nb = parseNotebook(new TextDecoder().decode(bySha(IPYNB)));
    expect(nb.language).toBe('python');
    expect(nb.cells.map((c) => c.type)).toEqual(['markdown', 'code', 'code', 'code', 'code', 'markdown']);
    const [, , table, plot, error] = nb.cells;
    expect(table!.outputs).toEqual([{ kind: 'text', text: expect.stringContaining('annual    0.038'), stream: 'result' }]);
    expect(JSON.stringify(nb)).not.toContain('should not render');
    expect(plot!.outputs.map((o) => o.kind)).toEqual(['text', 'image']);
    expect(error!.outputs[0]).toMatchObject({ kind: 'error', name: 'KeyError' });
    expect(stripAnsi('\u001b[0;31mKeyError\u001b[0m')).toBe('KeyError');
  });

  it('refuses a picture whose payload is not base64', () => {
    const nb = parseNotebook(
      JSON.stringify({ cells: [{ cell_type: 'code', source: '', outputs: [{ output_type: 'display_data', data: { 'image/png': '"><script>' } }] }] }),
    );
    expect(nb.cells[0]!.outputs).toEqual([]);
  });
});

describe('calendars', () => {
  it('lists events with unfolded, unescaped text', () => {
    const events = parseIcs(new TextDecoder().decode(bySha(ICS)));
    expect(events.map((e) => e.summary)).toEqual(['Q3 board meeting', 'Board pack due', 'Finance stand-up']);
    expect(events[0]).toMatchObject({ location: 'Boardroom, 4th floor', organizer: 'Ana Ruiz', start: '14 Oct 2026, 16:00 UTC' });
    expect(events[0]!.attendees).toEqual(['Ben', 'Chloe']);
    expect(events[1]!.allDay).toBe(true);
    expect(events[2]!.recurring).toBe(true);
    expect(parseIcs('BEGIN:VEVENT\r\nSUMMARY:Long\r\n  line\r\nEND:VEVENT')[0]!.summary).toBe('Long line');
  });
});

describe('the XML reader', () => {
  it('decodes the five entities and numeric references, and nothing else', () => {
    const doc = parseXml('<a x="&quot;q&quot;">1 &lt; 2 &amp; &#x41;&#66; &custom;<![CDATA[<raw>]]></a>');
    const a = first(doc, 'a');
    expect(a?.attrs.x).toBe('"q"');
    expect(textOf(a)).toBe('1 < 2 & AB &custom;<raw>');
  });
});
