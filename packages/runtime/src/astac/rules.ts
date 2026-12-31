/**
 * A workspace's rules for every agent in it, set by a person:
 *
 *   <dir>/rules.astc
 *
 * A rule refuses something or has the person asked first. It can't allow
 * anything, so whatever is in this file, no agent can do more than it could
 * without it. The language reads and judges them (`rules.rs` there). What is
 * done with the answer is in engine.ts and hands.ts for an agent written in
 * Astac, and at the approval gate (server orchestrator.ts) for any other.
 *
 * The file is looked at each time something is about to happen, not when a run
 * starts: a run can wait for days, and a rule set meanwhile holds it too.
 */

import { lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentPowers, Act } from './language.js';
import { problemText, readRules, type JudgedAct, type RuleSaid, type RuleWords } from './language.js';
import { withoutMark } from './folder.js';
import { countPast, pastRuns } from './pastRuns.js';

/** Longer than this isn't rules somebody wrote. */
const MAX = 60_000;
const file = (dir: string): string => join(dir, 'rules.astc');

/** What they are, or null when there are none. */
export function rulesText(dir: string): string | null {
  const at = file(dir);
  // lstat: a link to nowhere is not the same as no rules.
  try {
    lstatSync(at);
  } catch (err) {
    // Only "there is no such file". Not being allowed to look isn't that.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return readFileSync(at, 'utf8');
}

/** What each one says, or an error that says what is wrong with them. */
export function checkRules(source: string): RuleWords[] {
  if (source.length > MAX) throw new Error('That’s too long for a set of rules.');
  const r = readRules(source);
  if (!r.ok) throw new Error(problemText(r.problems));
  return r.rules;
}

/** Set them, or take them all away with an empty text. */
export function keepRules(dir: string, source: string): RuleWords[] {
  if (!source.trim()) {
    rmSync(file(dir), { force: true });
    return [];
  }
  const rules = checkRules(source);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file(dir)}.${process.pid}.tmp`;
  writeFileSync(tmp, source, { mode: 0o600 });
  renameSync(tmp, file(dir));
  return rules;
}

/** Throws when they are there and can't be read: then nothing should run, because nobody knows what they said. */
export function mustRead(dir: string): void {
  try {
    const source = rulesText(dir);
    if (source !== null) checkRules(source);
  } catch (err) {
    throw new Error(`This workspace’s rules can’t be read, so nothing ran.\n${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Every piece of text in a value, however it is wrapped. */
const texts = (v: unknown, depth = 0): string[] =>
  typeof v === 'string' ? [v] : depth > 6 || !v || typeof v !== 'object' ? [] : (Array.isArray(v) ? v : Object.values(v)).flatMap((x) => texts(x, depth + 1));

const MAIL_APP = /mail|outlook|resend|sendgrid|postmark|brevo|sparkpost|mandrill/i;
const TO = /^(to|cc|bcc)$|^(to|cc|bcc)_|recipient/i;
const WORDS = /text|body|html|message|content/i;

/**
 * An email that goes out through a connected app is still an email, so a rule
 * about `mail.send` covers it, copies included. Apps name things their own way:
 * when none of the names is one for "to", every address in it counts, and with
 * no address at all it goes to nobody a rule could know.
 */
function alsoMail(act: Act): Act | null {
  const w = act.with;
  if (!w || !MAIL_APP.test(act.do) || !/send|reply|forward|broadcast/i.test(act.do)) return null;
  const all = Object.entries(w);
  const to = all.filter(([k]) => TO.test(k)).flatMap(([, v]) => texts(v));
  const who = to.length ? to : all.filter(([k]) => !/^(from|reply_?to|sender)/i.test(k) && !WORDS.test(k)).flatMap(([, v]) => texts(v)).filter((t) => t.includes('@'));
  const of = (is: RegExp): string => all.filter(([k]) => is.test(k)).flatMap(([, v]) => texts(v)).join('\n');
  return { do: 'mail.send', args: [who.join(', '), of(/subject|title/i), of(WORDS)] };
}

/** What a program does, by its own name for it, in words. */
const WANTS: Record<string, string> = {
  'files.list': 'Look in the folder',
  'files.read': 'Read',
  'files.exists': 'See whether there is a file called',
  'files.save': 'Save a new file,',
  'files.write': 'Replace',
  'files.delete': 'Delete',
  'mail.inbox': 'Read your email',
  'mail.send': 'Email',
  'pay.send': 'Pay',
  'web.read': 'Open',
  'web.send': 'Send something to',
  'code.run': 'Run',
  'code.push': 'Push code:',
  'model.answer': 'Ask the model:',
  'helper.ask': 'Give a job to',
  'notify.tell': 'Tell you:',
};
/** One thing an agent does, short enough for a line: "Email ana@oak.com". */
export function actWords(act: Act): string {
  const first = String(act.args[0] ?? '');
  const more = act.do === 'pay.send' ? ` ${String(act.args[1] ?? '')}` : '';
  return `${WANTS[act.do] ?? act.do.replace(/[._]/g, ' ')} ${first}${more}`.replace(/\s+/g, ' ').trim().slice(0, 200);
}

export interface Who {
  who: string;
  day: string;
  time: string;
}

/** What the workspace's rules say about one thing, now. The strictest word wins. */
export function judge(dir: string, act: Act, by: Who): RuleSaid {
  return judgeAll(dir, [act], by);
}

/** The same for a request that is several things at once. */
export function judgeAll(dir: string, acts: readonly Act[], by: Who): RuleSaid {
  if (!acts.length) return { say: 'fine' };
  let source: string | null;
  try {
    source = rulesText(dir);
    if (source === null) return { say: 'fine' };
    const r = readRules(source, acts.flatMap((act) => [act, alsoMail(act) ?? []].flat()).map((a) => ({ ...a, ...by })));
    if (r.ok) return r.said.find((s) => s.say === 'refuse') ?? r.said.find((s) => s.say === 'ask') ?? { say: 'fine' };
  } catch {
    /* said below */
  }
  return { say: 'refuse', rule: 'This workspace’s rules', broken: true, why: 'This workspace’s rules can’t be read, so it wasn’t done.' };
}

/** Whether a rule is about something this agent can touch. */
export function touches(r: Pick<RuleWords, 'cap' | 'app'>, agent: Pick<AgentPowers, 'uses' | 'apps'>): boolean {
  if (r.app) return agent.apps.some((a) => a.name.toLowerCase() === r.cap.toLowerCase());
  const mails = (): boolean => agent.apps.some((a) => a.actions.some((x) => alsoMail({ do: `${a.name}.${x.name}`, args: [], with: {} })));
  return agent.uses.includes(r.cap) || (r.cap === 'mail' && mails());
}

/** The rules that are about something this agent can touch, by name. */
export function rulesOver(dir: string, agent: Pick<AgentPowers, 'uses' | 'apps'>): string[] {
  const source = rulesText(dir);
  return source === null ? [] : checkRules(source).filter((r) => touches(r, agent)).map((r) => r.name);
}

/** What rules would have done on runs that are kept. */
export interface RuleTried {
  rule: string;
  refused: number;
  asked: number;
  /** A few of them, newest first. */
  such: Array<{ who: string; what: string; day: string; time: string }>;
}

/** Rules by name: how many times each has stopped something, in a month like "2026-12". From the agents' own receipts. */
export function stoppedIn(dir: string, month: string): Record<string, number> {
  const at = join(dir, '.astac/agents');
  const out: Record<string, number> = {};
  let names: string[] = [];
  try {
    names = readdirSync(at);
  } catch {
    return out;
  }
  for (const n of names) {
    let text = '';
    try {
      text = readFileSync(join(at, n, 'receipts.txt'), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      const f = withoutMark(line).split('\t');
      if (!f[0]?.startsWith(month) || f.at(-1) !== 'Blocked') continue;
      const rule = /\(rule: (.*)\)$/.exec(f.at(-2) ?? '')?.[1];
      if (rule) out[rule] = (out[rule] ?? 0) + 1;
    }
  }
  return out;
}

const MOST_RUNS = 50;

/**
 * Try rules on work already done, before they hold anybody. The time in a kept
 * run is when it started, so a rule about the clock is judged by that.
 * `others`: what agents not written in Astac did, from the app's own record.
 */
export function tryRules(dir: string, source: string, others: { runs: number; acts: readonly JudgedAct[] } = { runs: 0, acts: [] }): { runs: number; tried: RuleTried[] } {
  const rules = checkRules(source);
  const past: JudgedAct[] = [...others.acts];
  let runs = others.runs;
  const all = Object.keys(countPast(dir)).flatMap((who) => pastRuns(dir, who, MOST_RUNS).map((r) => ({ who, r })));
  for (const { who, r } of all.sort((a, b) => (a.r.at < b.r.at ? 1 : -1))) {
    runs += 1;
    for (const e of r.journal) {
      if (!('do' in e) || !('ok' in e) || !e.ok || e.do.startsWith('workshop.')) continue;
      const act: Act = { do: e.do, args: e.args, ...(e.with ? { with: e.with } : {}) };
      past.push({ ...act, who, day: r.day, time: r.time });
    }
  }
  const when = (a: JudgedAct): string => `${a.day} ${a.time}`;
  past.sort((a, b) => (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0));
  const acts = past.flatMap((a) => {
    const mail = alsoMail(a);
    return mail ? [a, { ...mail, who: a.who, day: a.day, time: a.time }] : [a];
  });
  const out = new Map(rules.map((x) => [x.name, { rule: x.name, refused: 0, asked: 0, such: [] as RuleTried['such'] }]));
  for (let i = 0; i < acts.length; i += 500) {
    const some = acts.slice(i, i + 500);
    const r = readRules(source, some);
    if (!r.ok) break;
    r.said.forEach((s, k) => {
      if (s.say === 'fine') return;
      const t = out.get(s.rule);
      const a = some[k]!;
      if (!t) return;
      if (s.say === 'refuse') t.refused += 1;
      else t.asked += 1;
      if (t.such.length < 5) t.such.push({ who: a.who, what: actWords(a), day: a.day, time: a.time });
    });
  }
  return { runs, tried: [...out.values()] };
}

