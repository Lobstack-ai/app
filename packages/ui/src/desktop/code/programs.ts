import type { CodeDebugState, CodeFrame, CodeStepKind, CodeStop, CodeVar, CodeWay, TerminalInfo } from '@harness/core';
import type { Walk } from './trace.js';
import { isAstac, type CodeSession } from './session.js';

/**
 * Running and debugging what is in the project. An Astac file is tried on a
 * copy (bench.ts); anything else runs for real, as the person, in a terminal
 * of its own. Either way the window shows the same thing: where it stopped,
 * how it got there, and what every name holds.
 */

export interface Program {
  info: TerminalInfo;
  /** What it printed, so it is there again when Output comes back. */
  text: string;
  exit: number | null;
  /** The person ended it, so how it ended is no news. */
  stopped: boolean;
}
type Paused = Extract<CodeDebugState, { state: 'paused' }>;
/** Where a program being debugged stands still. */
export interface Halt {
  why: Paused['why'] | 'ask';
  text: string | null;
  frames: CodeFrame[];
}
export interface Said {
  text: string;
  value: string;
  bad: boolean;
}

/** The kinds of file a line can be stopped at in. */
export const canDebug = (path: string): boolean => isAstac(path) || /\.(?:[cm]?[jt]s|py)$/i.test(path);

const STOPS = 'lobstack.code.stops.';
const KEEP = 200_000;

export class Programs {
  ways: CodeWay[] = [];
  /** The way picked in Run and Debug. The file in front, until another is. */
  picked: string | null = null;
  readonly all: Program[] = [];
  /** The one Output shows. Null: the Astac try-out. */
  shown: string | null = null;
  /** The run being debugged, and where it stands. */
  debugging: string | null = null;
  private paused: Paused | null = null;
  frame = 0;
  said: Said[] = [];
  starting = false;
  private readonly at: Map<string, Set<number>>;
  private readonly known = new Map<string, CodeVar[]>();
  private early: Array<() => void> | null = null;
  private listening = false;
  private asked = 0;

  constructor(private readonly s: CodeSession) {
    this.at = new Map();
    try {
      const kept = JSON.parse(globalThis.localStorage?.getItem(this.key) ?? '{}') as Record<string, number[]>;
      for (const [path, lines] of Object.entries(kept)) this.at.set(path, new Set(lines));
    } catch {
      /* none kept */
    }
  }
  private get key(): string {
    return `${STOPS}${this.s.place?.repoId ?? ''}.${this.s.place?.threadId ?? ''}`;
  }

  /* ---------------- ways to run ---------------- */

  /** Asked again whenever another file comes to the front: a project's scripts change too. */
  async look(path: string | null): Promise<void> {
    if (!this.s.place) return;
    this.asked += 1;
    const n = this.asked;
    const r = await this.s.ask('code.ways', path ? { path } : {}).catch(() => null);
    if (!r || n !== this.asked) return;
    this.ways = r.ways ?? [];
    this.s.changed();
  }
  /** What Run runs with this file in front. Null for Astac, which has its own. */
  wayFor(path: string | null): CodeWay | null {
    if (this.picked) {
      const w = this.ways.find((x) => x.id === this.picked);
      if (w) return w;
    }
    if (path && isAstac(path)) return null;
    return this.ways.find((x) => x.kind === 'file') ?? this.ways.find((x) => x.kind === 'script') ?? null;
  }

  /* ---------------- lines to stop at ---------------- */

  linesIn(path: string): ReadonlySet<number> {
    return this.at.get(path) ?? new Set();
  }
  get stops(): CodeStop[] {
    return [...this.at].flatMap(([path, lines]) => [...lines].sort((a, b) => a - b).map((line) => ({ path, line })));
  }
  toggle(path: string, line: number): void {
    const lines = new Set(this.linesIn(path));
    if (!lines.delete(line)) lines.add(line);
    this.setLines(path, lines);
  }
  setLines(path: string, lines: ReadonlySet<number>): void {
    const was = this.linesIn(path);
    if (was.size === lines.size && [...lines].every((l) => was.has(l))) return;
    if (lines.size) this.at.set(path, new Set(lines));
    else this.at.delete(path);
    this.kept();
  }
  clearStops(): void {
    this.at.clear();
    this.kept();
  }
  private kept(): void {
    try {
      globalThis.localStorage?.setItem(this.key, JSON.stringify(Object.fromEntries([...this.at].map(([p, l]) => [p, [...l]]))));
    } catch {
      /* they are here until the window goes */
    }
    if (this.debugging) void this.s.actions.transport.request('code.stops', { runId: this.debugging, stops: this.stops }).catch(() => undefined);
    this.s.changed();
  }

  /* ---------------- running ---------------- */

  get current(): Program | null {
    return this.all.find((r) => r.info.terminalId === this.shown) ?? (this.s.bench.run ? null : (this.all.at(-1) ?? null));
  }
  private hear(): void {
    if (this.listening) return;
    this.listening = true;
    const on = (id: string, does: (r: Program) => void): void => {
      const r = this.all.find((x) => x.info.terminalId === id);
      if (r) does(r);
      // It can say its first words before the answer that names it is here.
      else this.early?.push(() => on(id, does));
    };
    const { actions } = this.s;
    actions.listen('terminal.data', (e) => on(e.terminalId, (r) => void (r.text = (r.text + e.data).slice(-KEEP))));
    actions.listen('terminal.exit', (e) =>
      on(e.terminalId, (r) => {
        r.exit = e.exitCode;
        this.over(e.terminalId);
      }),
    );
    actions.listen('terminal.closed', (e) => {
      const i = this.all.findIndex((x) => x.info.terminalId === e.terminalId);
      if (i < 0) return;
      this.all.splice(i, 1);
      if (this.shown === e.terminalId) this.shown = this.all.at(-1)?.info.terminalId ?? null;
      this.over(e.terminalId);
    });
    actions.listen('code.debug', (e) => on(e.runId, () => this.told(e)));
  }
  private told(e: CodeDebugState): void {
    if (e.state === 'ended') return this.over(e.runId);
    this.debugging = e.runId;
    this.paused = e.state === 'paused' ? e : null;
    this.known.clear();
    this.pickFrame(0);
  }
  private over(id: string): void {
    if (this.debugging === id) {
      this.debugging = null;
      this.paused = null;
      this.known.clear();
      this.said = [];
    }
    this.s.changed();
  }

  /** Programs that were left running when the window was last here. */
  async rejoin(): Promise<void> {
    const { place, actions } = this.s;
    if (!place) return;
    const r = await actions.transport.request('terminal.list', {}).catch(() => null);
    const mine = (r?.terminals ?? []).filter((t) => t.run?.repoId === place.repoId && (t.threadId ?? undefined) === place.threadId && !this.all.some((x) => x.info.terminalId === t.terminalId));
    if (!mine.length) return;
    this.hear();
    for (const { scrollback, ...info } of mine) {
      this.all.push({ info, text: scrollback, exit: info.exited ? info.exitCode : null, stopped: false });
      // Where it stood isn't known any more, and nobody could let it go on.
      if (info.run!.debug && !info.exited) void actions.transport.request('code.stop', { runId: info.terminalId }).catch(() => undefined);
    }
    this.shown ??= mine.at(-1)!.terminalId;
    this.s.changed();
  }

  async start(way: CodeWay, path: string | null, debug: boolean): Promise<boolean> {
    const { s } = this;
    if (this.starting) return false;
    if (way.missing) return s.note(way.missing), false;
    // It runs what is on the disk, so what is on the screen goes there first.
    if (s.dirty().length && !(await s.saveAll())) return s.note('Save your files first, so it runs what you see'), false;
    this.hear();
    this.starting = true;
    this.early = [];
    this.said = [];
    s.changed();
    try {
      const { run } = await s.ask('code.run', { way: way.id, ...(path ? { path } : {}), ...(debug ? { debug, stops: this.stops } : {}), cols: 100, rows: 14 });
      this.all.push({ info: run, text: '', exit: run.exited ? run.exitCode : null, stopped: false });
      this.shown = run.terminalId;
      if (debug && !run.exited) this.debugging = run.terminalId;
      const { early } = this;
      this.early = null;
      for (const f of early ?? []) f();
      return true;
    } catch (err) {
      s.say(err);
      return false;
    } finally {
      this.early = null;
      this.starting = false;
      s.changed();
    }
  }
  /** Start the one shown again, the way it was. */
  again(r: Program): Promise<boolean> {
    const { way, path, debug, label } = r.info.run!;
    return this.start(this.ways.find((w) => w.id === way && w.label === label) ?? { id: way, label, note: '', kind: path ? 'file' : 'script', debug, missing: null }, path, debug);
  }
  async stop(r: Program | null = this.live): Promise<void> {
    if (!r) return;
    r.stopped = true;
    await this.s.actions.transport.request('code.stop', { runId: r.info.terminalId }).catch((e: unknown) => this.s.say(e));
  }
  async close(r: Program): Promise<void> {
    await this.s.actions.transport.request('terminal.close', { terminalId: r.info.terminalId }).catch((e: unknown) => this.s.say(e));
  }
  private get live(): Program | null {
    return this.all.find((r) => r.info.terminalId === this.debugging) ?? (this.current?.exit === null ? this.current : null);
  }

  /* ---------------- looking into it ---------------- */

  /** Where it stands still, whichever kind it is. */
  get halt(): Halt | null {
    const b = this.s.bench.halt;
    if (b) return b;
    return this.paused ? { why: this.paused.why, text: this.paused.text, frames: this.paused.frames } : null;
  }
  /** Something is being debugged, standing still or not. */
  get busy(): boolean {
    return this.debugging !== null || this.s.bench.debugging;
  }
  get spot(): { path: string; line: number; top: boolean } | null {
    const f = this.halt?.frames[this.frame] ?? this.halt?.frames[0];
    return f?.path ? { path: f.path, line: f.line, top: this.frame === 0 } : null;
  }
  pickFrame(i: number): void {
    this.frame = i;
    this.s.changed();
    const { spot } = this;
    if (spot) void this.s.openFile(spot.path, this.s.at.kind === 'file' && this.s.at.path === spot.path ? undefined : { line: spot.line, col: 1 });
  }

  /** What a name holds at the frame picked, or what is inside one of them. Null while it is being read. */
  vars(ref?: string): CodeVar[] | null {
    const f = this.halt?.frames[this.frame];
    if (!f) return [];
    const { bench } = this.s;
    if (bench.halt) return bench.varsAt(Number(f.id));
    const key = `${f.id}|${ref ?? ''}`;
    const had = this.known.get(key);
    if (had) return had;
    const runId = this.debugging;
    if (!runId) return [];
    void this.s.actions.transport.request('code.vars', { runId, frame: f.id, ...(ref ? { ref } : {}) }).then(
      ({ vars }) => {
        if (this.halt?.frames[this.frame]?.id !== f.id) return;
        this.known.set(key, vars);
        this.s.changed();
      },
      () => undefined,
    );
    return null;
  }

  async step(how: CodeStepKind | 'back'): Promise<void> {
    const { bench, actions } = this.s;
    if (bench.debugging) {
      if (how !== 'pause') await bench.walk(how satisfies Walk);
      return this.pickFrame(0);
    }
    if (!this.debugging || how === 'back') return;
    await actions.transport.request('code.step', { runId: this.debugging, do: how }).catch((e: unknown) => this.s.say(e));
  }
  async endDebug(): Promise<void> {
    if (this.s.bench.debugging) return this.s.bench.stop();
    await this.stop();
  }

  async say(text: string): Promise<void> {
    const f = this.halt?.frames[this.frame];
    if (!f || !this.debugging) return;
    const r = await this.s.actions.transport.request('code.say', { runId: this.debugging, frame: f.id, text }).catch((e: unknown) => ({ value: e instanceof Error ? e.message : String(e), bad: true }));
    this.said = [...this.said, { text, value: r.value, bad: r.bad }].slice(-20);
    // It may have changed something.
    this.known.clear();
    this.s.changed();
  }
}

