/**
 * Which printers agents may ask to use, and how one asks. Off for a printer
 * until the person turns it on (Settings › Printers and Scanners), and even
 * then every print is a card that shows the pages.
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { parsePrintTarget, printTarget, type LocalToolSpec, type Printer } from '@harness/core';
import type { ComputerDriver } from './computer/index.js';
import { expandLocalPath, neverReadReason } from './localFiles.js';
import { CantPrint, type PrintDesk } from './print.js';

export class AgentPrinters {
  private on: Set<string>;
  constructor(private readonly file: string | null) {
    let had: unknown = [];
    try {
      if (file) had = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      /* None yet. */
    }
    this.on = new Set(Array.isArray(had) ? had.filter((x): x is string => typeof x === 'string') : []);
  }
  may(id: string): boolean {
    return this.on.has(id);
  }
  set(id: string, on: boolean): void {
    if (on) this.on.add(id);
    else this.on.delete(id);
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify([...this.on]), { mode: 0o600 });
  }
}

export interface Printing {
  desk: PrintDesk;
  agents: AgentPrinters;
  computer: () => ComputerDriver | null | undefined;
}
export async function printersNow(p: Printing): Promise<Printer[]> {
  const c = p.computer();
  return c ? (await c.more.printers()).printers.map((x) => ({ ...x, agents: p.agents.may(x.id) })) : [];
}
const pick = (list: readonly Printer[], asked: string): Printer | undefined => {
  const q = asked.trim().toLowerCase();
  return q ? list.find((x) => x.id.toLowerCase() === q || x.name.toLowerCase() === q) : (list.find((x) => x.agents && x.main) ?? list.find((x) => x.agents) ?? list.find((x) => x.main) ?? list[0]);
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
export const copiesOf = (v: unknown): number => Math.max(1, Math.min(99, Math.round(Number(v) || 1)));

export function buildPrintTool(ctx: { botName: string; printing: Printing; home?: string; protectedRoots: readonly string[]; /** Its own folder first. */ own: () => readonly string[] }): LocalToolSpec {
  const home = ctx.home ?? homedir();
  const real = (raw: unknown): string => {
    const asked = String(raw ?? '').trim();
    const at = isAbsolute(asked) || /^~|^(desktop|documents|downloads|pictures)\b/i.test(asked) ? expandLocalPath(asked, home) : join(ctx.own()[0] ?? home, asked);
    try {
      return realpathSync.native(at);
    } catch {
      return at;
    }
  };
  const target = (args: unknown): string => printTarget(String(obj(args)['printer'] ?? '').trim(), real(obj(args)['path']));
  return {
    name: 'print_file',
    description:
      'Print a file on the person’s printer. They are always asked first and shown the pages. Works for a PDF, a picture, ' +
      'or a text, Markdown or CSV file; save anything else as a PDF first. Only when the person wants something on paper.',
    readOnly: false,
    irreversible: true,
    kind: 'write',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The file: a name in your own folder, "Documents/checklist.pdf", or a full path.' },
        printer: { type: 'string', description: 'Optional: which printer. Left out, their usual one.' },
        copies: { type: 'number', description: 'Optional, 1 to 99.' },
        color: { type: 'boolean', description: 'Optional. Black and white unless true.' },
      },
      required: ['path'],
    },
    targetFor: target,
    intentionFor: (args) => `Print ${basename(real(obj(args)['path']))}`,
    detailFor: async (args) => {
      const path = real(obj(args)['path']);
      const why = neverReadReason(path, { home, protectedRoots: ctx.protectedRoots, attached: ctx.own() });
      if (why) throw new Error(why);
      const list = await printersNow(ctx.printing);
      const to = pick(list, String(obj(args)['printer'] ?? ''));
      if (!to) throw new Error(list.length ? `There is no printer called ${String(obj(args)['printer'])}. There is ${list.map((x) => x.name).join(', ')}.` : 'There is no printer on this computer.');
      /* Laid out before anyone is asked, so a file that can't be printed is said to the agent, not to the person. */
      await ctx.printing.desk.fromFile(path);
      const n = copiesOf(obj(args)['copies']);
      return `Printer: ${to.name}\nCopies: ${n}\nColor: ${obj(args)['color'] === true ? 'Color' : 'Black and white'}`;
    },
    handler: async (args) => {
      const path = real(obj(args)['path']);
      const to = pick(await printersNow(ctx.printing), String(obj(args)['printer'] ?? ''));
      const c = ctx.printing.computer();
      if (!to || !c) throw new CantPrint('There is no printer on this computer any more.');
      if (!to.agents) throw new CantPrint(`${to.name} is off for agents. The person can turn it on in Settings, under Printers and Scanners.`);
      const ready = await ctx.printing.desk.fromFile(path);
      await c.more.print(to.id, await ctx.printing.desk.pdf(ready), { name: ready.name, copies: copiesOf(obj(args)['copies']), color: obj(args)['color'] === true, duplex: to.duplex === true, paper: 'Letter', land: false });
      return { printed: ready.name, printer: to.name };
    },
  };
}
export { parsePrintTarget };
