import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { question, readAnswer } from './findPrinters.js';
import { jpegSize, pdfOf, Scans } from './scans.js';

/** The start of a 1700 by 2200 color JPEG. */
const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108089806a403012200021101031101ffd9', 'hex');

describe('scans', () => {
  it('reads a page’s size from the picture', () => {
    expect(jpegSize(jpeg)).toEqual({ w: 1700, h: 2200, colors: 3 });
    expect(jpegSize(Buffer.from('89504e47', 'hex'))).toBeNull();
  });
  it('makes a PDF whose table points at its parts', () => {
    const pdf = pdfOf([jpeg, jpeg]).toString('latin1');
    expect(pdf).toContain('/Count 2');
    expect(pdf).toContain('/MediaBox [0 0 612.00 792.00]');
    const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(start, start + 4)).toBe('xref');
    [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => expect(pdf.slice(Number(m[1]), Number(m[1]) + 7 + String(i + 1).length - 1)).toBe(`${i + 1} 0 obj`));
  });
  it('saves beside a file of the same name, never over it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lob-scan-'));
    await writeFile(join(dir, 'Scan.pdf'), 'mine');
    const s = new Scans();
    const { page } = await s.page((to) => writeFile(to, jpeg));
    expect(await s.save([page], 'pdf', dir, 'Scan')).toBe(join(dir, 'Scan (2).pdf'));
    expect(await readFile(join(dir, 'Scan.pdf'), 'utf8')).toBe('mine');
    await expect(s.save(['../../etc/passwd'], 'photo', dir, 'x')).rejects.toThrow('nothing to save');
  });
});

describe('printers on this network', () => {
  const label = (s: string): Buffer => Buffer.concat([Buffer.from([Buffer.byteLength(s)]), Buffer.from(s)]);
  const rec = (name: Buffer, type: number, data: Buffer): Buffer => {
    const h = Buffer.alloc(10);
    h.writeUInt16BE(type, 0);
    h.writeUInt16BE(1, 2);
    h.writeUInt16BE(data.length, 8);
    return Buffer.concat([name, h, data]);
  };
  const service = Buffer.concat([label('_ipp'), label('_tcp'), label('local'), Buffer.from([0])]);
  const full = Buffer.concat([label('HP M479. 2nd floor'), service]);
  const host = Buffer.concat([label('hp1'), label('local'), Buffer.from([0])]);
  const answer = (rp: string): Buffer => {
    const head = Buffer.alloc(12);
    head.writeUInt16BE(4, 6);
    return Buffer.concat([head, rec(service, 12, full), rec(full, 33, Buffer.concat([Buffer.from([0, 0, 0, 0, 0x02, 0x77]), host])), rec(full, 16, Buffer.concat([label('txtvers=1'), label(`rp=${rp}`)])), rec(host, 1, Buffer.from([10, 0, 0, 4]))]);
  };
  it('reads a printer’s name and address from its answer', () => {
    expect(readAnswer(answer('ipp/print'))).toEqual([{ name: 'HP M479. 2nd floor', uri: 'ipp://10.0.0.4:631/ipp/print' }]);
    expect(readAnswer(answer('"; calc'))).toEqual([{ name: 'HP M479. 2nd floor', uri: 'ipp://10.0.0.4:631/ipp/print' }]);
    expect(readAnswer(question())).toEqual([]);
  });
  it('gives up on a name that points at itself', () => {
    const b = Buffer.alloc(24);
    b.writeUInt16BE(1, 6);
    b.writeUInt16BE(0xc00c, 12);
    expect(() => readAnswer(b)).toThrow();
  });
});
