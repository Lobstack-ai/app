import type { FileEntry, FilePlace, FilePreview, FolderListing } from '@harness/core';

/** A small computer for the demo (`?fixtures=1`): made-up folders that behave like the real service (server rpcFiles.ts). */

const HOME = 'C:\\Users\\dan';
const DAY = 86_400_000;
interface Thing {
  size: number | null;
  at: number;
  text?: string;
}
const now = Date.now();
const disk = new Map<string, Thing>();
const folder = (path: string, ago = 9): void => void disk.set(path, { size: null, at: now - ago * DAY });
const file = (path: string, size: number, ago: number, text?: string): void => void disk.set(path, { size, at: now - ago * DAY, ...(text ? { text } : {}) });

folder('C:\\');
folder('C:\\Users');
folder(HOME, 0);
for (const f of ['Desktop', 'Documents', 'Downloads', 'Pictures']) folder(`${HOME}\\${f}`, 1);
folder(`${HOME}\\Desktop\\Offsite`, 2);
file(`${HOME}\\Desktop\\Offsite notes.txt`, 1_204, 0.1, 'Offsite, January\n\n- 24 people, two days\n- Venue under $3,000 a day\n- Ask Pipeline to find three and compare them\n');
file(`${HOME}\\Desktop\\Fence plan.png`, 184_220, 3);
file(`${HOME}\\Desktop\\invoices.ts`, 3_410, 1, "export const total = (rows: { usd: number }[]): number =>\n  rows.reduce((n, r) => n + r.usd, 0);\n");
folder(`${HOME}\\Documents\\Finance`, 0.2);
folder(`${HOME}\\Documents\\Contracts`, 12);
file(`${HOME}\\Documents\\Q3 board report.pdf`, 1_884_160, 5);
file(`${HOME}\\Documents\\Standup notes.md`, 2_048, 0.3, '# Standup\n\n**Ledger** matched every payout.\n**Repo Watcher** is waiting on a yes for the Fastify upgrade.\n');
file(`${HOME}\\Documents\\desktop.ini`, 402, 200);
file(`${HOME}\\Documents\\Finance\\November card spend.xlsx`, 65_536, 0.2);
file(`${HOME}\\Documents\\Finance\\Invoice 4021.pdf`, 217_088, 0.3);
file(`${HOME}\\Documents\\Finance\\Payroll December.csv`, 18_432, 6, 'name,amount\nExample,1\n');
file(`${HOME}\\Downloads\\Installer.exe`, 88_604_672, 20);

const parentOf = (path: string): string | null => {
  if (/^[A-Z]:\\$/i.test(path)) return null;
  const up = path.slice(0, path.lastIndexOf('\\'));
  return up.endsWith(':') ? `${up}\\` : up;
};
const nameOf = (path: string): string => path.split('\\').filter(Boolean).at(-1) ?? path;
const join = (dir: string, name: string): string => (dir.endsWith('\\') ? dir + name : `${dir}\\${name}`);

function list(path: string): FolderListing {
  if (disk.get(path)?.size !== null) throw new Error('That is not there any more.');
  const entries: FileEntry[] = [...disk.keys()]
    .filter((p) => p !== path && parentOf(p) === path)
    .map((p) => {
      const t = disk.get(p)!;
      return { name: nameOf(p), path: p, kind: t.size === null ? 'folder' : 'file', size: t.size, modifiedAt: new Date(t.at).toISOString(), hidden: nameOf(p) === 'desktop.ini' };
    });
  const trail: FolderListing['trail'] = [];
  for (let at: string | null = path; at; at = parentOf(at)) trail.unshift({ name: at === 'C:\\' ? 'C:' : nameOf(at), path: at });
  return { path, parent: parentOf(path), trail, entries, truncated: false };
}

function moveTo(from: string, to: string): { path: string } {
  if (disk.has(to)) throw new Error(`There is already something called ${nameOf(to)} there.`);
  for (const p of [...disk.keys()].filter((k) => k === from || k.startsWith(`${from}\\`))) {
    disk.set(to + p.slice(from.length), disk.get(p)!);
    disk.delete(p);
  }
  return { path: to };
}

export function demoFiles(method: string, p: Record<string, string>): unknown {
  const path = p['path'] ?? '';
  switch (method) {
    case 'files.places': {
      const places: FilePlace[] = [
        { id: 'home', name: 'Home', path: HOME },
        { id: 'desktop', name: 'Desktop', path: `${HOME}\\Desktop` },
        { id: 'documents', name: 'Documents', path: `${HOME}\\Documents` },
        { id: 'downloads', name: 'Downloads', path: `${HOME}\\Downloads` },
        { id: 'pictures', name: 'Pictures', path: `${HOME}\\Pictures` },
        { id: 'computer', name: 'This Computer', path: 'C:\\' },
      ];
      return { places };
    }
    case 'files.list':
      return list(path);
    case 'files.preview': {
      const text = disk.get(path)?.text;
      return (text ? { kind: 'text', text, truncated: false } : { kind: 'none', why: 'No preview for this kind of file yet.' }) satisfies FilePreview;
    }
    case 'files.newFolder': {
      const made = join(path, p['name']!);
      if (disk.has(made)) throw new Error(`There is already something called ${p['name']} there.`);
      folder(made, 0);
      return { path: made };
    }
    case 'files.rename':
      return moveTo(path, join(parentOf(path)!, p['name']!));
    default:
      return moveTo(path, join(p['to']!, nameOf(path)));
  }
}
