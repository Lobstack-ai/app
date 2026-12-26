import { describe, expect, it, vi } from 'vitest';
import { isLibraryModel, ModelPulls } from './pulls.js';

const lines = (...rows: object[]) => new Response(rows.map((r) => JSON.stringify(r)).join('\n'), { status: 200 });
const settled = (p: ModelPulls) => vi.waitFor(() => expect(p.list().every((x) => x.state !== 'getting')).toBe(true));

describe('getting a model', () => {
  it('only takes a name from the library', () => {
    expect(['gemma4:12b', 'gpt-oss:20b', 'qwen4'].every(isLibraryModel)).toBe(true);
    expect(['../x', 'http://a.b/c', 'someone/model', 'a b', '', null, 'x..y'].some(isLibraryModel)).toBe(false);
  });
  it('adds up every file it gets, and says when it is ready', async () => {
    const fetchImpl = vi.fn(async () => lines({ status: 'pulling manifest' }, { digest: 'a', total: 10, completed: 10 }, { digest: 'b', total: 30, completed: 5 }, { digest: 'b', total: 30, completed: 30 }, { status: 'success' }));
    const p = new ModelPulls(fetchImpl as unknown as typeof fetch);
    p.start('gemma4:12b');
    p.start('gemma4:12b');
    await settled(p);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(p.list()).toEqual([{ model: 'gemma4:12b', state: 'ready', received: 40, total: 40, problem: null }]);
  });
  it('never calls a cut-off download done', async () => {
    const p = new ModelPulls((async () => lines({ digest: 'a', total: 10, completed: 4 })) as unknown as typeof fetch);
    p.start('gemma4:12b');
    await settled(p);
    expect(p.list()[0]).toMatchObject({ state: 'failed', problem: expect.stringContaining('stopped before') });
  });
  it('says in words when the library has no such model, or nothing answers', async () => {
    const none = new ModelPulls((async () => lines({ error: 'pull model manifest: file does not exist' })) as unknown as typeof fetch);
    none.start('nope');
    await settled(none);
    expect(none.list()[0]!.problem).toBe('Ollama’s library doesn’t have it');
    const off = new ModelPulls((async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch);
    off.start('gemma4');
    await settled(off);
    expect(off.list()[0]!.problem).toMatch(/isn’t answering/);
    await expect(off.remove('gemma4')).rejects.toThrow(/isn’t answering/);
  });
  it('stops when asked', async () => {
    const p = new ModelPulls(((_u: string, o: RequestInit) => new Promise((_r, no) => o.signal!.addEventListener('abort', () => no(new DOMException('x', 'AbortError'))))) as unknown as typeof fetch);
    p.start('gemma4');
    p.stop('gemma4');
    await settled(p);
    expect(p.list()[0]).toMatchObject({ state: 'stopped', problem: null });
  });
  it('reads the size from the library, and doesn’t guess', async () => {
    const ask = vi.fn(async (u: string) => (u.includes('gemma4') ? Response.json({ layers: [{ size: 100 }, { size: 20 }] }) : new Response('', { status: 404 })));
    const p = new ModelPulls(ask as unknown as typeof fetch);
    expect(await p.size('gemma4:12b')).toBe(120);
    expect(await p.size('gemma4:12b')).toBe(120);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await p.size('nope')).toBeNull();
  });
});
