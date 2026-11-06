/**
 * The replay test: does a proposed change make a bot's work better?
 *
 * Bots that learn, step 3 (#90, docs/specs/bots-that-learn.md, phase 3). A few
 * past runs are re-run in Dry Run twice -- once as they were, once with the
 * change -- and each pair is scored. Everything here is pure: the server
 * (server/src/replay.ts) picks the runs, runs them and calls the judge, and
 * hands the results to these functions.
 *
 * Replay knows nothing about where a change came from. It takes a change and
 * returns a report; the Improvements list (step 2) is one caller, the skill
 * view's "Test an edit" is another.
 */

import { parseJsonLoose } from './jsonRepair.js';

/** A change to test. Applied to the prompt only, never written anywhere. */
export type ReplayChange =
  | { kind: 'skill'; skillId: string; body: string } // candidate SKILL.md body
  | { kind: 'memory'; scope: string; scopeId: string | null; text: string }; // candidate lesson or memory

export type ReplayWinner = 'baseline' | 'candidate' | 'tie';
export type ReplayVerdict = 'better' | 'worse' | 'tie';

export interface ReplayCheck {
  name: string;
  baseline: boolean;
  candidate: boolean;
}

export interface ReplayCase {
  runId: string;
  prompt: string;
  baselineOutput: string;
  candidateOutput: string;
  checks: ReplayCheck[];
  judge: { winner: ReplayWinner; reason: string };
  /** The checks first; the judge only when they tie. See `caseVerdict`. */
  verdict: ReplayVerdict;
  costUsd: number;
}

export interface ReplayReport {
  id: string;
  botId: string;
  change: ReplayChange;
  cases: ReplayCase[];
  better: number;
  worse: number;
  ties: number;
  costUsd: number;
  /**
   * Said instead of results, or alongside fewer of them: "No past runs to test
   * against", the budget stopping it early. Null when every case ran.
   */
  note: string | null;
  createdAt: number;
}

/**
 * Side calls that count against a bot's daily learning budget: looking back at
 * work (reviews and episodes, step 2) and testing changes (replay, step 3).
 */
export const LEARNING_SOURCES = ['review', 'replay'] as const;

/** Up to this many past runs per replay. Each costs two Dry Runs and a judge call. */
export const REPLAY_MAX_CASES = 3;

export const NO_CASES_NOTE = 'No past runs to test against.';

/* ------------------------------------------------------------------ */
/* Which runs to test against                                          */
/* ------------------------------------------------------------------ */

/** What the server knows about one past run, for choosing. */
export interface ReplayCandidate {
  runId: string;
  /** ISO time the run started. Newest first, all else equal. */
  startedAt: string;
  outcome: string | null;
  /** A correction, an edit or a job sent back is about this run. */
  corrected: boolean;
  /** The run read this skill with `read_skill`: certain evidence it used it. */
  usedSkill?: boolean;
  /** The run's prompt, for matching a memory change. */
  prompt: string;
}

const PREFERRED = new Set(['denied', 'finished_with_changes']);

/**
 * The runs most worth testing a skill change against: ones that went wrong
 * (denied, finished with changes, corrected) first, then ones known to have
 * read the skill, then the newest.
 */
export function pickSkillCases(cands: ReplayCandidate[], max = REPLAY_MAX_CASES): ReplayCandidate[] {
  const rank = (c: ReplayCandidate) => (PREFERRED.has(c.outcome ?? '') || c.corrected ? 2 : 0) + (c.usedSkill ? 1 : 0);
  return [...cands]
    .sort((a, b) => rank(b) - rank(a) || b.startedAt.localeCompare(a.startedAt))
    .slice(0, max);
}

/** Runs whose prompt shares words with a memory change, best match first. */
export function pickMemoryCases(text: string, cands: ReplayCandidate[], max = REPLAY_MAX_CASES): ReplayCandidate[] {
  const want = terms(text);
  return cands
    .map((c) => ({ c, score: overlap(want, terms(c.prompt)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.c.startedAt.localeCompare(a.c.startedAt))
    .slice(0, max)
    .map((x) => x.c);
}

const STOP = new Set(
  'the and for with that this from your you are was were have has had not but all any can will would should into onto about when what which who how its they them their then than there here also just only very more most some such been being our out use using'.split(
    ' ',
  ),
);

/** Distinct content words, lower case, three letters or more. */
export function terms(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (w.length >= 3 && !STOP.has(w)) out.add(w);
  }
  return out;
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

/* ------------------------------------------------------------------ */
/* Mechanical checks                                                   */
/* ------------------------------------------------------------------ */

/**
 * What a correction asked for, as phrases an output can be checked for.
 *
 * Deliberately narrow. Quoted text ("sign off with 'Best, Brandon'") is the
 * clearest; after that, the words following "use", "include", "add",
 * "mention", "say", "call it" or "sign off with", up to punctuation. A
 * correction that names nothing checkable gives no checks, and the judge
 * decides -- a wrong check is worse than none.
 */
export function correctionTargets(text: string): string[] {
  const out: string[] = [];
  const push = (raw: string) => {
    const t = normalize(raw).replace(/^(a|an|the)\s+/, '');
    if (t.length >= 2 && t.length <= 80 && !out.includes(t)) out.push(t);
  };
  for (const m of text.matchAll(/["“”`]([^"“”`\n]{2,80})["“”`]|(?:^|[\s(])'([^'\n]{2,80})'(?=[\s.,;:!?)]|$)/g)) {
    push(m[1] ?? m[2] ?? '');
  }
  if (out.length > 0) return out;
  const verbs = /\b(?:use|include|add|mention|say|call it|sign off with|end with|start with)\s+([^.,;:!?\n]{2,60})/gi;
  for (const m of text.matchAll(verbs)) {
    const phrase = (m[1] ?? '').replace(/\s+(instead|please|next time|from now on|too|as well)\b.*$/i, '');
    push(phrase);
  }
  return out;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Case- and whitespace-insensitive. */
export function includesTarget(output: string, target: string): boolean {
  return normalize(output).includes(normalize(target));
}

/**
 * Word-level edit distance, for "closer to what the person actually sent".
 * Words rather than characters keep it fast on long outputs; both sides are
 * capped at 1500 words, which is far past where the answer changes.
 */
export function wordDistance(a: string, b: string): number {
  const x = a.split(/\s+/).filter(Boolean).slice(0, 1500);
  const y = b.split(/\s+/).filter(Boolean).slice(0, 1500);
  if (x.length === 0) return y.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length]!;
}

export interface CheckInput {
  baselineOutput: string;
  candidateOutput: string;
  /** The words of each correction or edit request about the original run. */
  corrections: string[];
  /** What the person actually sent or kept, when known. */
  sentText: string | null;
}

export function buildChecks(i: CheckInput): ReplayCheck[] {
  const checks: ReplayCheck[] = [];
  for (const c of i.corrections) {
    for (const t of correctionTargets(c)) {
      if (checks.some((k) => k.name === `Includes “${t}”`)) continue;
      checks.push({
        name: `Includes “${t}”`,
        baseline: includesTarget(i.baselineOutput, t),
        candidate: includesTarget(i.candidateOutput, t),
      });
    }
  }
  if (i.sentText && i.sentText.trim()) {
    const b = wordDistance(i.baselineOutput, i.sentText);
    const c = wordDistance(i.candidateOutput, i.sentText);
    checks.push({ name: 'Closer to what was sent', baseline: b < c, candidate: c < b });
  }
  return checks;
}

/** The checks decide; the judge breaks a tie between them. */
export function caseVerdict(checks: ReplayCheck[], judge: ReplayWinner): ReplayVerdict {
  const forCandidate = checks.filter((k) => k.candidate && !k.baseline).length;
  const forBaseline = checks.filter((k) => k.baseline && !k.candidate).length;
  if (forCandidate > forBaseline) return 'better';
  if (forBaseline > forCandidate) return 'worse';
  return judge === 'candidate' ? 'better' : judge === 'baseline' ? 'worse' : 'tie';
}

export function summarize(cases: ReplayCase[]): Pick<ReplayReport, 'better' | 'worse' | 'ties' | 'costUsd'> {
  let costMicros = 0;
  const count = (v: ReplayVerdict) => cases.filter((c) => c.verdict === v).length;
  for (const c of cases) costMicros += Math.round(c.costUsd * 1_000_000);
  return { better: count('better'), worse: count('worse'), ties: count('tie'), costUsd: costMicros / 1_000_000 };
}

/** "Better in 2 of 3 · $0.03". */
export function replayHeadline(r: Pick<ReplayReport, 'better' | 'cases' | 'costUsd'>): string {
  if (r.cases.length === 0) return NO_CASES_NOTE.replace(/\.$/, '');
  return `Better in ${r.better} of ${r.cases.length} · ${formatReplayUsd(r.costUsd)}`;
}

export function formatReplayUsd(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}

/* ------------------------------------------------------------------ */
/* The judge                                                           */
/* ------------------------------------------------------------------ */

export const JUDGE_SYSTEM =
  'You compare two answers to the same request and say which one the person would rather have. ' +
  'Judge only what is written. Prefer the answer that does what was asked, follows any correction ' +
  'the person gave, and needs fewer changes before it can be used. If neither is clearly better, say tie. ' +
  'Reply with JSON only: {"winner":"A"|"B"|"tie","reason":"one short sentence"}.';

const CLIP = 4000;
const clip = (s: string) => (s.length > CLIP ? `${s.slice(0, CLIP)}\n[…cut]` : s);

/**
 * The judge's prompt. `swap` puts the candidate first, so position is not a
 * signal; the server flips a coin per case and `parseJudge` undoes it.
 */
export function judgePrompt(i: { prompt: string; corrections: string[]; baseline: string; candidate: string; swap: boolean }): string {
  const [a, b] = i.swap ? [i.candidate, i.baseline] : [i.baseline, i.candidate];
  const said = i.corrections.length > 0 ? `\n\nWhat the person said about an earlier answer:\n${i.corrections.map((c) => `- ${c}`).join('\n')}` : '';
  return `The request:\n${clip(i.prompt)}${said}\n\nAnswer A:\n${clip(a)}\n\nAnswer B:\n${clip(b)}`;
}

/** Reads the judge's reply; anything unclear is a tie, never a win. */
export function parseJudge(text: string | null, swap: boolean): { winner: ReplayWinner; reason: string } {
  const unclear = { winner: 'tie' as const, reason: 'The judge gave no clear answer.' };
  if (!text) return unclear;
  let letter: string | null = null;
  let reason = '';
  const json = text.match(/\{[\s\S]*\}/);
  if (json) {
    const read = parseJsonLoose(json[0]);
    // Unreadable JSON falls through to the plain-text read.
    if (read.ok && read.value && typeof read.value === 'object') {
      const o = read.value as { winner?: unknown; reason?: unknown };
      if (typeof o.winner === 'string') letter = o.winner.trim().toUpperCase();
      if (typeof o.reason === 'string') reason = o.reason.trim();
    }
  }
  if (!letter) letter = text.match(/\bwinner\W+(A|B|tie)\b/i)?.[1]?.toUpperCase() ?? null;
  if (letter !== 'A' && letter !== 'B' && letter !== 'TIE') return unclear;
  const reasonText = (reason || 'No reason given.').slice(0, 300);
  if (letter === 'TIE') return { winner: 'tie', reason: reasonText };
  const firstIsCandidate = swap;
  const candidateWon = (letter === 'A') === firstIsCandidate;
  return { winner: candidateWon ? 'candidate' : 'baseline', reason: reasonText };
}

/* ------------------------------------------------------------------ */
/* What a replay run changes in the prompt                             */
/* ------------------------------------------------------------------ */

/**
 * Carried on a Dry Run that is part of a replay (`StartRunInput.replay` in the
 * orchestrator). Applied to the system prompt of that one run's session and
 * nowhere else: no skill, version or memory row is written. Present on both
 * runs of a pair -- the baseline carries the skill as it was then -- so both
 * are ledgered as `replay` side calls and neither records memory use.
 */
export interface ReplayOverride {
  /** Skill id → the body this run sees instead of the stored one. Added if the bot does not have it. */
  skillBodies?: Record<string, string>;
  /** One candidate memory line, in "What you have learned" (or workspace knowledge for that scope). */
  memory?: { scope: string; text: string } | null;
}

/** The bot's and workspace's memory text with a candidate line added. */
export function withReplayMemory(
  texts: { profileMd: string; knowledgeMd: string },
  memory: ReplayOverride['memory'],
): { profileMd: string; knowledgeMd: string } {
  const line = memory?.text.trim().replace(/\s+/g, ' ');
  if (!line) return texts;
  const add = (md: string) => (md.trim() ? `${md.trimEnd()}\n- ${line}` : `- ${line}`);
  return memory!.scope === 'workspace'
    ? { ...texts, knowledgeMd: add(texts.knowledgeMd) }
    : { ...texts, profileMd: add(texts.profileMd) };
}

/* ------------------------------------------------------------------ */
/* A suggested skill edit (the join with step 2)                        */
/* ------------------------------------------------------------------ */

/**
 * Apply a `skill_edit` improvement to a SKILL.md body: a minimal, line-level
 * edit, never a rewrite. `before` is one whole line of the body (compared
 * trimmed) that `after` replaces; null adds `after` as a new last line. Null
 * when `before` is not there exactly once -- the skill changed since the
 * suggestion was made, and guessing where it went would be a rewrite.
 */
export function applySkillEdit(body: string, before: string | null, after: string): string | null {
  const line = after.trim();
  if (!line) return null;
  if (before === null || !before.trim()) {
    const trimmed = body.replace(/\s+$/, '');
    return trimmed ? `${trimmed}\n${line}` : line;
  }
  const lines = body.split('\n');
  const at = lines.flatMap((l, i) => (l.trim() === before.trim() ? [i] : []));
  if (at.length !== 1) return null;
  const indent = /^\s*/.exec(lines[at[0]!]!)?.[0] ?? '';
  lines[at[0]!] = `${indent}${line}`;
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Markers on the scorecard (the join)                                  */
/* ------------------------------------------------------------------ */

/** A change worth seeing on a bot's Learning trend lines: a kept improvement, or a new skill version. */
export interface ScoreMark {
  /** ISO time it took effect. */
  at: string;
  kind: 'improvement' | 'skill';
  /** The tooltip, naming the change. */
  label: string;
}

/**
 * Which weekly point each mark falls in: the last week starting on or before
 * the mark's day. Marks before the first week are left out. `weekStarts` are
 * the trend's `from` days (YYYY-MM-DD), oldest first; `dayOf` turns a mark's
 * time into a local day the same way the scorecard does.
 */
export function marksByWeek(
  weekStarts: readonly string[],
  marks: readonly ScoreMark[],
  dayOf: (iso: string) => string,
): Map<number, ScoreMark[]> {
  const out = new Map<number, ScoreMark[]>();
  for (const m of marks) {
    const day = dayOf(m.at);
    let at = -1;
    weekStarts.forEach((from, i) => {
      if (from <= day) at = i;
    });
    if (at < 0) continue;
    out.set(at, [...(out.get(at) ?? []), m]);
  }
  return out;
}
