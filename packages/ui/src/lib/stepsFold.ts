import type { Step, ToolCall } from '@harness/core';
import { plainStepTitle } from './receiptPage.js';
import { receiptSteps } from './receipt.js';

/*
 * The steps under a reply, the conversation design's way (approved
 * 2026-12-15, "make it feel like Claude"): while the agent works, a short
 * list of what it has done and what it is doing; once it is done, one muted
 * line -- "Made a table and checked a table · 3 steps" -- that opens onto them.
 *
 * Pure, and the same words as the receipt (lib/receiptPage.ts), so the line
 * under a reply and the receipt page never name a step two ways.
 */

/** The steps a person would call steps: the calls, not the thinking or the writing of the reply. */
function doneSteps(steps: readonly Step[]): Step[] {
  return receiptSteps(steps)
    .filter((s) => s.kind !== 'message')
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.ordinal - b.ordinal);
}

/** "Posted a message" -> "posted a message"; a name stays as it is ("GitHub", "Q3"). */
const lower = (s: string): string => (/^[A-Z][a-z]+(?=[\s,.:;!?]|$)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** "Ledger wants to post “Monthly budget” to the Finance team.": a request, said as a sentence. */
export function askSentence(name: string, intention: string): string {
  const what = intention.trim().replace(/[.。]+$/, '');
  return `${name} wants to ${lower(what)}.`;
}

/**
 * "Made a table and checked the totals · 3 steps": the first two different
 * things it did, and how many steps there were. Null when it did nothing a
 * person would call a step (a plain answer has no fold).
 */
export function foldLine(steps: readonly Step[], toolCalls: readonly ToolCall[]): string | null {
  const shown = doneSteps(steps);
  if (shown.length === 0) return null;
  const byStep = new Map(toolCalls.map((c) => [c.stepId, c] as const));
  const titles: string[] = [];
  for (const s of shown) {
    const t = plainStepTitle(s, byStep.get(s.id));
    if (!titles.includes(t)) titles.push(t);
    if (titles.length === 2) break;
  }
  const said = titles.length === 2 ? `${titles[0]} and ${lower(titles[1]!)}` : titles[0]!;
  return `${said} · ${shown.length} ${shown.length === 1 ? 'step' : 'steps'}`;
}

export interface LiveStep {
  id: string;
  title: string;
  /** Done (a tick), the one it is on now (a dot), or one that did not work. */
  state: 'done' | 'now' | 'failed';
}

/**
 * The list while it works: every step so far, the last call still waiting
 * for its answer as the one it is on ("Checked a table…"). With every call
 * answered it is thinking about the next one, which is said as "Working…".
 */
export function liveSteps(steps: readonly Step[], toolCalls: readonly ToolCall[]): LiveStep[] {
  const byStep = new Map(toolCalls.map((c) => [c.stepId, c] as const));
  const out: LiveStep[] = doneSteps(steps).map((s) => {
    const call = byStep.get(s.id);
    const failed = s.kind === 'error' || call?.ok === false;
    const waiting = s.kind === 'tool' && (!call || call.ok === null);
    return { id: s.id, title: plainStepTitle(s, call), state: failed ? 'failed' : waiting ? 'now' : 'done' };
  });
  /* Only the newest can be "now": an older call with no answer was left behind, not in progress. */
  for (let i = 0; i < out.length - 1; i += 1) if (out[i]!.state === 'now') out[i]!.state = 'done';
  const last = out[out.length - 1];
  if (last?.state === 'now') last.title = `${last.title.replace(/[.…]+$/, '')}…`;
  else out.push({ id: 'working', title: 'Working…', state: 'now' });
  return out;
}
