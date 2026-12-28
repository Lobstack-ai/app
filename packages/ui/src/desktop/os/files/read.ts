import type { Deck, Sheet, ZipEntry } from '../../../lib/preview/ooxml.js';
import type { CalEvent } from '../../../lib/preview/ics.js';
import type { Notebook } from '../../../lib/preview/notebook.js';
import { parseTable } from '../../../lib/preview/csv.js';
import { blobTypeFor } from '../../../lib/preview/formats.js';
import { renderMarkdown } from '../../../lib/markdown.js';
import type { Kind } from './look.js';

/** What is in a file, ready to be drawn. */
export type Inside =
  | { t: 'text'; text: string; /** It can be saved back as it is: UTF-8, all of it. */ whole: boolean; ends: '\r\n' | '\n' }
  | { t: 'html'; html: string }
  | { t: 'sheets'; sheets: Sheet[] }
  | { t: 'deck'; deck: Deck }
  | { t: 'pdf'; bytes: Uint8Array }
  | { t: 'url'; url: string }
  | { t: 'zip'; entries: ZipEntry[]; locked: boolean }
  | { t: 'book'; book: Notebook }
  | { t: 'events'; events: CalEvent[] }
  | { t: 'odd' }
  /** It says it is one kind and what is in it isn't. */
  | { t: 'broken' };

export function textOf(bytes: Uint8Array): { text: string; whole: boolean; ends: '\r\n' | '\n' } | null {
  if (bytes.subarray(0, 8000).includes(0)) {
    /* Windows' own 16-bit text has a zero in every other place, and says so first. */
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
    return wide ? { text: new TextDecoder(wide).decode(bytes), whole: false, ends: '\n' } : null;
  }
  let text: string;
  let whole = true;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
    whole = false;
  }
  return { text, whole, ends: text.includes('\r\n') ? '\r\n' : '\n' };
}

const cells = (rows: string[][]): Sheet['rows'] => rows.map((r) => r.map((text) => ({ text, num: /^-?[$€£]?-?[\d,]+(\.\d+)?%?$/.test(text.trim()) && /\d/.test(text) })));

export async function readInside(kind: Kind, name: string, bytes: Uint8Array, mediaType = ''): Promise<Inside> {
  const office = () => import('../../../lib/preview/ooxml.js');
  try {
    switch (kind) {
      case 'img':
        if (/\.svgz?$/i.test(name)) return { t: 'url', url: await (await import('../../../lib/preview/svg.js')).svgImageUrl(new TextDecoder().decode(bytes)) };
        return { t: 'url', url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: blobTypeFor(mediaType, name) })) };
      case 'video':
      case 'audio':
        return { t: 'url', url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: blobTypeFor(mediaType, name) })) };
      case 'pdf':
        return { t: 'pdf', bytes };
      case 'sheet': {
        if (/\.(xlsx|xlsm)$/i.test(name) || bytes[0] === 0x50) return { t: 'sheets', sheets: (await office()).readXlsx(bytes) };
        const text = textOf(bytes);
        if (!text) return { t: 'broken' };
        const table = parseTable(text.text, name, 20_000);
        const rows = [table.header, ...table.rows];
        return { t: 'sheets', sheets: [{ name: 'Sheet 1', rows: cells(rows), width: Math.max(1, ...rows.map((r) => r.length)), truncated: table.truncated }] };
      }
      case 'doc':
        return { t: 'html', html: (await office()).readDocx(bytes).html };
      case 'deck':
        return { t: 'deck', deck: (await office()).readPptx(bytes) };
      case 'zip': {
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { t: 'broken' };
        return { t: 'zip', entries: (await office()).listZip(bytes), locked: ((bytes[6] ?? 0) & 1) === 1 };
      }
      case 'book': {
        const { parseNotebook } = await import('../../../lib/preview/notebook.js');
        return { t: 'book', book: parseNotebook(new TextDecoder().decode(bytes)) };
      }
      case 'cal': {
        const { parseIcs } = await import('../../../lib/preview/ics.js');
        return { t: 'events', events: parseIcs(new TextDecoder().decode(bytes)) };
      }
      case 'md': {
        const text = textOf(bytes);
        return text ? { t: 'html', html: renderMarkdown(text.text) } : { t: 'broken' };
      }
      case 'program':
        return { t: 'odd' };
      default: {
        const text = textOf(bytes);
        return text ? { t: 'text', ...text } : { t: 'odd' };
      }
    }
  } catch {
    return { t: 'broken' };
  }
}
