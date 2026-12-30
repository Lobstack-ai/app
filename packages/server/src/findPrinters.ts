/**
 * Which printers are on this network: one mDNS question for the printers that
 * take pages without a driver (IPP Everywhere, which is AirPrint and Mopria),
 * and whoever answers. It reads names and an address, and sends nothing else.
 */
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import type { FoundPrinter } from '@harness/core';

const SERVICES = ['_ipps._tcp.local', '_ipp._tcp.local'];
const GROUP = '224.0.0.251';
const [A, PTR, TXT, SRV] = [1, 12, 16, 33];

export function question(): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(SERVICES.length, 4);
  /* The top bit asks for the answer to come straight back. */
  return Buffer.concat([head, ...SERVICES.map((s) => Buffer.concat([...s.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0, 0, PTR, 0x80, 1])]))]);
}

interface Rec {
  name: string;
  type: number;
  at: number;
  len: number;
}
function nameAt(b: Buffer, at: number): [name: string, next: number] {
  const parts: string[] = [];
  let next = -1;
  /* A name can point back at another. A broken one could point at itself, so there is a limit. */
  for (let hops = 0; hops < 40; hops += 1) {
    const n = b[at] ?? 0;
    if (n === 0) return [parts.join('.'), next < 0 ? at + 1 : next];
    if ((n & 0xc0) === 0xc0) {
      if (next < 0) next = at + 2;
      at = ((n & 0x3f) << 8) | (b[at + 1] ?? 0);
    } else {
      /* A printer's own name may have dots in it. */
      parts.push(b.toString('utf8', at + 1, at + 1 + n).replace(/\./g, '\u0000'));
      at += n + 1;
    }
  }
  throw new Error('A name that never ends.');
}
const plain = (s: string): string => s.replace(/\u0000/g, '.');

/** What one answer says. */
export function readAnswer(b: Buffer): FoundPrinter[] {
  const recs: Rec[] = [];
  let at = 12;
  for (let i = 0; i < b.readUInt16BE(4); i += 1) at = nameAt(b, at)[1] + 4;
  const count = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10);
  for (let i = 0; i < count && at < b.length; i += 1) {
    const [name, next] = nameAt(b, at);
    const len = b.readUInt16BE(next + 8);
    recs.push({ name, type: b.readUInt16BE(next), at: next + 10, len });
    at = next + 10 + len;
  }
  const out: FoundPrinter[] = [];
  for (const r of recs) {
    const service = SERVICES.find((s) => r.name.endsWith(`.${s}`));
    if (r.type !== SRV || !service) continue;
    const host = nameAt(b, r.at + 6)[0];
    const txt = recs.find((t) => t.type === TXT && t.name === r.name);
    const keys = new Map<string, string>();
    for (let k = txt?.at ?? 0; txt && k < txt.at + txt.len; k += (b[k] ?? 0) + 1) {
      const [key = '', ...rest] = b.toString('utf8', k + 1, k + 1 + (b[k] ?? 0)).split('=');
      keys.set(key.toLowerCase(), rest.join('='));
    }
    const a = recs.find((x) => x.type === A && x.name === host);
    const address = a ? [...b.subarray(a.at, a.at + 4)].join('.') : plain(host);
    /* `rp` is the printer's own path. Anything but plain path letters is not used. */
    const path = /^[\w./-]*$/.test(keys.get('rp') ?? '') ? (keys.get('rp') ?? 'ipp/print') : 'ipp/print';
    out.push({ name: plain(r.name.slice(0, -service.length - 1)), uri: `${service.startsWith('_ipps') ? 'ipps' : 'ipp'}://${address}:${b.readUInt16BE(r.at + 4)}/${path}` });
  }
  return out;
}

export async function findPrinters(waitMs = 3_500): Promise<FoundPrinter[]> {
  const found = new Map<string, FoundPrinter>();
  const homes = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n!.address);
  await Promise.all(
    homes.map(
      (home) =>
        new Promise<void>((resolve) => {
          const s = createSocket({ type: 'udp4', reuseAddr: true });
          const end = (): void => {
            clearTimeout(t);
            try {
              s.close();
            } catch {
              /* closed already */
            }
            resolve();
          };
          const t = setTimeout(end, waitMs);
          s.on('error', end);
          s.on('message', (m) => {
            try {
              for (const p of readAnswer(m)) if (!found.has(p.name)) found.set(p.name, p);
            } catch {
              /* not an answer we can read */
            }
          });
          s.bind(0, home, () => {
            s.setMulticastInterface(home);
            const ask = (): void => s.send(question(), 5353, GROUP, () => undefined);
            ask();
            setTimeout(() => t.hasRef() && ask(), waitMs / 3).unref();
          });
        }),
    ),
  );
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
