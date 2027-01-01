/**
 * Jobs an agent keeps doing the same way, and whether a program would have
 * done them the same.
 *
 * An agent run by a model works a job out again every time, and pays for it
 * every time. When the same agent has done the same things in the same order
 * three times or more, for the same kind of ask, a program in Astac can do it.
 *
 * NOTICING reads only the app's own record of what was done: no model is
 * asked, and what was in the runs goes nowhere. A run that failed, was a dry
 * one, or used something a program can't, doesn't count.
 *
 * TRYING runs the program against what each of those runs really got back.
 * Nothing real happens. What it would change is held against what the agent
 * did change: the same, different, or it can't be told, and never a guess.
 */

import { astacProgram, botRuntime, type Id, type Run, type ToolCall } from '@harness/core';
import { astac } from '@harness/runtime';
import type { Store } from '@harness/store';
import { actsOfCall } from './agentActs.js';
import { personTimeZone } from './routines.js';

/** Fewer than this is a coincidence. */
const ENOUGH = 3;
const DAYS = 60;
const MOST_RUNS = 400;
/** Things a program would want, in one run it is tried on. */
const MOST_STEPS = 500;

export interface RepeatedJob {
  botId: Id;
  /** Newest first. */
  runs: Id[];
  /** What it does, in order, in the words Astac has for it: "files.read". Doing one thing many times is one step. */
  steps: string[];
  /** The newest ask, as it was put. */
  ask: string;
  routineId: Id | null;
  /** What one of these runs costs and takes, in the middle of them. */
  usd: number;
  seconds: number;
}

interface Did {
  act: astac.Act;
  changes: boolean;
  /** What came back, as a program would have got it. Undefined: this can't be told from the record. */
  value: unknown;
}

const words = (t: string): Set<string> => new Set(t.toLowerCase().match(/\p{L}{3,}/gu) ?? []);
/** How much of what is said in one is said in the other. Numbers, dates and names of files don't count against it. */
export function alike(a: string, b: string): number {
  const [x, y] = [words(a), words(b)];
  if (!x.size && !y.size) return 1;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / (x.size + y.size - both);
}

const middle = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;

function parsed(json: string | null): unknown {
  if (json === null) return undefined;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return json;
  }
}

/** A result as the program's own action would have given it. */
function valueOf(act: astac.Act, call: ToolCall): unknown {
  const r = parsed(call.resultJson);
  if (r === undefined) return undefined;
  if (act.with) {
    const said = astac.answer(r);
    return 'refused' in said ? undefined : said.value;
  }
  if (!call.isReadOnly) return null;
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  const text = typeof r === 'string' ? r : [o.content, o.text].find((x): x is string => typeof x === 'string');
  switch (act.do) {
    case 'files.read':
      return text;
    case 'web.read': {
      const cut = text?.startsWith('URL: ') ? text.indexOf('\n\n') : -1;
      return cut < 0 ? text : text!.slice(cut + 2);
    }
    default:
      return undefined;
  }
}

/** A file as it was written. A change to part of one doesn't say what the whole of it became. */
function whole(act: astac.Act, call: ToolCall): astac.Act | null {
  const a = parsed(call.argsJson) as Record<string, unknown> | null;
  const text = [a?.content, a?.text, a?.file_text].find((x): x is string => typeof x === 'string');
  return text === undefined ? null : { do: act.do, args: [act.args[0], text] };
}

/** Everything a run did that a program could do. Null when it did something else too, or something went wrong. */
function whatItDid(calls: readonly ToolCall[]): Did[] | null {
  const out: Did[] = [];
  for (const c of calls) {
    if (c.simulated || c.ok !== true) return null;
    const file = c.isReadOnly && /^(read|view)(_[a-z]+)*$/.test(c.tool) ? (parsed(c.argsJson) as { path?: unknown } | null)?.path : undefined;
    const acts = typeof file === 'string' ? [{ do: 'files.read', args: [file] }] : actsOfCall(c, { roots: [] });
    if (!acts.length) {
      // Looking something up in the app's own tools is how a model works. Changing something is part of the job.
      if (c.isReadOnly) continue;
      return null;
    }
    for (const act of acts) {
      const what = act.do === 'files.save' || act.do === 'files.write' ? whole(act, c) : act;
      if (!what) return null;
      out.push({ act: what, changes: !c.isReadOnly, value: valueOf(what, c) });
    }
  }
  return out;
}

const stepsOf = (did: readonly Did[]): string[] => did.map((d) => d.act.do).filter((s, i, all) => s !== all[i - 1]);

/** Jobs that have been done the same way three times or more, the ones that cost most first. */
export function repeatedJobs(store: Store, opts: { now?: Date; botId?: Id } = {}): RepeatedJob[] {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
  const programs = new Set(store.bots.list().filter((b) => b.archived || astacProgram(botRuntime(b))).map((b) => b.id));
  const groups: Array<{ first: Run; steps: string[]; runs: Run[] }> = [];
  for (const run of store.runs.finishedSince(since, MOST_RUNS, opts.botId)) {
    if (run.status !== 'done' || run.dryRun || programs.has(run.botId)) continue;
    const did = whatItDid(store.toolCalls.listByRun(run.id));
    // One thing, or only looking, isn't a job worth a program.
    if (!did || did.length < 2 || !did.some((d) => d.changes)) continue;
    const steps = stepsOf(did);
    const same = groups.find((g) => g.first.botId === run.botId && g.steps.join() === steps.join() && ((run.routineId !== null && g.first.routineId === run.routineId) || alike(g.first.prompt, run.prompt) >= 0.5));
    if (same) same.runs.push(run);
    else groups.push({ first: run, steps, runs: [run] });
  }
  return groups
    .filter((g) => g.runs.length >= ENOUGH)
    .map((g) => {
      const runs = [...g.runs].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
      return {
        botId: g.first.botId,
        runs: runs.map((r) => r.id),
        steps: g.steps,
        ask: runs[0]!.prompt,
        routineId: runs.every((r) => r.routineId === runs[0]!.routineId) ? runs[0]!.routineId : null,
        usd: middle(runs.map((r) => r.costUsd)),
        seconds: middle(runs.map((r) => (Date.parse(r.endedAt ?? r.startedAt) - Date.parse(r.startedAt)) / 1000)),
      };
    })
    .sort((a, b) => b.usd * b.runs.length - a.usd * a.runs.length);
}

export interface JobTried {
  runId: Id;
  verdict: 'same' | 'different' | 'unknown';
  /** What it would have changed and the agent didn't. */
  extra: string[];
  /** What the agent changed and it wouldn't have. */
  missing: string[];
  /** Why it can't be told. */
  why: string | null;
}

const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v;
/** A new file and a replaced one are the same change: which it was isn't in the record. */
const key = (a: astac.Act): string => JSON.stringify([a.do === 'files.write' ? 'files.save' : a.do, canonical(a.with ?? a.args)]);
const said = (a: astac.Act): string => (a.with ? `${astac.actWords(a)} ${JSON.stringify(a.with)}`.slice(0, 300) : astac.actWords(a));

/** Telling the person something isn't part of what a job changes. */
const ITS_OWN = new Set(['notify.tell']);
/** These change something and don't need a yes. */
const CHANGES = new Set(['files.save', 'calendar.add', 'helper.ask']);

/** Run a program against what past runs of a job really got back. Nothing real happens. */
export async function tryOnJob(store: Store, source: string, job: Pick<RepeatedJob, 'runs'>): Promise<JobTried[]> {
  const checked = astac.install({ source, files: [], by: '', why: '', day: '2026-01-01', kept: true });
  if (!checked.ok) throw new Error(astac.problemText(checked.problems));
  const out: JobTried[] = [];
  for (const runId of job.runs) {
    const run = store.runs.get(runId);
    const did = run ? whatItDid(store.toolCalls.listByRun(runId)) : null;
    if (!run || !did) continue;
    const prompt = run.prompt.trim();
    const { needs } = checked.agent;
    const give = astac.given(prompt, needs);
    const lost = (why: string): JobTried => ({ runId, verdict: 'unknown', extra: [], missing: [], why });
    if (needs.some((n) => !(n in give))) {
      out.push(lost(`It needs ${needs.join(' and ')} to start, and that run wasn’t given ${needs.length > 1 ? 'them' : 'it'} in words it can read.`));
      continue;
    }
    const [day, time] = astac.dayAndTime(new Date(run.startedAt), personTimeZone());
    out.push(await one(runId, new astac.Program({ source, day, time, give, files: [] }), did) ?? lost('It never finished.'));
  }
  return out;
}

async function one(runId: Id, program: astac.Program, did: readonly Did[]): Promise<JobTried | null> {
  const left = did.map((d) => ({ ...d, used: false }));
  const extra: string[] = [];
  let why: string | null = null;
  try {
    let at = await program.start();
    for (let n = 0; n < MOST_STEPS; n += 1) {
      if (at.state === 'done' || at.state === 'stopped') {
        if (at.state === 'stopped') why ??= `It stopped: ${at.problem.msg}`;
        const missing = left.filter((d) => d.changes && !d.used).map((d) => said(d.act));
        return { runId, verdict: why ? 'unknown' : extra.length || missing.length ? 'different' : 'same', extra, missing, why };
      }
      if (at.state === 'ask') {
        // The person said yes to what was done, and what wasn't shows up as extra.
        at = await program.answer({ ask: at.ask, yes: true });
        continue;
      }
      if (at.state === 'asks') {
        at = await program.answer({ asks: at.asks.map((q) => ({ ask: q.ask, yes: true })) });
        continue;
      }
      const want = at.want;
      // Reading the same thing again gives what it gave before.
      const hit = left.find((d) => !d.used && key(d.act) === key(want)) ?? left.find((d) => !d.changes && key(d.act) === key(want));
      if (hit) {
        hit.used = true;
        if (hit.value === undefined) why ??= `What came back from this isn’t in the record: ${said(want)}`;
        at = await program.answer(hit.value === undefined ? { ...want, ok: false, error: 'This isn’t in the record of that run.' } : { ...want, ok: true, value: hit.value });
      } else if (ITS_OWN.has(want.do)) at = await program.answer({ ...want, ok: true, value: null });
      else if (at.permanent || CHANGES.has(want.do)) {
        extra.push(said(want));
        at = await program.answer({ ...want, ok: true, value: null });
      } else {
        why ??= `It would look at something that run didn’t: ${said(want)}`;
        at = await program.answer({ ...want, ok: false, error: 'This isn’t in the record of that run.' });
      }
    }
    return null;
  } finally {
    program.close();
  }
}

/** What whoever writes the program is told: the steps and one example of each, never everything that was read. */
export function brief(store: Store, job: RepeatedJob): string {
  const did = whatItDid(store.toolCalls.listByRun(job.runs[0]!)) ?? [];
  const seen = new Set<string>();
  const examples = did.filter((d) => !seen.has(d.act.do) && seen.add(d.act.do)).map((d) => `- ${d.act.do}${d.changes ? ' (changes something)' : ''}, for example ${said(d.act)}`);
  return [`This job was done ${job.runs.length} times in the same way. The last ask was:`, job.ask, 'What was done, in order:', ...examples, 'Write it as one Astac program that does the same and nothing more. Ask before anything permanent.'].join('\n');
}
