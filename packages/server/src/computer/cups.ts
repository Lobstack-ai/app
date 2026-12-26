/** Printers on macOS and Linux: both print through CUPS, with the same commands. */
import type { Printer, Printers } from '@harness/core';
import type { ComputerMore } from './more.js';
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

const NAME = /^[^-][^\s/#]*$/;
export function cups(run: Run, testPage: string): Pick<ComputerMore, 'printer' | 'addPrinter'> & { list(): Promise<Printers['printers']> } {
  return {
    async list() {
      const [text, jobs] = await Promise.all([quietly(run('lpstat', ['-p', '-d', '-v'])), quietly(run('lpstat', ['-o']))]);
      return text ? readCups(text, jobs ?? '') : [];
    },
    async printer(id, what, job) {
      if (!NAME.test(id) || (job !== undefined && !NAME.test(job))) throw new CantDo('That printer isn’t there any more.');
      if (what === 'main') await run('lpoptions', ['-d', id]);
      else if (what === 'test') await run('lp', ['-d', id, testPage]);
      else if (what === 'cancel') await run('cancel', [job ?? id]);
      else await run('lpadmin', ['-x', id]);
    },
    async addPrinter(p) {
      await run('lpadmin', ['-p', p.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Printer', '-E', '-v', p.uri, '-m', 'everywhere'], { timeoutMs: 60_000 });
    },
  };
}
