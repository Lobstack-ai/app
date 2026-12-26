/**
 * Trying a version of a program on kept runs. The language does the work and
 * decides what better and worse mean; this gives it a thread, so the daemon
 * never waits on it, and puts a question the record can't answer to the model.
 */

import { MessageChannel, Worker } from 'node:worker_threads';
import { compiled, problemText, type Problem } from './language.js';
import type { PastRun } from './pastRuns.js';

export type Verdict = 'same' | 'better' | 'worse' | 'different' | 'unknown';

export interface Rehearsed {
  runs: number;
  same: number;
  better: number;
  worse: number;
  different: number;
  unknown: number;
  /** "Tried on its last 20 runs: 14 would go the same way, 6 would go better." */
  text: string;
  /** Run by run, newest first. `lines` hold names and amounts; `kinds` don't. */
  each: Array<{ verdict: Verdict; lines: string[]; kinds: string[] }>;
}

const THREAD = `
const { parentPort, receiveMessageOnPort, workerData } = require('node:worker_threads');
const { module, input, port, bell } = workerData;
const enc = new TextEncoder(), dec = new TextDecoder();
let x, heard = 0;
const put = (s) => { const b = enc.encode(s), p = x.lob_alloc(b.length); new Uint8Array(x.memory.buffer, p, b.length).set(b); return [p, b.length]; };
const get = (p, n) => dec.decode(new Uint8Array(x.memory.buffer, p, n).slice());
const outside = (p, n) => {
  parentPort.postMessage(get(p >>> 0, n >>> 0));
  let m;
  while (!(m = receiveMessageOnPort(port))) { Atomics.wait(bell, 0, heard); heard = Atomics.load(bell, 0); }
  const [q, k] = put(m.message);
  return (BigInt(q >>> 0) << 32n) | BigInt(k);
};
x = new WebAssembly.Instance(module, { astac: { outside } }).exports;
const [p, n] = put('rehearse\\x01' + input);
const at = x.lob_call(p, n);
parentPort.postMessage(get(at >>> 0, x.lob_out_len() >>> 0));
`;

/** Questions put to the model for one rehearsal. Past this, a run that needs one can't be told. */
const MAX_QUESTIONS = 20;

export async function rehearse(
  source: string,
  runs: readonly PastRun[],
  opts: { model?: ((question: string, about: string) => Promise<string>) | undefined; timeoutMs?: number } = {},
): Promise<Rehearsed> {
  const { port1, port2 } = new MessageChannel();
  const bell = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(THREAD, {
    eval: true,
    workerData: { module: compiled(), input: JSON.stringify({ source, runs, ask: Boolean(opts.model) }), port: port2, bell },
    transferList: [port2],
    env: {},
    execArgv: [],
  });
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Rehearsed>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Trying it on past runs took too long, so it was stopped.')), opts.timeoutMs ?? 120_000);
      worker.on('error', (e) => reject(new Error(`Astac hit a problem inside itself: ${e.message}`)));
      worker.on('exit', () => reject(new Error('Trying it on past runs was stopped.')));
      worker.on('message', (m: string) => {
        const s = JSON.parse(m) as { state: 'model'; question: string; about: string } | { ok: false; problems: Problem[] } | ({ ok: true } & Rehearsed);
        if (!('state' in s)) return s.ok ? resolve(s) : reject(new Error(problemText(s.problems)));
        asked += 1;
        const got = asked > MAX_QUESTIONS || !opts.model ? Promise.resolve(null) : opts.model(s.question, s.about).catch(() => null);
        void got.then((a) => {
          port1.postMessage(JSON.stringify(a));
          Atomics.add(bell, 0, 1);
          Atomics.notify(bell, 0);
        });
      });
    });
  } finally {
    clearTimeout(timer);
    port1.close();
    void worker.terminate();
  }
}

/**
 * The runs an agent may practise on, and the ones it may not. The newest third
 * is held back: a version written to do well on what its author saw proves
 * little, so the person is shown how it did on these.
 */
export function split(runs: readonly PastRun[]): { held: PastRun[]; practice: PastRun[] } {
  const n = runs.length < 3 ? 0 : Math.ceil(runs.length / 3);
  return { held: runs.slice(0, n), practice: runs.slice(n) };
}

/** What an agent is told: how many, and in what kind of way. Nothing from the runs themselves. */
export function forAgent(r: Rehearsed): Omit<Rehearsed, 'each'> {
  const ways = new Map<string, number>();
  for (const e of r.each) for (const k of new Set(e.kinds)) ways.set(k, (ways.get(k) ?? 0) + 1);
  const { each: _, ...rest } = r;
  return { ...rest, text: [r.text, ...[...ways].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${n === 1 ? '1 run' : `${n} runs`}: ${k}`)].join('\n') };
}

/** What a person is shown on the install card: the count, and what would change, run by run. */
export function forPerson(r: Rehearsed): string {
  const lines = r.each.flatMap((e, i) => (e.verdict === 'same' ? [] : [`${i === 0 ? 'The newest run' : `Run ${i + 1} back`}, ${e.verdict === 'unknown' ? 'can’t tell' : e.verdict}:`, ...e.lines.map((l) => `- ${l.replace(/\s*\n\s*/g, ' / ')}`)]));
  const most = 40;
  return [r.text, ...lines.slice(0, most), ...(lines.length > most ? [`… and ${lines.length - most} more lines.`] : [])].join('\n');
}
