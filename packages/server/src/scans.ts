/** What a scanner made: each page kept as a picture until it is saved, then one file in the person's folder. */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { constants, copyFile, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freeName } from './trash.js';

/** Width, height and colors of a JPEG, from its own header. */
export function jpegSize(b: Buffer): { w: number; h: number; colors: number } | null {
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1]!;
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { h: b.readUInt16BE(at + 5), w: b.readUInt16BE(at + 7), colors: b[at + 9]! };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

/** A PDF with one picture filling each page. JPEGs go in as they are. `dpi`: how they were scanned. */
export function pdfOf(pages: readonly Buffer[], dpi = 200): Buffer {
  const out: Buffer[] = [Buffer.from('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n', 'latin1')];
  const at: number[] = [];
  let size = out[0]!.length;
  const put = (b: Buffer): void => {
    out.push(b);
    size += b.length;
  };
  const obj = (n: number, body: string, stream?: Buffer): void => {
    at[n] = size;
    put(Buffer.from(`${n} 0 obj\n${body}\n`, 'latin1'));
    if (stream) {
      put(Buffer.from('stream\n', 'latin1'));
      put(stream);
      put(Buffer.from('\nendstream\n', 'latin1'));
    }
    put(Buffer.from('endobj\n', 'latin1'));
  };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((p, i) => {
    const s = jpegSize(p);
    if (!s) throw new Error('That page could not be read.');
    const [w, h] = [((s.w / dpi) * 72).toFixed(2), ((s.h / dpi) * 72).toFixed(2)];
    const n = 3 + i * 3;
    const draw = Buffer.from(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`, 'latin1');
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${s.w} /Height ${s.h} /ColorSpace /${s.colors === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.length} >>`, p);
    obj(n + 2, `<< /Length ${draw.length} >>`, draw);
  });
  const start = size;
  const count = 3 + pages.length * 3;
  put(Buffer.from(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(out);
}

const PAGE = /^[0-9a-f]{16}$/;
export class Scans {
  private readonly dir = join(tmpdir(), `lobstack-scans-${process.pid}`);
  private readonly file = (page: string): string => join(this.dir, `${page}.jpg`);

  /** Make a page: `scan` writes the picture. */
  async page(scan: (to: string) => Promise<void>): Promise<{ page: string; preview: string }> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const page = randomBytes(8).toString('hex');
    await scan(this.file(page));
    return { page, preview: `data:image/jpeg;base64,${(await readFile(this.file(page))).toString('base64')}` };
  }

  async save(pages: readonly string[], as: 'pdf' | 'photo', folder: string, name: string): Promise<string> {
    if (pages.length === 0 || pages.some((p) => !PAGE.test(p))) throw new Error('There is nothing to save.');
    if (!(await stat(folder)).isDirectory()) throw new Error('That is not a folder.');
    let first: string;
    if (as === 'pdf') {
      first = await freeName(folder, `${name}.pdf`);
      await writeFile(first, pdfOf(await Promise.all(pages.map((p) => readFile(this.file(p))))), { flag: 'wx' });
    } else {
      const made: string[] = [];
      for (const [i, p] of pages.entries()) {
        const to = await freeName(folder, `${name}${pages.length > 1 ? ` page ${i + 1}` : ''}.jpg`);
        await copyFile(this.file(p), to, constants.COPYFILE_EXCL);
        made.push(to);
      }
      first = made[0]!;
    }
    await Promise.all(pages.map((p) => rm(this.file(p), { force: true })));
    return first;
  }
}
