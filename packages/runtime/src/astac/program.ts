/**
 * A running program: the language's interpreter on a thread of its own.
 *
 * The program runs until it wants something, says what, and waits right there,
 * so the five-thousandth thing it does costs the same as the first. Waiting is
 * a blocked thread, which is why it isn't the daemon's.
 *
 * Everything it was told is also kept in a journal. A program does the same
 * things given the same answers, so one can be started over from its journal
 * and end up exactly where it was. That is how it comes back after a restart,
 * how it goes back on a yes that turned into a no, and how one that has waited
 * a long time for an answer can be let go of meanwhile.
 */

import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';
import { compiled, type Entry, type StateFile, type Step } from './language.js';

/** The thread's code. Plain JavaScript in a string, so it works from the source and from the packaged bundle alike. */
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
const [p, n] = put('live\\x01' + input);
const at = x.lob_call(p, n);
parentPort.postMessage(get(at >>> 0, x.lob_out_len() >>> 0));
`;

export interface ProgramInput {
  source: string;
  day: string;
  time: string;
  give: Record<string, string>;
  files: readonly StateFile[];
  /** Several questions can go on one card. Not for a run that began before they could. */
  lists?: boolean;
}

export interface ProgramOpts {
  /** The most one stretch of working, between two things it wants, may take. Default 30 seconds. */
  maxThinkMs?: number;
  /** How long a program may wait for an answer before its thread is let go. Default 5 minutes. */
  restMs?: number;
}

type Told = Extract<Step, { ok: true }>;

export class Program {
  /** Everything it has been told, in order. */
  readonly journal: Entry[];
  private thread: { worker: Worker; port: MessagePort; bell: Int32Array } | null = null;
  private waiting: { resolve: (s: Told) => void; reject: (e: Error) => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private out: string[] = [];
  private receipts: Told['receipts'] = [];
  private files: StateFile[];
  private closed = false;

  constructor(
    private readonly input: ProgramInput,
    journal: readonly Entry[] = [],
    private readonly opts: ProgramOpts = {},
  ) {
    this.journal = [...journal];
    this.files = [...input.files];
  }

  /** Run to the first thing it wants that the journal doesn't answer. */
  start(): Promise<Told> {
    return this.listen(() => this.open());
  }

  /** Tell it what came of the last thing it wanted, and run to the next. */
  answer(e: Entry): Promise<Told> {
    this.journal.push(e);
    return this.listen(() => {
      const t = this.thread;
      if (!t) return this.open();
      t.port.postMessage(JSON.stringify(e));
      Atomics.add(t.bell, 0, 1);
      Atomics.notify(t.bell, 0);
    });
  }

  /** Forget everything after the first `n` answers. The next answer carries on from there. */
  back(n: number): void {
    this.journal.length = n;
    this.letGo();
  }

  close(): void {
    this.closed = true;
    this.letGo();
    this.waiting?.reject(new Error('The program was stopped.'));
    this.waiting = null;
  }

  private listen(go: () => void): Promise<Told> {
    clearTimeout(this.timer);
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('The program was stopped.'));
      this.waiting = { resolve, reject };
      this.timer = setTimeout(() => this.fail('It was working for too long, so it was stopped.'), this.opts.maxThinkMs ?? 30_000);
      this.timer.unref?.();
      go();
    });
  }

  private open(): void {
    this.out = [];
    this.receipts = [];
    this.files = [...this.input.files];
    const { port1, port2 } = new MessageChannel();
    const bell = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(THREAD, {
      eval: true,
      workerData: { module: compiled(), input: JSON.stringify({ ...this.input, journal: this.journal }), port: port2, bell },
      transferList: [port2],
      // Nothing of the daemon's reaches it: a program has no use for either.
      env: {},
      execArgv: [],
    });
    const mine = { worker, port: port1, bell };
    this.thread = mine;
    worker.on('message', (m: string) => this.thread === mine && this.heard(m));
    worker.on('error', (e) => this.thread === mine && this.fail(`Astac hit a problem inside itself: ${e.message}`));
    worker.unref();
    port1.unref();
  }

  private heard(m: string): void {
    const s = JSON.parse(m) as { ok: false; problems: unknown } | (Told & { files?: StateFile[] });
    const w = this.waiting;
    this.waiting = null;
    clearTimeout(this.timer);
    if (!w) return;
    if (!s.ok) {
      this.letGo();
      return w.reject(new Error((s as Extract<Step, { ok: false }>).problems.map((p) => p.msg).join('\n')));
    }
    // It says only what is new. Whoever asks gets the whole of it.
    for (const l of s.out) this.out.push(l);
    for (const r of s.receipts) this.receipts.push(r);
    if (s.files) this.files = s.files;
    if (s.state === 'done' || s.state === 'stopped') this.letGo();
    else {
      this.timer = setTimeout(() => this.letGo(), this.opts.restMs ?? 5 * 60_000);
      this.timer.unref?.();
    }
    w.resolve({ ...s, out: this.out, receipts: this.receipts, files: this.files });
  }

  private fail(message: string): void {
    this.letGo();
    const w = this.waiting;
    this.waiting = null;
    w?.reject(new Error(message));
  }

  private letGo(): void {
    clearTimeout(this.timer);
    const t = this.thread;
    this.thread = null;
    t?.port.close();
    void t?.worker.terminate();
  }
}
