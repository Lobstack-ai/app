/** Printers on macOS and Linux: both print through CUPS, with the same commands. */
import type { Printer, Printers } from '@harness/core';
import type { ComputerMore, PrintHow } from './more.js';
import { CantDo, quietly, type Run } from './run.js';

const where = (uri: string): string => (/^usb:/i.test(uri) ? 'Plugged in with USB' : /^(parallel|serial):/i.test(uri) ? 'Plugged in' : 'On this network');

/** `lpstat -p -d -v` and `lpstat -o`, in English (run.ts asks for C). */
export function readCups(text: string, jobs: string): Printer[] {
  const main = /system default destination: (\S+)/.exec(text)?.[1];
  const uri = new Map([...text.matchAll(/^device for ([^:]+): (.+)$/gm)].map((m) => [m[1]!, m[2]!]));
  return [...text.matchAll(/^printer (\S+) (.+)$/gm)].map((m): Printer => {
    const [, id = '', state = ''] = m;
    const mine = [...jobs.matchAll(/^(\S+)-(\d+)\s+(\S+)\s+(\d+)/gm)].filter((j) => j[1] === id);
    const bad = /disabled|not (?:connected|responding)|unplugged/i.test(state);
    return {
      id,
      name: id.replace(/_/g, ' '),
      where: where(uri.get(id) ?? ''),
      status: bad ? 'Not answering' : /now printing/i.test(state) ? 'Printing' : 'Ready',
      bad,
      main: id === main,
      jobs: mine.map((j) => ({ id: `${id}-${j[2]}`, name: `Job ${j[2]}`, status: 'Waiting' })),
    };
  });
}

/** `lpoptions -l`: whether it does color and both sides. Nothing said, nothing claimed. */
export function readCups2(text: string): Pick<Printer, 'color' | 'duplex'> {
  const line = (re: RegExp): string | undefined => text.split('\n').find((l) => re.test(l));
  const color = line(/^(ColorModel|print-color-mode|ColorMode|SelectColor)\//i);
  const sides = line(/^(Duplex|sides|EFDuplex)\//i);
  return { ...(color ? { color: /rgb|cmyk?|color(?!model)/i.test(color.split(':')[1] ?? '') } : {}), ...(sides ? { duplex: /DuplexNoTumble|two-sided|LongEdge/i.test(sides) } : {}) };
}
const MEDIA = { Letter: 'Letter', Legal: 'Legal', A4: 'A4', A5: 'A5' } as const;
export const lpArgs = (id: string, file: string, h: PrintHow): string[] => [
  '-d', id, '-n', String(h.copies), '-t', h.name.replace(/[^\p{L}\p{N}.,_()-]+/gu, ' ').trim().slice(0, 100) || 'Document',
  '-o', `media=${MEDIA[h.paper]}`, '-o', 'fit-to-page', '-o', `sides=${h.duplex ? (h.land ? 'two-sided-short-edge' : 'two-sided-long-edge') : 'one-sided'}`,
  '-o', `print-color-mode=${h.color ? 'color' : 'monochrome'}`, ...(h.color ? [] : ['-o', 'ColorModel=Gray']), '--', file,
];

const NAME = /^[^-][^\s/#]*$/;
export function cups(run: Run, testPage: string): Pick<ComputerMore, 'printer' | 'addPrinter' | 'print'> & { list(): Promise<Printers['printers']> } {
  /* CUPS lists a job by its number. What we sent, we know the name of. */
  const names = new Map<string, string>();
  const can = new Map<string, Pick<Printer, 'color' | 'duplex'>>();
  return {
    async print(id, file, how) {
      if (!NAME.test(id)) throw new CantDo('That printer isn’t there any more.');
      const said = await run('lp', lpArgs(id, file, how), { timeoutMs: 60_000 });
      const job = /request id is (\S+)/.exec(said)?.[1];
      if (job) names.set(job, how.name);
    },
    async list() {
      const [text, jobs] = await Promise.all([quietly(run('lpstat', ['-p', '-d', '-v'])), quietly(run('lpstat', ['-o']))]);
      if (!text) return [];
      const found = readCups(text, jobs ?? '');
      /* What a printer can do doesn't change while it is here. */
      await Promise.all(found.filter((x) => !can.has(x.id)).map(async (x) => can.set(x.id, readCups2((await quietly(run('lpoptions', ['-p', x.id, '-l']))) ?? ''))));
      return found.map((x) => ({ ...x, ...can.get(x.id), jobs: x.jobs.map((j) => ({ ...j, name: names.get(j.id) ?? j.name })) }));
    },
    async printer(id, what, job) {
      if (!NAME.test(id) || (job !== undefined && !NAME.test(job))) throw new CantDo('That printer isn’t there any more.');
      if (what === 'main') await run('lpoptions', ['-d', id]);
      else if (what === 'test') await run('lp', ['-d', id, testPage]);
      else if (what === 'cancel') await run('cancel', [job ?? id]);
      else if (what === 'hold' || what === 'resume') await run('lp', ['-i', job ?? id, '-H', what]);
      else await run('lpadmin', ['-x', id]);
    },
    async addPrinter(p) {
      await run('lpadmin', ['-p', p.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Printer', '-E', '-v', p.uri, '-m', 'everywhere'], { timeoutMs: 60_000 });
    },
  };
}
