import type { AstacAgentWords, AstacChecked, AstacInstall, AstacTested, AstacTried } from '@harness/core';

/*
 * The demo has no service, so the language runs here: the same WebAssembly the
 * service carries, fetched the first time an Astac file is checked.
 */
interface Exports {
  memory: { buffer: ArrayBuffer };
  lob_alloc: (n: number) => number;
  lob_call: (p: number, n: number) => number;
  lob_out_len: () => number;
}
let ready: Promise<Exports> | null = null;
const load = (): Promise<Exports> =>
  (ready ??= import('../../../../runtime/src/astac/wasm.js').then(async ({ ASTAC_WASM }) => {
    const packed = Uint8Array.from(atob(ASTAC_WASM), (c) => c.charCodeAt(0));
    const bytes = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, { astac: { outside: () => 0n } });
    return instance.exports as unknown as Exports;
  }));

async function call<T>(input: string): Promise<T> {
  const x = await load();
  const b = new TextEncoder().encode(input);
  const at = x.lob_alloc(b.length);
  new Uint8Array(x.memory.buffer, at, b.length).set(b);
  const out = x.lob_call(at, b.length);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, out, x.lob_out_len()).slice())) as T;
}

type Raw = AstacChecked & { tests?: Array<{ name: string; ok: boolean; problem: string | { msg: string } | null }>; who?: string; out?: string[]; receipts?: AstacTried['receipts']; waiting?: string | null; asker?: string; acts?: string[]; allActs?: boolean; allows?: string[]; stops?: string | null; stopped?: { msg: string; line?: number } | null; trace?: NonNullable<AstacTried['trace']> };
const said = (r: Raw): AstacChecked => ({ ok: r.ok, problems: r.problems ?? [], agents: r.agents ?? [] });
const clock = (): string[] => [new Date().toISOString().slice(0, 10), new Date().toTimeString().slice(0, 5)];

export const demoCheck = async (text: string): Promise<AstacChecked> => said(await call<Raw>(['check', text, '', ...clock(), ''].join('\x01')));
export async function demoTest(text: string): Promise<AstacTested> {
  const r = await call<Raw>(['test', text, '', ...clock(), ''].join('\x01'));
  return { checked: said(r), tests: (r.tests ?? []).map((t) => ({ ...t, problem: typeof t.problem === 'string' ? t.problem : (t.problem?.msg ?? null) })) };
}
export async function demoTry(text: string, answers: string, files: Array<[string, string]>, trace = false): Promise<AstacTried> {
  const r = await call<Raw>([trace ? 'debug' : 'run', text, answers, ...clock(), '', ...files.map(([p, t]) => `${p}\x02${t}`)].join('\x01'));
  return {
    ...said(r),
    who: r.who ?? '',
    out: (r.out ?? []).filter((l) => !/^\s+\? /.test(l)),
    receipts: r.receipts ?? [],
    ask: r.waiting == null ? null : { question: r.waiting, who: r.asker ?? '', acts: r.acts ?? [], all: r.allActs === true, allows: r.allows ?? [], stops: r.stops ?? null },
    stopped: r.stopped ? { msg: r.stopped.msg, line: r.stopped.line ?? 0 } : null,
    ...(r.trace ? { trace: r.trace } : {}),
  };
}
export async function demoInstall(text: string): Promise<AstacInstall> {
  const r = await call<{ ok: true; agent: AstacAgentWords; more: string[]; new: boolean } | { ok: false; problems: Array<{ msg: string }> }>(`install\x01${JSON.stringify({ source: text, files: [], by: 'You', why: '', day: clock()[0] })}`);
  if (!r.ok) throw new Error(r.problems.map((x) => x.msg).join('\n'));
  return { agent: r.agent, more: r.more, fresh: r.new };
}
