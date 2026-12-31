import type { Artifact, Step, ToolCall } from '@harness/core';
import { fileKind, type FileKind } from '../views/libraryKinds.js';
import { plainStepTitle } from './receiptPage.js';
import { isEchoOfOurTool } from './outsideSteps.js';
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

/** The most words the fold says before " · N steps". */
export const FOLD_WORDS = 8;

/* Bookkeeping a person would not call a step of the job: a plan's notes, waiting on teammates, sharing out the work. */
const TRIVIAL = new Set(['update_brief', 'jobs_wait', 'split_work', 'list_library_files']);

/** What a file the agent made says it did: "Made a spreadsheet", "Wrote a document". */
const MADE: Record<FileKind, string> = {
  spreadsheet: 'Made a spreadsheet',
  document: 'Wrote a document',
  pdf: 'Made a PDF',
  image: 'Made an image',
  slides: 'Made a slide deck',
  webpage: 'Made a web page',
  app: 'Built an app',
  diagram: 'Drew a diagram',
  notebook: 'Made a notebook',
  video: 'Made a video',
  audio: 'Made a recording',
  archive: 'Made an archive',
  calendar: 'Made a calendar event',
  code: 'Wrote code',
  file: 'Made a file',
};

/**
 * A change, said as its outcome rather than as the call: a table is a
 * spreadsheet to the person who asked for one, a draft in Gmail is an email,
 * a patch is a change to the code.
 */
function outcomeOf(tool: string, title: string): string {
  const t = tool.toLowerCase();
  if (/(create|make|new)_?(table|sheet|spreadsheet)/.test(t)) return 'Made a spreadsheet';
  if (/(update|add|append|insert)_?(table|row|rows|sheet|cells?)/.test(t)) return 'Updated the spreadsheet';
  if (/draft/.test(t) && !/(get|list|read|find)/.test(t)) return 'Drafted an email';
  if (/^(apply_patch|edit_file|write_file|str_replace|create_file|multi_edit)$/.test(t)) return 'Changed the code';
  if (/document|doc$/.test(t) && /(write|create|make)/.test(t)) return 'Wrote a document';
  /* "Made an image with Higgsfield": the app is the receipt's business; the line says what was made. */
  return title.replace(/ (in|with) [A-Z][\w.]*( [A-Z][\w.]*)*$/, '');
}

/** A read said plainly: never "looked in" or "looked up". */
function plainRead(title: string): string {
  return title
    .replace(/^Looked (?:in|at|through) /, 'Checked ')
    .replace(/^Looked up /, 'Found ')
    .replace(/^Searched Web$/, 'Searched the web')
    .replace(/^Read from Web$/, 'Read a web page');
}

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

function joinPhrases(parts: readonly string[]): string {
  const said = parts.map((p, i) => (i === 0 ? p : lower(p)));
  if (said.length <= 1) return said[0] ?? '';
  return `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`;
}

/**
 * "Made a spreadsheet and checked it · 3 steps": what a person would say the
 * agent did, and how many steps it took.
 *
 * - The outcome leads: the file it made if it made one (a spreadsheet, a
 *   document), else what its first change was ("Drafted an email", "Changed
 *   the code").
 * - Reads that came before a change served it and are not said; a read after
 *   one is "checked it".
 * - With no change at all it was looking something up: "Searched the web and
 *   read 3 pages", or the plainest single read.
 * - At most FOLD_WORDS words: later things are dropped rather than cut.
 *
 * Null when it did nothing a person would call a step (a plain answer has no fold).
 */
export function foldLine(
  steps: readonly Step[],
  toolCalls: readonly ToolCall[],
  artifacts: ReadonlyArray<Pick<Artifact, 'kind' | 'mediaType' | 'name'>> = [],
): string | null {
  const byStep = new Map(toolCalls.map((c) => [c.stepId, c] as const));
  const shown = doneSteps(steps).filter((s) => !(byStep.has(s.id) && isEchoOfOurTool(byStep.get(s.id)!)));
  if (shown.length === 0) return null;
  const count = `${shown.length} ${shown.length === 1 ? 'step' : 'steps'}`;

  type Act = { write: boolean; phrase: string; tool: string };
  const acts: Act[] = [];
  for (const s of shown) {
    const call = byStep.get(s.id);
    if (call && (call.ok === false || TRIVIAL.has(call.tool))) continue;
    const title = plainStepTitle(s, call);
    const write = call ? !call.isReadOnly : false;
    acts.push({ write, tool: call?.tool ?? '', phrase: write ? outcomeOf(call?.tool ?? '', title) : plainRead(title) });
  }

  const firstWrite = acts.findIndex((a) => a.write);
  const made = artifacts[0] ? MADE[fileKind(artifacts[0])] : null;
  const parts: string[] = [];
  if (made || firstWrite >= 0) {
    const outcome = made ?? acts[firstWrite]!.phrase;
    parts.push(outcome);
    const from = firstWrite >= 0 ? firstWrite : acts.length;
    if (acts.slice(from + 1).some((a) => !a.write)) parts.push('checked it');
    for (const a of acts.slice(from + 1)) {
      /* The same change again, or one the file already says ("Updated the spreadsheet" after making it), is not news. */
      if (!a.write || a.phrase === outcome || parts.includes(a.phrase)) continue;
      if (outcome.endsWith(` ${a.phrase.split(' ').pop()}`)) continue;
      parts.push(a.phrase);
    }
  } else {
    /* Only a search of the web: "Searched Notion" is a look-up in an app, not the web. */
    const web = acts.filter((a) => /^Searched the web$/.test(a.phrase));
    const pages = acts.filter((a) => a.phrase === 'Read a web page').length;
    if (web.length > 0) {
      parts.push('Searched the web');
      if (pages > 0) parts.push(pages === 1 ? 'read a page' : `read ${pages} pages`);
    } else {
      const distinct = [...new Set(acts.map((a) => a.phrase))];
      parts.push(...distinct.slice(0, 2));
    }
  }
  if (parts.length === 0) parts.push(plainRead(plainStepTitle(shown[0]!, byStep.get(shown[0]!.id))));
  while (parts.length > 1 && words(joinPhrases(parts)) > FOLD_WORDS) parts.pop();
  return `${joinPhrases(parts)} · ${count}`;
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
  /* An outside agent's own note of a call to one of our tools: the call itself is on the list already. */
  const once = doneSteps(steps).filter((s) => !(byStep.has(s.id) && isEchoOfOurTool(byStep.get(s.id)!)));
  const out: LiveStep[] = once.map((s) => {
    const call = byStep.get(s.id);
    const failed = s.kind === 'error' || call?.ok === false;
    const waiting = s.kind === 'tool' && (!call || call.ok === null);
    return { id: s.id, title: plainRead(plainStepTitle(s, call)), state: failed ? 'failed' : waiting ? 'now' : 'done' };
  });
  /* Only the newest can be "now": an older call with no answer was left behind, not in progress. */
  for (let i = 0; i < out.length - 1; i += 1) if (out[i]!.state === 'now') out[i]!.state = 'done';
  const last = out[out.length - 1];
  if (last?.state === 'now') last.title = `${last.title.replace(/[.…]+$/, '')}…`;
  else out.push({ id: 'working', title: 'Working…', state: 'now' });
  return out;
}
