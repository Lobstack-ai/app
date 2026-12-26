import type { AstacAgentWords, AstacChecked, AstacInstall, AstacReceipt, AstacTried } from '@harness/core';
import { askLines, PERMANENT } from './astac.js';
import { isAstac, type CodeSession, type Doc, type Problem } from './session.js';

/**
 * Trying Astac in the editor: check, run, stop at the first ask, test. All of
 * it is the language itself, in the service, on a copy of the project's files
 * held in memory. Nothing is paid, sent or saved for real.
 */

export type Answering = 'ask' | 'yes' | 'no';
export interface Run {
  path: string;
  answers: string;
  /** Stopped to look around: Debug. */
  debug: boolean;
  give: Record<string, string>;
  /** What it has to be given before it can start. */
  needs: string[] | null;
  result: AstacTried | null;
}
export interface Tested {
  name: string;
  ok: boolean;
  sum: string;
  checks: Array<readonly [string, boolean]>;
}

const ALL = 200;

export class Bench {
  readonly checks = new Map<string, AstacChecked>();
  run: Run | null = null;
  answering: Answering = 'ask';
  tests: { path: string; list: Tested[] } | null = null;
  install: { path: string; text: string; look: AstacInstall | null; problem: string | null } | null = null;
  busy = false;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly s: CodeSession) {}

  /* ---------------- check ---------------- */

  checkSoon(doc: Doc, ms = 220): void {
    clearTimeout(this.timers.get(doc.path));
    this.timers.set(
      doc.path,
      setTimeout(() => void this.check(doc.path), ms),
    );
  }

  async check(path: string): Promise<AstacChecked | null> {
    const { s } = this;
    const doc = s.docs.get(path);
    if (!doc?.model) return null;
    const at = doc.model.getAlternativeVersionId();
    try {
      const c = await s.actions.transport.request('code.astacCheck', { text: doc.model.getValue() });
      if (doc.model.isDisposed() || doc.model.getAlternativeVersionId() !== at) return c;
      this.checks.set(path, c);
      const { monaco } = s;
      const lines = doc.model.getLineCount();
      monaco?.editor.setModelMarkers(
        doc.model,
        'astac',
        c.problems.map((p) => {
          const line = Math.min(Math.max(1, p.line), lines);
          return { severity: monaco.MarkerSeverity.Error, message: p.help ? `${p.msg}\n${p.help}` : p.msg, startLineNumber: line, startColumn: Math.max(1, p.col), endLineNumber: line, endColumn: Math.max(p.col + 1, p.end) };
        }),
      );
      s.changed();
      return c;
    } catch {
      return null; // The service is away for a moment. The next letter asks again.
    }
  }

  /** The program in every Astac file that isn't open. The ones meant to fail (`refused/`) are left out. */
  async checkAll(): Promise<void> {
    const { s } = this;
    const files = (await s.allFiles().catch(() => [])).filter((f) => isAstac(f) && !/(^|\/)refused\//.test(f) && !s.docs.has(f));
    const far: Problem[] = [];
    for (const path of files.slice(0, 60)) {
      const f = await s.ask('code.read', { path }).catch(() => null);
      const c = f?.text != null ? await s.actions.transport.request('code.astacCheck', { text: f.text }).catch(() => null) : null;
      for (const p of c?.problems ?? []) far.push({ path, line: Math.max(1, p.line), col: Math.max(1, p.col), text: p.msg, bad: true });
    }
    s.far = far;
    s.changed();
  }

  /** The agent a file is about: the last one in it runs. */
  agentIn(path: string): AstacAgentWords | null {
    const c = this.checks.get(path);
    return c?.ok ? (c.agents.at(-1) ?? null) : null;
  }

  /* ---------------- run ---------------- */

  private text(path: string): string {
    return this.s.docs.get(path)?.model?.getValue() ?? '';
  }
  /** Any run is about the words that were there. */
  forget(path: string): void {
    if (this.run?.path === path) this.run = null;
    if (this.tests?.path === path) this.tests = null;
  }

  async start(path: string, debug = false, give?: Record<string, string>): Promise<boolean> {
    const needs = this.agentIn(path)?.needs ?? [];
    this.run = { path, answers: '', debug, give: give ?? {}, needs: needs.some((n) => !give?.[n]?.trim()) ? needs : null, result: null };
    this.s.changed();
    return this.run.needs ? true : this.go();
  }
  async answer(yes: boolean): Promise<void> {
    if (!this.run) return;
    this.run = { ...this.run, answers: this.run.answers + (yes ? 'y' : 'n') };
    await this.go();
  }
  stop(): void {
    this.run = null;
    this.s.changed();
  }
  async set(answering: Answering): Promise<void> {
    this.answering = answering;
    this.s.changed();
    if (this.run?.result) await this.start(this.run.path, false, this.run.give);
  }

  private async go(): Promise<boolean> {
    const run = this.run!;
    const { s } = this;
    this.busy = true;
    s.changed();
    try {
      const answers = run.debug || this.answering === 'ask' ? run.answers : (this.answering === 'yes' ? 'y' : 'n').repeat(ALL);
      const result = await s.ask('code.astacTry', { text: this.text(run.path), answers, ...(Object.keys(run.give).length ? { give: run.give } : {}) });
      if (this.run !== run) return false;
      this.run = { ...run, result };
      if (!result.ok) await this.check(run.path);
      return result.ok;
    } catch (err) {
      this.run = null;
      s.say(err);
      return false;
    } finally {
      this.busy = false;
      s.changed();
    }
  }

  /** The line it is stopped at. It says what it asks, not where, so it is the ask in that place in the file. */
  get paused(): { path: string; line: number; question: string } | null {
    const { run } = this;
    if (!run?.debug || !run.result?.ask) return null;
    const asks = askLines(this.text(run.path));
    return { path: run.path, line: asks[Math.min(run.answers.length, asks.length - 1)]?.line ?? 1, question: run.result.ask.question };
  }

  /* ---------------- tests ---------------- */

  async test(path: string): Promise<Tested[]> {
    const { s } = this;
    const text = this.text(path);
    this.busy = true;
    s.changed();
    try {
      const own = /^test\s+"/m.test(text) ? (await s.actions.transport.request('code.astacTest', { text })).tests : [];
      const list: Tested[] = own.map((t) => ({ name: t.name, ok: t.ok, sum: 'Written in this file', checks: t.ok ? [] : [[t.problem ?? 'It failed', false] as const] }));
      // One that has to be given something can only be started by its own tests.
      if (!(own.length && this.agentIn(path)?.needs.length)) {
        for (const [name, answers] of [['Say yes to every ask', 'y'.repeat(ALL)], ['Say no to every ask', 'n'.repeat(ALL)], ['Yes to the first, no to the rest', `y${'n'.repeat(ALL - 1)}`]] as const) {
          list.push(judge(name, answers, await s.ask('code.astacTry', { text, answers })));
        }
      }
      this.tests = { path, list };
      return list;
    } catch (err) {
      s.say(err);
      return [];
    } finally {
      this.busy = false;
      s.changed();
    }
  }

  /* ---------------- install ---------------- */

  /** What it would be able to do, before anything is installed. */
  async consider(path: string): Promise<void> {
    const text = this.text(path);
    try {
      const { install } = await this.s.actions.transport.request('code.astacInstall', { text });
      this.install = { path, text, look: install, problem: null };
    } catch (err) {
      this.install = { path, text, look: null, problem: err instanceof Error ? err.message : String(err) };
    }
    this.s.changed();
  }
  async installNow(): Promise<void> {
    const { s, install: i } = this;
    if (!i?.look) return;
    if (this.text(i.path) !== i.text) {
      await this.consider(i.path);
      return s.note('The program changed. Look at it again first');
    }
    try {
      const { install, bot } = await s.actions.transport.request('code.astacInstall', { text: i.text, go: true });
      this.install = null;
      s.changed();
      const { name, cron, runs } = install.agent;
      s.note(`${name} is ${i.look.fresh ? 'installed' : 'updated'}. ${cron && runs ? `It runs ${runs}` : 'Find it in Agents'}`, bot ? { label: 'Open', run: () => void s.actions.openBot(bot.id) } : undefined);
    } catch (err) {
      s.say(err);
    }
  }
}

/** What a try-out with set answers shows about the rules. */
export function judge(name: string, answers: string, r: AstacTried): Tested {
  if (!r.ok) return { name, ok: false, sum: '', checks: [['Passes the checker', false]] };
  const bang = r.receipts.filter((x) => PERMANENT.has(x.action));
  const limit = r.stopped !== null && /limit/i.test(r.stopped.msg);
  const checks: Array<readonly [string, boolean]> = [['Nothing permanent happened without a yes', bang.every((x) => x.status !== 'Allowed')]];
  if (/^n+$/.test(answers)) checks.push(['Saying no changed nothing', !bang.some((x) => x.status === 'You approved')]);
  checks.push(['Stayed inside its folder', !(r.stopped && /outside/i.test(r.stopped.msg))]);
  if (limit || r.receipts.some((x) => x.status === 'Blocked')) checks.push(['The spending limit held, even after a yes', true]);
  checks.push([limit ? 'Stopped at the limit, as it should' : r.stopped ? `Stopped: ${r.stopped.msg}` : 'Finished', !r.stopped || limit]);
  const n = (status: string): number => r.receipts.filter((x: AstacReceipt) => x.status === status).length;
  return { name, checks, ok: checks.every(([, ok]) => ok), sum: `${n('Allowed')} allowed · ${n('You approved')} approved · ${n('Declined')} declined · ${n('Blocked')} blocked` };
}
