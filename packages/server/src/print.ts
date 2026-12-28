/**
 * Printing. A document becomes a PDF here, once, and that file is what is
 * shown, saved and printed: nobody is shown one thing and handed another.
 *
 * PDFs go as they are. Pictures, notes, tables and plain files are laid out
 * by the app's own offline page renderer, which runs no script and reaches
 * nothing. The files made are the person's words, so they are readable only
 * by them and gone after an hour.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import type { PaperName, PrintReady } from '@harness/core';
import type { Renderer } from '@harness/browser/render';
import { markdownToHtmlPage } from './outputs/htmlDoc.js';
import { jpegSize, pdfOf } from './scans.js';
import { freeName } from './trash.js';

export class CantPrint extends Error {}
const MAX_BYTES = 60 * 1024 * 1024;
const KEEP_MS = 60 * 60_000;
const ID = /^[0-9a-f]{24}$/;
const PICTURES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml' };
const OFFICE = /\.(docx?|xlsx?|pptx?|odt|ods|odp|pages|numbers|key)$/i;

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The design's printed page: dark words on white, whatever theme the desktop has. */
const CSS = `@page{margin:0.75in}*{box-sizing:border-box}html{-webkit-print-color-adjust:exact}body{margin:0;font:14px/22px system-ui,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;color:#1A1B1F;background:#fff}
h1{font-size:26px;line-height:32px;margin:0 0 18px;font-weight:600}h2{font-size:16px;margin:20px 0 4px;font-weight:600;break-after:avoid}h3{font-size:14px;margin:16px 0 4px;break-after:avoid}p{margin:0 0 10px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;vertical-align:top;padding:7px 10px 7px 0;border-bottom:1px solid #DDDEE3}thead{display:table-header-group}tr{break-inside:avoid}
pre{margin:0;font:11.5px/15.5px ui-monospace,Consolas,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}ul,ol{margin:0 0 10px;padding-left:20px}img{max-width:100%}
.by{color:#666;margin-top:16px}.ev{display:flex;gap:16px}.ev span{width:70px;color:#666;flex:none}.pic{height:100vh;display:grid;place-items:center}.pic img{max-width:100%;max-height:100%;object-fit:contain}`;
/** `body` is a page this app wrote, or one a person's own window did. Scripts in it never run: the renderer has none. */
export const page = (title: string, body: string, extra = ''): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}${extra}</style></head><body>${body}</body></html>`;

function csvRows(text: string, sep: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep || c === '\n') {
      rows.at(-1)!.push(cell.replace(/\r$/, ''));
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  rows.at(-1)!.push(cell);
  return rows.filter((r) => r.some(Boolean));
}

/** A file as one HTML page, or null when it is a PDF already. */
export function pageOf(name: string, bytes: Buffer): string | null {
  const ext = extname(name).toLowerCase();
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return null;
  if (PICTURES[ext]) return page(name, `<div class="pic"><img src="data:${PICTURES[ext]};base64,${bytes.toString('base64')}" alt=""></div>`, '@page{margin:0.25in}');
  if (OFFICE.test(name)) throw new CantPrint(`${name} has to be opened to be laid out. Save it as a PDF, and print that.`);
  if (bytes.subarray(0, 8192).includes(0)) throw new CantPrint(`${name} isn’t something that prints. It opens in the app that made it.`);
  const text = bytes.toString('utf8');
  if (ext === '.md' || ext === '.markdown') return markdownToHtmlPage({ markdown: text, title: name.replace(/\.\w+$/, ''), theme: 'clean' });
  if (ext === '.csv' || ext === '.tsv') {
    const [head = [], ...rows] = csvRows(text, ext === '.tsv' ? '\t' : ',');
    const cells = (r: string[], tag: string): string => `<tr>${head.map((_, i) => `<${tag}>${esc(r[i] ?? '')}</${tag}>`).join('')}</tr>`;
    return page(name, `<h1>${esc(name.replace(/\.\w+$/, ''))}</h1><table><thead>${cells(head, 'th')}</thead><tbody>${rows.map((r) => cells(r, 'td')).join('')}</tbody></table>`, head.length > 5 ? '@page{size:landscape}' : '');
  }
  if (ext === '.txt' || ext === '') return page(name, text.split(/\r?\n/).map((l) => `<p>${esc(l) || '&nbsp;'}</p>`).join(''), 'p{margin:0;white-space:pre-wrap}');
  return page(name, `<pre>${esc(text)}</pre>`);
}

export class PrintDesk {
  private readonly dir = join(tmpdir(), `lobstack-print-${process.pid}`);
  constructor(private readonly renderer: () => Renderer | null | undefined) {}

  private file(id: string, ext: 'pdf' | 'jpg' = 'pdf'): string {
    if (!ID.test(id)) throw new CantPrint('Those pages aren’t here any more. Open the print window again.');
    return join(this.dir, `${id}.${ext}`);
  }
  private async put(bytes: Buffer, ext: 'pdf' | 'jpg' = 'pdf'): Promise<string> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const f of await readdir(this.dir)) {
      const at = join(this.dir, f);
      const s = await stat(at).catch(() => null);
      if (s && Date.now() - s.mtimeMs > KEEP_MS) await rm(at, { force: true });
    }
    const id = randomBytes(12).toString('hex');
    await writeFile(this.file(id, ext), bytes, { mode: 0o600 });
    return id;
  }

  async fromHtml(html: string, name: string): Promise<PrintReady> {
    const renderer = this.renderer();
    const made = renderer ? await renderer.pdf(html) : null;
    if (!made) throw new CantPrint('Pages can’t be laid out on this computer.');
    if (!made.ok) throw new CantPrint(made.reason === 'no-browser' ? 'LobstackOS lays pages out with Edge or Chrome, and neither is on this computer. Install one, then print again.' : `That couldn’t be laid out: ${made.error}`);
    return { id: await this.put(made.value), name, pdf: made.value.toString('base64') };
  }
  async fromFile(path: string): Promise<PrintReady> {
    const s = await stat(path);
    if (!s.isFile()) throw new CantPrint('Pick one file to print.');
    if (s.size > MAX_BYTES) throw new CantPrint('That file is too big to print from here.');
    return this.fromBytes(basename(path), await readFile(path));
  }
  async fromBytes(name: string, bytes: Buffer): Promise<PrintReady> {
    if (bytes.length > MAX_BYTES) throw new CantPrint('That file is too big to print from here.');
    const html = pageOf(name, bytes);
    return html === null ? { id: await this.put(bytes), name, pdf: bytes.toString('base64') } : this.fromHtml(html, name);
  }

  async fromPdf(name: string, pdf: Buffer): Promise<PrintReady> {
    return { id: await this.put(pdf), name, pdf: pdf.toString('base64') };
  }

  /** One side the window laid out. */
  async side(jpeg: Buffer): Promise<string> {
    if (jpeg.length > MAX_BYTES || !jpegSize(jpeg)) throw new CantPrint('That page could not be read.');
    return this.put(jpeg, 'jpg');
  }
  /** The file for a job: the PDF as it was made, or one of the sides given. */
  async pdf(p: { id?: string; sides?: string[] }): Promise<string> {
    if (p.sides?.length) return this.file(await this.put(pdfOf(await Promise.all(p.sides.slice(0, 500).map((s) => readFile(this.file(s, 'jpg')))))));
    const file = this.file(String(p.id));
    if (!(await stat(file).catch(() => null))) throw new CantPrint('Those pages aren’t here any more. Open the print window again.');
    return file;
  }
  async save(p: { id?: string; sides?: string[] }, folder: string, name: string): Promise<string> {
    const to = await freeName(folder, `${name}.pdf`);
    await writeFile(to, await readFile(await this.pdf(p)), { flag: 'wx' });
    return to;
  }
}
export const papers: readonly PaperName[] = ['Letter', 'Legal', 'A4', 'A5'];
