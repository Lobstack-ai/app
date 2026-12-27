/** Printing from the person's own window (print.ts), and the pages on an agent's card (printAgents.ts). Owner only. */
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { ErrorCodes, parsePrintTarget, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import { CantDo } from './computer/index.js';
import { neverReadReason } from './localFiles.js';
import { CantPrint, papers } from './print.js';
import { copiesOf, printersNow, type Printing } from './printAgents.js';
import { plainName } from './rpcFiles.js';
import type { RpcDeps } from './rpc.js';

type Methods = Extract<MethodName, `print.${string}`>;
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
const no = (message: string, code: (typeof ErrorCodes)[keyof typeof ErrorCodes] = ErrorCodes.BAD_REQUEST): ProtocolError => new ProtocolError(code, message);

export function printing(deps: RpcDeps): Printing {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw no("This workspace runs on someone else's computer. Its printers work only there.", ErrorCodes.FORBIDDEN);
  if (!deps.printing) throw no('LobstackOS can’t print from here.', ErrorCodes.CONFLICT);
  return deps.printing;
}
async function plainly<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof ProtocolError) throw err;
    if (err instanceof CantPrint || err instanceof CantDo) throw no(err.message, ErrorCodes.CONFLICT);
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw no('That file isn’t there any more.', ErrorCodes.NOT_FOUND);
    throw no(err instanceof Error ? err.message : String(err), ErrorCodes.CONFLICT);
  }
}
async function readable(path: unknown, deps: RpcDeps): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) throw no('That is not a full path.');
  const at = await realpath(path);
  const why = neverReadReason(at, { home: homedir(), protectedRoots: [deps.config.dataDir] });
  if (why) throw no(why, ErrorCodes.FORBIDDEN);
  return at;
}

export const printHandlers: { [M in Methods]: Handler<M> } = {
  'print.make': (p, deps) => {
    const { desk } = printing(deps);
    if ('html' in p) {
      if (typeof p.html !== 'string' || p.html.length > 20_000_000) throw no('That is too long to print from here.');
      return plainly(desk.fromHtml(p.html, String(p.name ?? 'Document').slice(0, 200)));
    }
    if ('tab' in p) {
      const { webBrowser } = deps;
      if (!webBrowser) throw no('Browser isn’t running here.', ErrorCodes.CONFLICT);
      return plainly(webBrowser.of().paper(String(p.tab)).then((x) => desk.fromPdf(x.name, x.pdf)));
    }
    if ('base64' in p) return plainly(desk.fromBytes(String(p.name ?? 'Document').slice(0, 200), Buffer.from(String(p.base64), 'base64')));
    return plainly(readable(p.path, deps).then((at) => desk.fromFile(at)));
  },
  'print.asked': async (p, deps) => {
    const at = printing(deps);
    const a = deps.store.approvals.require(p.approvalId);
    const t = parsePrintTarget(a.target);
    if (!t) throw no('That isn’t about printing.');
    const args = (JSON.parse(a.detailJson || '{}') as { args?: { copies?: unknown; color?: unknown } | null }).args ?? {};
    const name = /^Printer: (.+)$/m.exec(a.detail)?.[1];
    const to = (await plainly(printersNow(at))).find((x) => x.name === name);
    /* The agent's own folder is inside Lobstack's data, and it is this file the card is about. */
    const ready = await plainly(at.desk.fromFile(t.path));
    return { ...ready, printer: to?.id ?? '', copies: copiesOf(args.copies), color: args.color === true, ok: to?.agents === true };
  },
  'print.side': async (p, deps) => ({ id: await plainly(printing(deps).desk.side(Buffer.from(String(p.jpeg), 'base64'))) }),
  'print.send': async (p, deps) => {
    const at = printing(deps);
    const c = at.computer();
    if (!c) throw no('LobstackOS can’t reach this computer’s printers.', ErrorCodes.CONFLICT);
    if (typeof p.printer !== 'string' || !p.printer) throw no('Pick a printer.');
    const paper = papers.find((x) => x === p.paper) ?? 'Letter';
    const file = await plainly(at.desk.pdf(p));
    await plainly(c.more.print(p.printer, file, { name: String(p.name ?? 'Document').slice(0, 200), copies: copiesOf(p.copies), color: p.color === true, duplex: p.duplex === true, paper, land: p.land === true }));
    return { ...(await plainly(c.more.printers())), printers: await plainly(printersNow(at)) };
  },
  'print.save': async (p, deps) => {
    const { desk } = printing(deps);
    if (typeof p.folder !== 'string' || !isAbsolute(p.folder)) throw no('Which folder?');
    return plainly(
      (async () => {
        const folder = await realpath(p.folder);
        if (!(await stat(folder)).isDirectory()) throw new CantPrint('That is not a folder.');
        const why = neverReadReason(folder, { home: homedir(), protectedRoots: [deps.config.dataDir] });
        if (why) throw new CantPrint('That folder belongs to LobstackOS. Pick another.');
        return { path: await desk.save(p, folder, plainName(p.name)) };
      })(),
    );
  },
};
