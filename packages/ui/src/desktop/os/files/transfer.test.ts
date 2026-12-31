import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actions } from '../../../state/app.js';

const saved: Array<{ name: string; bytes: Uint8Array }> = [];
vi.mock('../../../lib/attachmentUrl.js', async (real) => ({ ...(await real<object>()), saveBytesAs: async (name: string, bytes: Uint8Array) => (saved.push({ name, bytes }), true) }));
const { download, freeName } = await import('./Transfer.js');

/** A folder with a folder in it, answered the way the service does. */
const DISK: Record<string, string> = { '/d/a.txt': 'one', '/d/Leads/a.txt': 'two', '/d/Leads/deep/b.txt': 'three' };
const actions = {
  transport: {
    request: async (method: string, o: { path: string }) => {
      if (method === 'files.read') return { base64: btoa(DISK[o.path]!), size: DISK[o.path]!.length, next: null, modifiedAt: 'x' };
      return { entries: o.path === '/d/Leads' ? [{ name: 'a.txt', path: '/d/Leads/a.txt', kind: 'file', size: 3 }, { name: 'deep', path: '/d/Leads/deep', kind: 'folder', size: null }] : [{ name: 'b.txt', path: '/d/Leads/deep/b.txt', kind: 'file', size: 5 }] };
    },
  },
} as unknown as Actions;
const out = (path: string, folder = false) => ({ id: path, name: path.split('/').pop()!, size: 3, folder, file: { path, name: path.split('/').pop()!, modifiedAt: null } }) as never;

describe('taking files out', () => {
  afterEach(() => void saved.splice(0));
  it('gives one file as itself', async () => {
    expect(await download(actions, [out('/d/a.txt')])).toBe(true);
    expect([saved[0]!.name, strFromU8(saved[0]!.bytes)]).toEqual(['a.txt', 'one']);
  });
  it('gives more than one, and folders as deep as they go, in one .zip', async () => {
    await download(actions, [out('/d/a.txt'), out('/d/Leads', true)]);
    expect(saved[0]!.name).toMatch(/\.zip$/);
    expect(Object.fromEntries(Object.entries(unzipSync(saved[0]!.bytes)).map(([k, v]) => [k, strFromU8(v)]))).toEqual({ 'a.txt': 'one', 'Leads/a.txt': 'two', 'Leads/deep/b.txt': 'three' });
  });
  it('keeps both of two files with one name', () => {
    const taken = new Set<string>();
    expect(['a.txt', 'A.txt', 'a.txt', 'Leads', 'Leads'].map((n) => freeName(n, taken))).toEqual(['a.txt', 'A 2.txt', 'a 3.txt', 'Leads', 'Leads 2']);
  });
});
