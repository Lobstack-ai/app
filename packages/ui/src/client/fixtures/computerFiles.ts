import { accessAt, FILE_PIECE, type FileLevel, type FileEntry, type FileHit, type FilePlace, type FilePreview, type FileVersion, type FolderGrant, type FolderListing, type TrashItem } from '@harness/core';
import { unzipSync, zipSync } from 'fflate';
import { attachmentBytes } from '../../lib/attachmentUrl.js';
import { toBase64 } from '../../lib/preview/escape.js';
import { fixtureFolderGrants } from './localFiles.js';
import { demoComputer } from './settings.js';

/** A small computer for the demo (`?fixtures=1`): made-up folders that behave like the real service (server rpcFiles.ts, rpcFileWork.ts). */

const HOME = 'C:\\Users\\dan';
const DAY = 86_400_000;
interface Thing {
  size: number | null;
  at: number;
  text?: string;
  bytes?: Uint8Array;
  /** One of the demo's own files, under public/attachments. */
  sha?: string;
  by?: string;
  lines?: (FileVersion & { text?: string })[];
}
const now = Date.now();
const disk = new Map<string, Thing>();
let seq = 0;
const line = (botId: string | null, what: string, at: number, text?: string): FileVersion & { text?: string } => ({ id: `v${(seq += 1)}`, botId, what, at: new Date(at).toISOString(), kept: text !== undefined, ...(text === undefined ? {} : { text }) });
const folder = (path: string, ago = 9): void => void disk.set(path, { size: null, at: now - ago * DAY });
const file = (path: string, size: number, ago: number, o: Omit<Partial<Thing>, 'size' | 'at'> | string = {}): void => {
  const more = typeof o === 'string' ? { text: o } : o;
  disk.set(path, { size: more.text === undefined ? size : new TextEncoder().encode(more.text).length, at: now - ago * DAY, ...more });
};
const D = (p: string): string => `${HOME}\\${p}`;

folder('C:\\');
folder('C:\\Windows', 90);
folder('C:\\Program Files', 40);
folder('C:\\Users');
folder('C:\\Users\\Public', 40);
file('C:\\Users\\Public\\Holiday rota.csv', 0, 7, 'Week,Who,Shift\nDec 22,Sam,Mornings\nDec 29,Dana,Mornings\nJan 5,Priya,All day\n');
folder(HOME, 0);
for (const f of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos']) folder(D(f), 1);
folder('D:\\', 3);
folder('D:\\Archive', 60);

file(D('Desktop\\Offsite notes.txt'), 0, 0.1, 'Offsite, January 15\n\nVenue: Chicago, comparing 3\nPeople: 24\nBudget: $4,000\n\nThings to sort:\n- Caterer\n- Minibus from the depot\n- Projector\n');
file(D('Desktop\\Standup notes.md'), 0, 0.2, '# Standup\n\n## Done\n- Ledger matched every payout\n- Repo Watcher sent 6 follow-ups, all approved\n\n## Today\n- Decide on the Oakline deposit ($480)\n- Review the deck, slide 4\n\n## Blocked\n- Fence quotes need a site visit\n');
file(D('Desktop\\invoices.ts'), 0, 1, {
  by: 'bot_repo',
  text: "import { readPdf } from './pdf'\n\nexport interface Invoice {\n  vendor: string\n  number: string\n  amount: number\n  due: Date\n}\n\n// Reads every invoice in a folder. It never pays anything.\nexport async function readInvoices(folder: string): Promise<Invoice[]> {\n  const files = await list(folder, { ext: '.pdf' })\n  const out: Invoice[] = []\n  for (const f of files) {\n    const text = await readPdf(f)\n    out.push({ vendor: vendorOf(text), number: numberOf(text), amount: totalOf(text), due: dueOf(text) })\n  }\n  return out\n}\n",
});
file(D('Desktop\\Revenue by region.png'), 10_388, 5, { sha: '4a862857acbab3f3bf1bb4ba4ab0695a018a9fc1dc932cb3fbb63c49b8b18b77' });
file(D('Desktop\\Product walkthrough.webm'), 45_184, 14, { sha: 'a522eec4a6fa09db063b5088d24fd2ee10078169b8416e5d3122b2e9deac9b1c' });

folder(D('Documents\\Finance'), 0.2);
folder(D('Documents\\Finance\\Vendor contracts'), 28);
for (const [i, v] of ['Oakline Fencing', 'Cedar Table', 'Fly.io', 'Figma', 'Linear', 'AWS'].entries()) file(D(`Documents\\Finance\\Vendor contracts\\${v} contract.pdf`), 14_660, 28 + i, { sha: '582ad4c34c4552a997ba488e3f05ad0c3c0a72275091bcb81529a427c067d0c9' });
folder(D('Documents\\Finance\\November receipts'), 26);
for (const v of ['figma-nov', 'fly-nov', 'linear-nov', 'slack-nov']) file(D(`Documents\\Finance\\November receipts\\${v}.pdf`), 14_660, 26, { sha: '582ad4c34c4552a997ba488e3f05ad0c3c0a72275091bcb81529a427c067d0c9' });
const SPEND = 'Date,Vendor,Amount,Receipt,Matched\nNov 2,Google Workspace,$168.00,google-nov.pdf,Yes\nNov 3,Figma,$45.00,figma-nov.pdf,Yes\nNov 4,Slack,$96.00,slack-nov.pdf,Yes\nNov 5,Amtrak,$74.00,amtrak-1105.pdf,Yes\nNov 9,Fly.io,$240.00,invoice-4021.pdf,Yes\nNov 12,Linear,$64.00,linear-nov.pdf,Yes\nNov 17,Hotel Indigo,$412.00,,No\nNov 20,GitHub,$84.00,github-nov.pdf,Yes\n';
file(D('Documents\\Finance\\November card spend.csv'), 0, 0.2, {
  by: 'bot_ledger',
  text: SPEND,
  lines: [
    line('bot_ledger', 'Marked 1 row that has no receipt', now - 0.2 * DAY),
    line('bot_ledger', 'Added 8 rows from the November statement', now - 0.21 * DAY, SPEND.replace(/,(Yes|No)$/gm, ',')),
    line(null, 'Made this file', now - 26 * DAY, 'Date,Vendor,Amount,Receipt,Matched\n'),
  ],
});
file(D('Documents\\Finance\\Forecast 2027.xlsx'), 6_138, 0.3, { sha: '5ebf4551c516cb53f34fb6c61d5643dc17a4f50a2881c7e1daedbf7410cbe7e8' });
file(D('Documents\\Finance\\Q3 board report.pdf'), 15_288, 5, { sha: '9d18c9d4654e0de73edd5b107401d3bebd2087bf357b6a0c73b6051b1bcc6200' });
file(D('Documents\\Finance\\Payroll December.csv'), 0, 6, 'Name,Role,Hours,Pay date\nDana Reyes,Founder,160,Dec 31\nSam Whitfield,Operations,152,Dec 31\nPriya Shah,Sales,148,Dec 31\n');
file(D('Documents\\Finance\\Tax 2026 checklist.md'), 0, 36, '# Tax 2026 checklist\n\n- [x] Card statements, Jan to Nov\n- [x] Payroll summaries\n- [x] Vendor contracts\n- [ ] December statement\n- [ ] Home office split\n');
folder(D('Documents\\Fence quotes'), 5);
folder(D('Documents\\Contracts'), 12);
file(D('Documents\\Quote 2291.eml'), 0, 5, 'From: Oakline Fencing <quotes@oakline.example>\nTo: you@northwind.example\nSubject: Quote 2291\nDate: Mon, 21 Dec 2026 10:12:00 -0600\n\nHello,\n\nHere is the quote for the Leeds depot: 28 m of cedar fence and one 2.4 m gate.\n\nThe price is good until January 31.\n\nOakline\n');
file(D('Documents\\Q3 review deck.pptx'), 45_127, 1, { sha: '68b601bccd19b72d370347df19be8da285bbafc77211f603428b61774ede18ee' });
file(D('Documents\\Board memo.docx'), 46_403, 1.2, { sha: 'f09713276ae4c718a7b6a56e35af52d7cc459652a231a84bf04f09aa8f057e73' });
file(D('Documents\\Statement August.pdf'), 14_000, 20, { bytes: new TextEncoder().encode('%PDF-1.4 the rest is missing') });
file(D('Documents\\desktop.ini'), 402, 200);
file(D('Downloads\\oakline-quote-2291.pdf'), 14_660, 1, { sha: '582ad4c34c4552a997ba488e3f05ad0c3c0a72275091bcb81529a427c067d0c9' });
file(D('Downloads\\board-pack.zip'), 17_088, 7, { sha: '62795082dcc8c1baa8178de031b70147a5836f70176676d68bc34c1a49ef56eb' });
file(D('Downloads\\Installer.exe'), 88_604_672, 20);
file(D('Downloads\\backup.sketch'), 604_672, 21, { bytes: new Uint8Array([1, 0, 2, 0]) });
file(D('Pictures\\Revenue by region.png'), 10_388, 5, { sha: '4a862857acbab3f3bf1bb4ba4ab0695a018a9fc1dc932cb3fbb63c49b8b18b77' });
file(D('Pictures\\Violet mountains.png'), 199_947, 7, { sha: 'c5d257c51033aebaaec34f481f52d5c2aed0b86d734ea7410778a0877544127f' });
file(D('Pictures\\Launch card.png'), 54_243, 8, { sha: '45f95953fe49d59fa13d4f765ee4ee9e390d68a863728a5591219abfcfc1d5d9' });
file(D('Music\\Standup summary.wav'), 16_044, 24, { sha: '676b7b4b800b36c078b5aa71493eb1eac6314515a4feebc60dab0608177f7aad' });
file(D('Videos\\Product walkthrough.webm'), 45_184, 14, { sha: 'a522eec4a6fa09db063b5088d24fd2ee10078169b8416e5d3122b2e9deac9b1c' });

const parentOf = (path: string): string | null => {
  if (/^[A-Z]:\\$/i.test(path)) return null;
  const up = path.slice(0, path.lastIndexOf('\\'));
  return up.endsWith(':') ? `${up}\\` : up;
};
const nameOf = (path: string): string => path.split('\\').filter(Boolean).at(-1) ?? path;
const join = (dir: string, name: string): string => (dir.endsWith('\\') ? dir + name : `${dir}\\${name}`);
const hiddenName = (path: string): boolean => nameOf(path) === 'desktop.ini';
const inside = (path: string): string[] => [...disk.keys()].filter((p) => p !== path && parentOf(p) === path);
const under = (path: string): string[] => [...disk.keys()].filter((k) => k === path || k.startsWith(path.endsWith('\\') ? path : `${path}\\`));
const locked = (path: string): boolean => path === 'C:\\' || /^C:\\(Windows|Program Files)(\\|$)/.test(path);

const entry = (p: string): FileEntry => {
  const t = disk.get(p)!;
  return { name: nameOf(p), path: p, kind: t.size === null ? 'folder' : 'file', size: t.size, modifiedAt: new Date(t.at).toISOString(), hidden: hiddenName(p), ...(t.size === null ? { items: inside(p).filter((x) => !hiddenName(x)).length, holds: inside(p).some((x) => disk.get(x)!.size === null) } : {}), ...(t.by ? { byBot: t.by } : {}) };
};
const gone = (): never => {
  throw new Error('That is not there any more.');
};
const thing = (path: string): Thing => disk.get(path) ?? gone();

function list(path: string): FolderListing {
  if (thing(path).size !== null) gone();
  const trail: FolderListing['trail'] = [];
  for (let at: string | null = path; at; at = parentOf(at)) trail.unshift({ name: /^[A-Z]:\\$/.test(at) ? at.slice(0, 2) : nameOf(at), path: at });
  return { path, parent: parentOf(path), trail, entries: inside(path).map(entry), truncated: false, locked: locked(path) };
}

function moveTo(from: string, to: string, what: string): { path: string } {
  if (disk.has(to)) throw new Error(`There is already something called ${nameOf(to)} there.`);
  for (const p of under(from)) {
    disk.set(to + p.slice(from.length), disk.get(p)!);
    disk.delete(p);
  }
  for (const g of fixtureFolderGrants) if (g.path === from || g.path.startsWith(`${from}\\`)) g.path = to + g.path.slice(from.length);
  const t = disk.get(to)!;
  if (t.size !== null) {
    t.lines = [line(null, what, Date.now()), ...linesOf(t)];
  }
  return { path: to };
}
const freeName = (dir: string, name: string): string => {
  const dot = name.lastIndexOf('.');
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n += 1) {
    const at = join(dir, n === 1 ? name : `${stem} (${n})${end}`);
    if (!disk.has(at)) return at;
  }
};
const linesOf = (t: Thing): (FileVersion & { text?: string })[] => (t.lines ??= [line(t.by ?? null, 'Made this file', t.at)]);
const bytesOf = async (t: Thing): Promise<Uint8Array> => (t.sha ? attachmentBytes(t.sha) : (t.bytes ?? new TextEncoder().encode(t.text ?? '')));
const newer = (path: string, bytes: Uint8Array): void => {
  let text: string | undefined;
  try {
    text = bytes.includes(0) ? undefined : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = undefined;
  }
  disk.set(path, { size: bytes.length, at: Date.now(), bytes, ...(text === undefined ? {} : { text }) });
};

const bin: { item: TrashItem; held: (readonly [string, Thing])[] }[] = [];
const coming = new Map<string, Uint8Array[]>();

/** What each sample agent may do, changed the way the service does it (store folderGrants.ts `set`). */
export function setDemoAccess(botId: string, path: string, level: FileLevel): FolderGrant[] {
  for (let i = fixtureFolderGrants.length - 1; i >= 0; i -= 1) {
    const g = fixtureFolderGrants[i]!;
    if (g.botId === botId && (g.path === path || g.path.startsWith(`${path}\\`))) fixtureFolderGrants.splice(i, 1);
  }
  const mine = fixtureFolderGrants.filter((g) => g.botId === botId);
  if (accessAt(mine, path).level !== level) fixtureFolderGrants.push({ id: `fgr_${(seq += 1)}`, botId, path, createdAt: new Date().toISOString(), level });
  return fixtureFolderGrants.filter((g) => g.botId === botId);
}
fixtureFolderGrants.push(
  { id: 'fgr_fin', botId: 'bot_ledger', path: D('Documents\\Finance'), createdAt: new Date(now - 20 * DAY).toISOString() },
  { id: 'fgr_spend', botId: 'bot_ledger', path: D('Documents\\Finance\\November card spend.csv'), createdAt: new Date(now - 20 * DAY).toISOString(), level: 'save' },
  { id: 'fgr_code', botId: 'bot_repo', path: D('Desktop\\invoices.ts'), createdAt: new Date(now - 2 * DAY).toISOString(), level: 'save' },
);

export function demoFiles(method: string, p: Record<string, string>): unknown {
  const path = p['path'] ?? '';
  switch (method) {
    case 'files.places': {
      const places: FilePlace[] = [
        { id: 'home', name: 'Home', path: HOME },
        ...(['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos'] as const).map((n) => ({ id: n.toLowerCase() as FilePlace['id'], name: n, path: D(n) })),
        { id: 'shared', name: 'Shared', path: 'C:\\Users\\Public' },
        { id: 'computer', name: 'This Computer', path: 'C:\\' },
      ];
      return { computer: demoComputer(), places, drives: [{ name: 'Drive D', path: 'D:\\', free: 1.2e12, size: 2e12 }], free: 412e9 };
    }
    case 'files.list':
      return list(path);
    case 'files.stat':
      return { entries: (p['paths'] as unknown as string[]).map((x) => (disk.has(x) ? entry(x) : null)) };
    case 'files.find': {
      const q = p['query']!.trim().toLowerCase();
      return { entries: under(path).filter((k) => k !== path && !hiddenName(k) && nameOf(k).toLowerCase().includes(q)).map(entry), partial: false };
    }
    case 'files.recent':
      return { entries: under(HOME).filter((k) => disk.get(k)!.size !== null && !hiddenName(k)).map(entry).sort((a, b) => b.modifiedAt!.localeCompare(a.modifiedAt!)).slice(0, 12) };
    case 'files.preview': {
      const text = disk.get(path)?.text;
      return (text ? { kind: 'text', text, truncated: false } : { kind: 'none', why: 'No preview for this kind of file yet.' }) satisfies FilePreview;
    }
    case 'files.read': {
      const binned = bin.find((b) => b.item.id === p['trash']);
      const t = binned ? binned.held[0]![1] : thing(path);
      const from = Number(p['offset'] ?? 0);
      return bytesOf(t).then((all) => ({ base64: toBase64(all.subarray(from, from + FILE_PIECE)), size: all.length, modifiedAt: new Date(t.at).toISOString(), next: from + FILE_PIECE < all.length ? from + FILE_PIECE : null }));
    }
    case 'files.save': {
      const t = thing(path);
      const at = new Date(t.at).toISOString();
      if (p['was'] !== null && p['was'] !== at) return { saved: false, modifiedAt: at };
      const lines = linesOf(t);
      if (lines[0]!.what !== 'Changed in the Viewer') {
        Object.assign(lines[0]!, { kept: true, text: t.text ?? '' });
        lines.unshift(line(null, 'Changed in the Viewer', Date.now()));
      }
      const size = new TextEncoder().encode(p['text']!).length;
      delete t.by;
      Object.assign(t, { text: p['text'], size, at: Date.now(), bytes: undefined, sha: undefined });
      return { saved: true, modifiedAt: new Date(t.at).toISOString() };
    }
    case 'files.letter': {
      const [head = '', ...rest] = (thing(path).text ?? '').split('\n\n');
      const of = (n: string): string => new RegExp(`^${n}: (.*)$`, 'm').exec(head)?.[1] ?? '';
      return { from: of('From'), to: of('To'), subject: of('Subject'), at: new Date(of('Date')).toISOString(), text: rest.join('\n\n'), files: [] };
    }
    case 'files.versions':
      return { versions: linesOf(thing(path)).map(({ text: _t, ...v }) => v) };
    case 'files.restoreVersion': {
      const t = thing(path);
      const lines = linesOf(t);
      const old = lines.find((l) => l.id === p['id']);
      if (old?.text === undefined) throw new Error('That version isn’t kept any more.');
      Object.assign(lines[0]!, { kept: true, text: t.text ?? '' });
      lines.unshift(line(null, `Restored the version from ${new Date(old.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`, Date.now()));
      delete t.by;
      Object.assign(t, { text: old.text, size: old.text.length, at: Date.now(), sha: undefined, bytes: undefined });
      return { modifiedAt: new Date(t.at).toISOString() };
    }
    case 'files.add': {
      const id = p['id'] ?? `add${(seq += 1)}`;
      const parts = [...(coming.get(id) ?? []), Uint8Array.from(atob(p['base64'] ?? ''), (c) => c.charCodeAt(0))];
      coming.set(id, parts);
      if (!(p['done'] as unknown as boolean)) return { id, path: null };
      const all = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
      parts.reduce((n, b) => (all.set(b, n), n + b.length), 0);
      const to = freeName(p['folder']!, p['name']!);
      newer(to, all);
      coming.delete(id);
      return { id, path: to };
    }
    case 'files.copy': {
      const to = freeName(p['to']!, nameOf(path));
      for (const k of under(path)) disk.set(to + k.slice(path.length), { ...disk.get(k)!, lines: [line(null, `Copied from ${nameOf(parentOf(path)!)}`, Date.now())] });
      return { path: to };
    }
    case 'files.compress':
      return (async () => {
        const files: Record<string, Uint8Array> = {};
        for (const k of under(path)) if (disk.get(k)!.size !== null) files[[nameOf(path), ...k.slice(path.length).split('\\').filter(Boolean)].join('/')] = await bytesOf(disk.get(k)!);
        const to = freeName(parentOf(path)!, `${nameOf(path).replace(/\.[^.]+$/, '')}.zip`);
        newer(to, zipSync(files));
        return { path: to };
      })();
    case 'files.extract':
      return (async () => {
        const got = unzipSync(await bytesOf(thing(path)));
        const to = freeName(parentOf(path)!, nameOf(path).replace(/\.zip$/i, ''));
        folder(to, 0);
        let count = 0;
        for (const [n, b] of Object.entries(got)) {
          const parts = n.split('/').filter(Boolean);
          for (let i = 1; i < parts.length; i += 1) if (!disk.has(join(to, parts.slice(0, i).join('\\')))) folder(join(to, parts.slice(0, i).join('\\')), 0);
          if (n.endsWith('/')) continue;
          newer(join(to, parts.join('\\')), b);
          count += 1;
        }
        return { path: to, count };
      })();
    case 'files.openOutside':
      throw new Error('The demo has no other programs to open it with.');
    case 'files.search': {
      const q = (p['query'] ?? '').trim().toLowerCase();
      const words = q.split(/[^\p{L}\p{N}.$]+/u).filter((w) => w.length > 1);
      const has = (s: string): boolean => s.includes(q) || (words.length > 0 && words.every((w) => s.includes(w)));
      const hits = [...disk].flatMap(([at, t]): FileHit[] => {
        if (!at.startsWith(`${HOME}\\`) || nameOf(at) === 'desktop.ini') return [];
        const named = has(nameOf(at).toLowerCase());
        const line = named ? null : (t.text?.split('\n').find((l) => has(l.toLowerCase())) ?? null);
        if (!q || (!named && line === null)) return [];
        return [{ name: nameOf(at), path: at, folder: parentOf(at)!, kind: t.size === null ? 'folder' : 'file', size: t.size, modifiedAt: new Date(t.at).toISOString(), line }];
      });
      return { hits, partial: false };
    }
    case 'files.newFolder': {
      const made = join(path, p['name']!);
      if (disk.has(made)) throw new Error(`There is already something called ${p['name']} there.`);
      folder(made, 0);
      return { path: made };
    }
    case 'files.trash': {
      const id = `t${(seq += 1)}`;
      const t = thing(path);
      const held = under(path).map((k) => [k, disk.get(k)!] as const);
      for (const [k] of held) disk.delete(k);
      bin.unshift({ item: { id, name: nameOf(path), from: path, kind: t.size === null ? 'folder' : 'file', size: held.reduce((n, [, x]) => n + (x.size ?? 0), 0), at: new Date().toISOString() }, held });
      return { id };
    }
    case 'trash.list':
      return { items: bin.map((b) => b.item) };
    case 'trash.restore': {
      const ids = p['ids'] as unknown as string[];
      const back = bin.filter((b) => ids.includes(b.item.id));
      for (const b of back) {
        for (const [k, t] of b.held) disk.set(k, t);
        bin.splice(bin.indexOf(b), 1);
      }
      return { restored: back.map((b) => ({ id: b.item.id, path: b.item.from })), failed: [] };
    }
    case 'trash.empty': {
      const ids = p['ids'] as unknown as string[] | undefined;
      const going = bin.filter((b) => !ids || ids.includes(b.item.id));
      for (const b of going) bin.splice(bin.indexOf(b), 1);
      return { removed: going.length };
    }
    case 'files.rename':
      return moveTo(path, join(parentOf(path)!, p['name']!), `Renamed from ${nameOf(path)}`);
    default:
      return moveTo(path, join(p['to']!, nameOf(path)), `Moved from ${nameOf(parentOf(path)!)}`);
  }
}
