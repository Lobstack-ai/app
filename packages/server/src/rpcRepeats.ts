/**
 * An agent that keeps doing the same job offers to make it a program: once for
 * each kind of job, in its own chat, right after it has done it again.
 *
 * Nothing is asked of a model until the person presses Try It. Then the
 * agent's own model writes the program from the steps and one example of each,
 * and it is run against what the past runs really got back (repeats.ts), where
 * nothing real happens. Installing goes through the same card and the same
 * checks as any other program.
 *
 * Only a job made of connected apps and web pages is offered. A program has a
 * folder of its own, so one that worked on the agent's files would pass on
 * past runs and then find nothing there.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { astacProgram, botRuntime, ErrorCodes, ProtocolError, readAstacCard, type Id, type MethodName, type MethodParams, type MethodResults, type RepeatMade, type RepeatOffer } from '@harness/core';
import { astac } from '@harness/runtime';
import { appName } from './agentActs.js';
import { installerFor } from './astacTools.js';
import { askLightModel } from './lightModel.js';
import { alike, brief, repeatedJobs, tryOnJob, type JobTried, type RepeatedJob } from './repeats.js';
import type { Store } from '@harness/store';
import type { RpcDeps } from './rpc.js';

type Methods = 'repeats.offer' | 'repeats.try' | 'repeats.no' | 'repeats.install';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

const TRIES = 3;
const WRITE_MS = 120_000;
/** Runs it is tried on, newest first. */
const MOST_TRIED = 12;
const MOST_ANSWERS = 200;

const wrong = (message: string): never => {
  throw new ProtocolError(ErrorCodes.CONFLICT, message);
};
const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function dirOf(deps: RpcDeps): string {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who owns this computer can add a program.');
  return deps.orchestrator.astacPrograms();
}

/* ── what was answered, so the same kind of job is never asked about twice ── */

interface Answered {
  botId: Id;
  steps: string[];
  ask: string;
}
const fileOf = (dir: string): string => join(dir, '.astac', 'repeats.json');
function answered(dir: string): Answered[] {
  try {
    const a = existsSync(fileOf(dir)) ? (JSON.parse(readFileSync(fileOf(dir), 'utf8')) as unknown) : [];
    return Array.isArray(a) ? (a as Answered[]).filter((x) => typeof x?.botId === 'string' && Array.isArray(x.steps) && typeof x.ask === 'string') : [];
  } catch {
    return [];
  }
}
function answer(dir: string, job: RepeatedJob): void {
  const all = [{ botId: job.botId, steps: job.steps, ask: job.ask.slice(0, 2000) }, ...answered(dir)].slice(0, MOST_ANSWERS);
  mkdirSync(dirname(fileOf(dir)), { recursive: true });
  const tmp = `${fileOf(dir)}.tmp`;
  writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
  renameSync(tmp, fileOf(dir));
}
const sameKind = (a: Answered, j: RepeatedJob): boolean => a.botId === j.botId && a.steps.join() === j.steps.join() && (alike(a.ask, j.ask) >= 0.5 || !j.ask.trim());

/* ── finding it ── */

const OWN_CAPS = new Set(['files', 'mail', 'pay', 'calendar', 'code', 'model', 'helper', 'notify']);
const canBe = (job: RepeatedJob): boolean => job.steps.every((s) => !OWN_CAPS.has(s.split('.')[0]!));

function jobOf(store: Store, runId: Id): RepeatedJob | null {
  const run = store.runs.get(runId);
  return run ? (repeatedJobs(store, { botId: run.botId }).find((j) => j.runs.includes(runId) && canBe(j)) ?? null) : null;
}

/** "stripe.list_invoices" as somebody would say it. */
function stepWords(step: string): string {
  if (step === 'web.read') return 'read web pages';
  const [app = '', act = ''] = step.split('.');
  return `${act.replace(/_/g, ' ')} in ${app.charAt(0).toUpperCase()}${app.slice(1).replace(/_/g, ' ')}`;
}
const appsOf = (job: RepeatedJob): string[] => [...new Set(job.steps.map((s) => s.split('.')[0]!))].filter((a) => a !== 'web');

/* ── writing it and trying it ── */

const SYSTEM =
  'You write one small Astac program that does a job an agent has been doing by hand. Reply with the program alone, no explanation. ' +
  'Do exactly the steps given and nothing more. Take what changes from one time to the next from what the program reads, or from what main is given, never from the example. ' +
  'Never use a model. Give the agent a short name of one or two words, written together, for the job it does. Include one test.';

async function declared(deps: RpcDeps, job: RepeatedJob): Promise<string> {
  const out: string[] = [];
  for (const app of appsOf(job)) {
    const c = deps.store.connectors.list().find((x) => appName(x.kind) === app);
    if (!c || !deps.connectors) wrong(`${stepWords(`${app}.x`).replace(/^x in /, '')} isn’t connected now, so it can’t be tried.`);
    const looking = job.steps.filter((s) => s.startsWith(`${app}.`)).map((s) => s.slice(app.length + 1).replace(/_/g, ' ')).join(' ');
    out.push(astac.describe(app, c!.label, await deps.connectors!.appTools(c!.id), looking));
  }
  return out.join('\n\n');
}

const count = (tried: readonly JobTried[], v: JobTried['verdict']): number => tried.filter((t) => t.verdict === v).length;
/** What was wrong with it, for whoever writes it again. It is what this agent's own model saw and did. */
const notes = (tried: readonly JobTried[]): string =>
  tried
    .filter((t) => t.verdict !== 'same')
    .slice(0, 3)
    .map((t) => [t.why, t.extra.length ? `It did what the agent didn’t: ${t.extra.slice(0, 5).join('; ')}` : '', t.missing.length ? `It left out: ${t.missing.slice(0, 5).join('; ')}` : ''].filter(Boolean).join('. '))
    .join('\n');

async function make(deps: RpcDeps, dir: string, job: RepeatedJob): Promise<RepeatMade> {
  const { store } = deps;
  const bot = store.bots.get(job.botId)!;
  const by = installerFor({ store, bus: deps.bus, dir, connectors: deps.connectors! });
  const system = SYSTEM;
  const base = `${astac.guide('language')}\n\nWhat the apps can do, as declarations to copy:\n${await declared(deps, job)}\n\n${brief(store, job)}`;
  const runs = job.runs.slice(0, MOST_TRIED);
  let best: { program: string; card: string; tried: JobTried[] } | null = null;
  let again = '';
  for (let i = 0; i < TRIES; i += 1) {
    const reply = (await askLightModel(deps.runtime, { threadId: store.channels.dmFor(bot.id, bot.name).id, alsoFrom: job.runs.flatMap((id) => store.runs.get(id)?.threadId ?? []), bot: { ...bot, modelPolicy: { ...bot.modelPolicy, light: bot.modelPolicy.primary } }, system, prompt: base + again }, WRITE_MS, { store, source: 'writing' }))?.trim();
    if (!reply) {
      if (best) break;
      return { ok: false, problem: `${bot.name}’s model didn’t answer. Try again in a moment.` };
    }
    const program = /```\w*\n([\s\S]*?)```/.exec(reply)?.[1]?.trim() ?? reply;
    try {
      const { agent, fresh } = by.look(program);
      if (!fresh) throw new Error(`There is already an agent called ${agent.name}. Give it another name.`);
      if (agent.uses.some((u) => u !== 'notify' && (OWN_CAPS.has(u) || u === 'memory'))) throw new Error('It may use only the apps given and web pages.');
      const card = await by.card(program);
      const tried = await tryOnJob(store, readAstacCard(card).program, { runs });
      if (!best || count(tried, 'same') > count(best.tried, 'same')) best = { program, card, tried };
      if (tried.length && count(tried, 'same') === tried.length) break;
      again = `\n\nYour last try:\n${program}\n\nTried on past runs, it didn’t always do the same:\n${notes(tried)}`;
    } catch (err) {
      again = `\n\nYour last try:\n${program}\n\nWhat was wrong with it:\n${said(err)}`;
    }
  }
  /* One that never once did the same is not offered: the agent is better at it. */
  if (!best || count(best.tried, 'same') === 0) return { ok: false, problem: `It couldn’t be made into a program that does the same, so ${bot.name} keeps doing it. Nothing was changed` };
  const { tried } = best;
  return {
    ok: true,
    name: by.look(best.program).agent.name,
    program: best.program,
    card: best.card,
    runs: tried.length,
    same: count(tried, 'same'),
    different: count(tried, 'different'),
    unknown: count(tried, 'unknown'),
    differs: tried.filter((t) => t.verdict === 'different').flatMap((t) => [...t.missing.map((x) => `${bot.name} also did: ${x}`), ...t.extra.map((x) => `It would also do: ${x}`)]).slice(0, 12),
    usd: job.usd,
    seconds: job.seconds,
  };
}

/** Two presses, or two windows, share one. */
const making = new Map<string, Promise<RepeatMade>>();

export const repeatsHandlers: { [M in Methods]: Handler<M> } = {
  'repeats.offer': (p, deps): { offer: RepeatOffer | null } => {
    const dir = dirOf(deps);
    const run = deps.store.runs.get(p.runId);
    const bot = run ? deps.store.bots.get(run.botId) : null;
    if (!run || run.status !== 'done' || !bot || bot.archived || astacProgram(botRuntime(bot)) || !deps.connectors) return { offer: null };
    const job = jobOf(deps.store, run.id);
    if (!job || answered(dir).some((a) => sameKind(a, job))) return { offer: null };
    return { offer: { runId: run.id, botId: bot.id, times: job.runs.length, steps: job.steps.map(stepWords) } };
  },
  'repeats.try': (p, deps) => {
    const dir = dirOf(deps);
    const job = jobOf(deps.store, p.runId) ?? wrong('That job isn’t there any more.');
    const key = `${dir}\n${job.botId}\n${job.steps.join()}`;
    const now = making.get(key) ?? make(deps, dir, job).finally(() => making.delete(key));
    making.set(key, now);
    return now;
  },
  'repeats.no': (p, deps) => {
    const dir = dirOf(deps);
    const job = jobOf(deps.store, p.runId);
    if (job) answer(dir, job);
    return { ok: true };
  },
  'repeats.install': async (p, deps) => {
    const dir = dirOf(deps);
    const job = jobOf(deps.store, p.runId) ?? wrong('That job isn’t there any more.');
    const by = installerFor({ store: deps.store, bus: deps.bus, dir, connectors: deps.connectors! });
    /* What it may do is what the card said, or it isn't installed. */
    const bot = (await by.install(String(p.program), String(p.card)).catch((err: unknown) => wrong(said(err)))) ?? wrong('It was installed, and then it couldn’t be found.');
    answer(dir, job);
    /* The agent keeps working, and hands this one job over for as long as the program is here. */
    const ask = job.ask.replace(/\s+/g, ' ').trim();
    deps.store.memory.create({ scope: 'bot', scopeId: job.botId, text: `${bot.name} is a program that does this job the same way every time: “${ask.length > 160 ? `${ask.slice(0, 158)}…` : ask}”. Hand it that job instead of doing it, while ${bot.name} is here. If it isn’t, do the job yourself.`, kind: 'preference', source: 'person', sourceRef: null }, { kind: 'person', id: 'owner' });
    return { bot };
  },
};
