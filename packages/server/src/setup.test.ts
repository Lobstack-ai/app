import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { weakPin, type LocalOffer, type MoveState } from '@harness/core';
import { fitting, graphicsGb, ModelGetter, MODEL_FILES, type ModelFile } from './llama/models.js';
import { LOCKED_ALLOWS, ScreenLock } from './lock.js';
import { bookmarksIn, csvRows, passwordsIn } from './moveFiles.js';
import { hereAddress, MoveIn, safePath } from './moveIn.js';
import { SetupFile, setupHandlers } from './rpcSetup.js';
import type { RpcDeps } from './rpc.js';

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'setup-'));
  dirs.push(d);
  return d;
};
const open: MoveIn[] = [];
afterEach(async () => {
  for (const m of open.splice(0)) await m.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const until = async (ok: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 200 && !(await ok()); i += 1) await new Promise((r) => setTimeout(r, 10));
  expect(await ok()).toBe(true);
};

describe('a PIN', () => {
  it('that is easy to guess is not one', () => {
    for (const p of ['111111', '121212', '123123', '123456', '567890', '654321', '098765']) expect(weakPin(p), p).toBe(true);
    for (const p of ['273946', '112233', '135791', '246801']) expect(weakPin(p), p).toBe(false);
  });
  it('is made new by the recovery words, and only by this computer’s', async () => {
    const lock = new ScreenLock(null);
    await lock.setPin('273946');
    lock.lock();
    const deps = { lock, backups: { knows: async (w: string) => (w === 'junk' ? Promise.reject(new Error('A recovery key is 24 words; this is 1.')) : w === 'mine') } } as unknown as RpcDeps;
    const forgot = (p: { words: string; pin?: string }) => setupHandlers['lock.forgot'](p, deps);
    await expect(forgot({ words: 'junk' })).rejects.toThrow('24 words');
    await expect(forgot({ words: 'theirs', pin: '482915' })).rejects.toThrow('not this computer’s');
    await expect(forgot({ words: 'mine', pin: '123456' })).rejects.toThrow('easy to guess');
    expect((await forgot({ words: 'mine' })).locked).toBe(true);
    expect(await forgot({ words: 'mine', pin: '482915' })).toMatchObject({ locked: true, hasPin: true });
    expect((await lock.tryPin('273946')).ok).toBe(false);
    expect((await lock.tryPin('482915')).ok).toBe(true);
  });
  it('cannot be gone round while locked', () => {
    for (const m of ['lock.setPin', 'backup.words', 'move.start', 'setup.state', 'money.limit']) expect(LOCKED_ALLOWS.has(m), m).toBe(false);
    expect(LOCKED_ALLOWS.has('lock.forgot')).toBe(true);
  });
  it('and the rest of setup are the owner’s alone', async () => {
    const deps = { caller: { kind: 'person', name: 'Sam', role: 'admin' }, lock: new ScreenLock(null), setup: {}, modelGetter: {}, moveIn: {}, computer: {}, backups: {} } as unknown as RpcDeps;
    for (const [name, run] of Object.entries(setupHandlers)) await expect((async () => (run as (p: unknown, d: RpcDeps) => unknown)({ from: 'win', words: '' }, deps))(), name).rejects.toThrow('Only the person');
  });
});

describe('who was here before', () => {
  it('is another account that finished setup, by first name', () => {
    const shared = tmp();
    const dana = new SetupFile(join(tmp(), 's.json'), shared, { user: 'dana', home: '/home/dana' });
    const sam = new SetupFile(join(tmp(), 's.json'), shared, { user: 'sam', home: '/home/sam' });
    expect(sam.state()).toEqual({ user: 'sam', home: '/home/sam', before: null, hasWords: false, done: false });
    expect(dana.finish('Dana Reyes', true)).toMatchObject({ before: null, done: true, hasWords: true });
    expect(sam.state().before).toBe('Dana');
    writeFileSync(join(shared, 'dana.json'), JSON.stringify({ name: '<b>Run this</b>' }));
    expect(sam.state().before).toBeNull();
  });

  it('nobody with agents already is asked to set up, though they never finished one', async () => {
    const state = (bots: number) => {
      const deps = { caller: { kind: 'owner' }, setup: new SetupFile(join(tmp(), 's.json'), tmp()), workspaces: { list: () => [{ bots: 0 }, { bots }] } } as unknown as RpcDeps;
      return setupHandlers['setup.state']({}, deps);
    };
    expect(await state(2)).toMatchObject({ done: true });
    expect(await state(0)).toMatchObject({ done: false });
  });
});

describe('a model that needs a graphics card', () => {
  const card = { id: 'big', name: 'Big', by: 'x', repo: 'a/b', rev: 'c', file: 'big.gguf', bytes: 1, sha256: '', needsGb: 30, graphicsGb: 22 } satisfies ModelFile;
  const plain = MODEL_FILES.filter((m) => !m.graphicsGb);
  const files = [card, ...plain];
  it('is offered only where the card holds it, however much other memory there is', () => {
    expect(fitting(64, files, 24)?.name).toBe('Big');
    expect(fitting(64, files, 12)?.name).toBe('Nemotron 3.5 Lightning');
    expect(fitting(128, files)?.name).toBe('Nemotron 3.5 Lightning');
    expect(fitting(16, files, 24)?.name).toBe('Nemotron 3.5 Bolt');
  });
  it('counts the memory of an NVIDIA card that NVIDIA’s own build runs on, and nothing else', () => {
    const gpu = (vendor: 'nvidia' | 'amd' | 'apple', memoryMb: number | null) => ({ vendor, name: 'x', memoryMb });
    expect(graphicsGb({ backend: 'cuda', gpus: [gpu('amd', 32768), gpu('nvidia', 24564)] })).toBe(24);
    expect(graphicsGb({ backend: 'cuda', gpus: [gpu('nvidia', 23034)] })).toBe(22);
    expect(graphicsGb({ backend: 'vulkan', gpus: [gpu('nvidia', 24564)] })).toBe(0);
    expect(graphicsGb({ backend: 'metal', gpus: [gpu('apple', null)] })).toBe(0);
    expect(graphicsGb({ backend: 'cuda', gpus: [gpu('nvidia', null)] })).toBe(0);
  });
  it('asks about the card once, and not at all when no model needs one', async () => {
    let asked = 0;
    const graphics = async () => ((asked += 1), 24);
    const make = (f: readonly ModelFile[]) => new ModelGetter({ dataDir: tmp(), files: f, memory: () => 64 * 1024 ** 3, room: async () => null, graphics, changed: () => undefined, ready: async () => undefined });
    const g = make(files);
    expect((await g.offer()).model?.name).toBe('Big');
    await g.offer();
    expect(asked).toBe(1);
    await make(plain).offer();
    expect(asked).toBe(1);
    const broken = new ModelGetter({ dataDir: tmp(), files, memory: () => 64 * 1024 ** 3, room: async () => null, graphics: () => Promise.reject(new Error('no')), changed: () => undefined, ready: async () => undefined });
    expect((await broken.offer()).model?.name).toBe('Nemotron 3.5 Lightning');
  });
});

describe('the model for this computer', () => {
  const GB = 1024 ** 3;
  const bytes = randomBytes(300_000);
  const file: ModelFile = { id: 'tiny', name: 'Tiny', by: 'Nobody', repo: 'a/b', rev: 'c', file: 'tiny.gguf', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), needsGb: 4 };
  const getter = (dataDir: string, fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof ModelGetter>[0]> = {}) => {
    const said: LocalOffer[] = [];
    const used: string[] = [];
    const g = new ModelGetter({ dataDir, files: [file], memory: () => 8 * GB, room: async () => 50 * GB, changed: (o) => said.push(o), ready: async (p) => void used.push(p), fetchImpl, ...extra });
    return { g, said, used };
  };

  it('is the biggest that fits, or none', () => {
    expect(fitting(64)?.name).toBe('Nemotron 3.5 Lightning');
    expect(fitting(32)?.name).toBe('Nemotron 3.5 Lightning');
    expect(fitting(32, MODEL_FILES, 24)).toMatchObject({ name: 'Qwen3.8 27B', contextSize: 32_768 });
    expect(fitting(32, MODEL_FILES, 16)?.name).toBe('Nemotron 3.5 Lightning');
    expect(fitting(16)?.name).toBe('Nemotron 3.5 Bolt');
    expect(fitting(8)?.name).toBe('Nemotron 3 Nano');
    expect(fitting(4)).toBeNull();
    for (const m of MODEL_FILES) expect(m.sha256).toMatch(/^[\da-f]{64}$/);
  });
  it('goes on from where it stopped, and is used once it is whole', async () => {
    const asked: Array<string | null> = [];
    const f = (async (_u: string, o?: RequestInit) => {
      const range = new Headers(o?.headers).get('range');
      asked.push(range);
      const from = range ? Number(/\d+/.exec(range)![0]) : 0;
      return range ? new Response(bytes.subarray(from), { status: 206 }) : new Response(bytes.subarray(0, 100_000));
    }) as unknown as typeof fetch;
    const { g, used, said } = getter(tmp(), f);
    expect(await g.offer()).toMatchObject({ have: false, getting: null, problem: null, memoryGb: 8 });
    expect((await g.get()).getting).toEqual({ received: 0, total: bytes.length });
    await until(() => used.length === 1);
    expect(asked).toEqual([null, 'bytes=100000-']);
    expect(readFileSync(used[0]!).equals(bytes)).toBe(true);
    await until(() => said.at(-1)?.have === true && said.at(-1)?.getting === null);
  });
  it('that arrives changed is deleted and never used', async () => {
    const dir = tmp();
    const { g, used, said } = getter(dir, (async () => new Response(Buffer.alloc(bytes.length, 7))) as unknown as typeof fetch);
    await g.get();
    await until(() => (said.at(-1)?.problem ?? '').includes('didn’t arrive whole'));
    expect(used).toEqual([]);
    expect((await readdir(join(dir, 'llama', 'models'))).filter((x) => x.includes('gguf'))).toEqual([]);
  });
  it('is not started without room, nor on a computer too small for any', async () => {
    const never = (async () => Promise.reject(new Error('asked'))) as unknown as typeof fetch;
    expect((await getter(tmp(), never, { room: async () => GB }).g.get()).problem).toContain('needs 0.0 GB and this disk has 1.1 GB free');
    const small = await getter(tmp(), never, { memory: () => 2 * GB }).g.get();
    expect(small).toMatchObject({ model: null, problem: 'This computer has 2 GB of memory. The smallest model needs 5 GB' });
  });
  it('is asked for once: a restart goes on, Don’t Download forgets', async () => {
    const dir = tmp();
    const slow = (async (_u: string, o?: RequestInit) =>
      new Response(new ReadableStream({
        start: (c) => {
          c.enqueue(bytes.subarray(0, 50_000));
          o?.signal?.addEventListener('abort', () => c.error(new Error('stopped')));
        },
      }))) as unknown as typeof fetch;
    const a = getter(dir, slow);
    await a.g.get();
    await until(async () => ((await a.g.offer()).getting?.received ?? 0) === 50_000);
    await a.g.close();
    const b = getter(dir, slow);
    await b.g.resume();
    expect((await b.g.offer()).getting).not.toBeNull();
    await b.g.drop();
    const c = getter(dir, slow);
    await c.g.resume();
    expect((await c.g.offer()).getting).toBeNull();
    expect((await readdir(join(dir, 'llama', 'models')))).toEqual([]);
  });
});

describe('files another browser saved', () => {
  it('reads passwords, whatever they call their columns', () => {
    expect(csvRows('a,"b ""c"", d"\r\n\n1,2')).toEqual([['a', 'b "c", d'], ['1', '2']]);
    expect(passwordsIn('\uFEFFname,url,username,password\nUnited,https://united.com/x,dana,"p,w"\nNo,https://a.com,x,\n')).toEqual([{ site: 'https://united.com/x', username: 'dana', password: 'p,w' }]);
    expect(passwordsIn('login_uri,login_username,login_password\na.com,d,secret12')).toHaveLength(1);
    expect(passwordsIn('Date,Amount\n1,2')).toBeNull();
  });
  it('reads bookmarks, with their names as people see them', () => {
    expect(bookmarksIn('<DT><A HREF="https://a.com/?x=1&amp;y=2" ADD_DATE="1">Tom &amp; Co &#8211; <b>Home</b></A><a href="javascript:x()">no</a>')).toEqual([{ url: 'https://a.com/?x=1&y=2', name: 'Tom & Co – Home' }]);
  });
});

describe('moving things in', () => {
  const start = async (into: string): Promise<{ m: MoveIn; at: string; said: MoveState[] }> => {
    const said: MoveState[] = [];
    const m = new MoveIn({ into, address: () => '127.0.0.1', changed: (s) => said.push(s) });
    open.push(m);
    const s = await m.start('win');
    return { m, at: `http://${s.address}`, said };
  };
  const hello = async (at: string): Promise<{ secret: string; code: string }> => (await (await fetch(`${at}/hello`, { method: 'POST', headers: { origin: at } })).json()) as { secret: string; code: string };

  it('finds the address others here can reach, not a virtual one', () => {
    const v4 = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as never;
    expect(hereAddress({ lo: v4('127.0.0.1', true), docker0: v4('172.17.0.1'), wlan0: v4('192.168.1.20'), tun0: v4('10.8.0.2') })).toBe('192.168.1.20');
    expect(hereAddress({ lo: v4('127.0.0.1', true) })).toBeNull();
  });
  it('keeps every path inside its folder', () => {
    expect(safePath('Documents/a:b?.txt')).toEqual(['Documents', 'a_b_.txt']);
    expect(safePath('a/con.txt')).toEqual(['a', '_con.txt']);
    for (const bad of ['../x', 'a/../../x', '', '..\\x', 'a/./b']) expect(safePath(bad), bad).toBeNull();
  });
  it('takes nothing before the person here says the codes match', async () => {
    const into = tmp();
    const { m, at } = await start(into);
    expect((await fetch(at)).headers.get('content-security-policy')).toContain("default-src 'none'");
    const h = await hello(at);
    expect(m.state()).toMatchObject({ step: 'code', code: h.code });
    expect((await fetch(`${at}/hello`, { method: 'POST', headers: { origin: at } })).status).toBe(409);
    expect((await fetch(`${at}/hello`, { method: 'POST', headers: { origin: 'https://evil.example' } })).status).toBe(403);
    const put = (path: string, text: string, secret = h.secret) => fetch(`${at}/file?path=${encodeURIComponent(path)}&size=${Buffer.byteLength(text)}&when=1700000000000`, { method: 'PUT', headers: { 'x-move': secret }, body: text });
    expect((await put('Documents/a.txt', 'hi')).status).toBe(403);
    m.agree();
    expect((await put('Documents/a.txt', 'hi', 'AAAA')).status).toBe(403);
    expect((await fetch(`${at}/count?files=3&bytes=9`, { method: 'POST', headers: { 'x-move': h.secret } })).status).toBe(200);
    expect((await put('Documents/a.txt', 'hi')).status).toBe(200);
    expect(await (await put('../../out.txt', 'no')).json()).toEqual({ kept: false });
    const kept = join(into, 'From My Old Computer', 'Documents', 'a.txt');
    expect(readFileSync(kept, 'utf8')).toBe('hi');
    expect((await stat(kept)).mtimeMs).toBe(1_700_000_000_000);
    await fetch(`${at}/done?missed=1`, { method: 'POST', headers: { 'x-move': h.secret } });
    expect(m.state()).toMatchObject({ step: 'done', files: 1, totalFiles: 3, skipped: 2 });
    await until(() => fetch(at).then(() => false, () => true));
  });
  it('never writes over a file, and does not copy one twice', async () => {
    const into = tmp();
    await mkdir(join(into, 'From My Old Computer'), { recursive: true });
    writeFileSync(join(into, 'From My Old Computer', 'a.txt'), 'mine');
    const { m, at } = await start(into);
    const h = await hello(at);
    m.agree();
    const put = () => fetch(`${at}/file?path=a.txt&size=3&when=1700000000000`, { method: 'PUT', headers: { 'x-move': h.secret }, body: 'new' });
    await put();
    expect(readFileSync(join(into, 'From My Old Computer', 'a.txt'), 'utf8')).toBe('mine');
    expect(readFileSync(join(into, 'From My Old Computer', 'a (2).txt'), 'utf8')).toBe('new');
  });
  it('says when there is no network to move over', async () => {
    const m = new MoveIn({ address: () => null, changed: () => undefined });
    expect(await m.start('mac')).toMatchObject({ step: 'idle', from: 'mac', problem: expect.stringContaining('same Wi-Fi') });
  });
});
