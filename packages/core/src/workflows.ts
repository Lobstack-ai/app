/**
 * Workflows: the rules a routine's steps are held to, and what a step's bot is
 * told. The shapes are in canvas.ts; the runner is server/src/workflows.ts.
 *
 * One function cleans steps for every way they arrive -- the editor
 * (`routine.create`, `routine.update`), a bot (`save_routine`,
 * `update_routine`) and a job's plan (`workflow.fromJob`) -- so the three
 * cannot disagree about what a usable step is.
 */

import type { ApprovalPolicy, Id } from './domain.js';
import { MAX_WORKFLOW_STEPS, type CatchUpPolicy, type WorkflowStep } from './canvas.js';

export const CATCH_UP_POLICIES: readonly CatchUpPolicy[] = ['ask', 'once', 'all', 'skip'];

/**
 * The most missed times 'all' runs. A week of an hourly routine is 168 runs
 * with nobody watching, which is the burst the miss record exists to prevent;
 * five is enough for "the three mornings I was away" and no more.
 */
export const CATCH_UP_ALL_CAP = 5;

export const MAX_STEP_TITLE = 120;
export const MAX_STEP_INSTRUCTION = 8_000;
/** "Only if" and "for each": a sentence, not a second instruction. */
export const MAX_STEP_CONDITION = 500;
export const MAX_STEP_TOOLS = 100;

/** The local tool a step's bot calls when its "only if" does not hold. */
export const SKIP_STEP_TOOL = 'skip_step';

const APPROVALS: readonly ApprovalPolicy[] = ['ask_always', 'ask_on_write', 'auto'];
const STEP_ID = /^[A-Za-z0-9_-]{1,40}$/;
/** `server/tool`, as recorded tool calls and routine allowlists spell it. */
/** Longest server part of a `server/tool` name. */
export const MAX_TOOL_SERVER_CHARS = 80;
/** Longest tool part of a `server/tool` name. */
export const MAX_TOOL_PART_CHARS = 120;
/** Longest `server/tool` name: server, slash, tool. */
export const MAX_TOOL_NAME_CHARS = MAX_TOOL_SERVER_CHARS + 1 + MAX_TOOL_PART_CHARS;
const TOOL_NAME = new RegExp(`^[^\\s/]{1,${MAX_TOOL_SERVER_CHARS}}\\/[^\\s]{1,${MAX_TOOL_PART_CHARS}}$`);

/** A step that cannot be used, said so a person (or a bot) can fix it. */
export class WorkflowStepError extends Error {}

export function isCatchUpPolicy(v: unknown): v is CatchUpPolicy {
  return typeof v === 'string' && (CATCH_UP_POLICIES as readonly string[]).includes(v);
}

export function cleanCatchUp(v: unknown): CatchUpPolicy {
  if (!isCatchUpPolicy(v)) {
    throw new WorkflowStepError(`"${String(v)}" is not a catch-up choice. Use ask, once, all or skip.`);
  }
  return v;
}

/** A routine with steps is a workflow; one without is one step, as it always was. */
export function isWorkflow(r: { steps?: readonly WorkflowStep[] | null }): boolean {
  return Array.isArray(r.steps) && r.steps.length > 0;
}

/** The first line of some text, in plain words: no heading marks, one line, capped. */
export function firstLineOf(text: string | null | undefined, max = 200): string {
  const line = (text ?? '').split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  const plain = line.replace(/^[#*>\s-]+/, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
  return plain.length <= max ? plain : `${plain.slice(0, max - 1)}…`;
}

function oneLine(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function optionalLine(v: unknown, max: number, what: string, n: number): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new WorkflowStepError(`Step ${n}: "${what}" must be a sentence or empty.`);
  const s = v.replace(/\s+/g, ' ').trim();
  if (s.length > max) throw new WorkflowStepError(`Step ${n}: "${what}" is too long. Keep it to one sentence.`);
  return s || null;
}

function freshStepId(): string {
  return `st_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/**
 * Steps as they will be stored, or a refusal in words.
 *
 * - Ids are kept exactly as given (a run's state and a resume point are keyed
 *   on them, so an edit must not renumber them); a step with no id is given a
 *   new one; two steps with one id are refused, since a resume point would be
 *   ambiguous.
 * - Titles and instructions are trimmed and capped; a missing title is taken
 *   from the instruction's first line. An empty instruction is refused.
 * - A step's bot must exist and not be archived. Its approval is one of the
 *   three policies or null. Its tools are `server/tool` names.
 * - Null, undefined and [] all mean "no steps": a one-step routine.
 */
export function cleanSteps(
  raw: unknown,
  opts: { botUsable: (botId: Id) => boolean; newId?: () => string },
): WorkflowStep[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) throw new WorkflowStepError('Steps must be a list.');
  if (raw.length === 0) return null;
  if (raw.length > MAX_WORKFLOW_STEPS) {
    throw new WorkflowStepError(`A workflow has at most ${MAX_WORKFLOW_STEPS} steps; this one has ${raw.length}.`);
  }
  const newId = opts.newId ?? freshStepId;
  const seen = new Set<string>();
  return raw.map((item, i): WorkflowStep => {
    const n = i + 1;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new WorkflowStepError(`Step ${n} is not a step.`);
    const s = item as Record<string, unknown>;

    let id = typeof s.id === 'string' ? s.id.trim() : '';
    if (!id) id = newId();
    if (!STEP_ID.test(id)) throw new WorkflowStepError(`Step ${n} has an id that cannot be used: letters, digits, - and _ only.`);
    if (seen.has(id)) throw new WorkflowStepError(`Two steps share the id "${id}". Each step needs its own.`);
    seen.add(id);

    const instructionMd = typeof s.instructionMd === 'string' ? s.instructionMd.trim() : '';
    if (!instructionMd) throw new WorkflowStepError(`Step ${n} needs an instruction: what should the agent do?`);
    if (instructionMd.length > MAX_STEP_INSTRUCTION) {
      throw new WorkflowStepError(`Step ${n}'s instruction is too long (${instructionMd.length} characters; at most ${MAX_STEP_INSTRUCTION}).`);
    }
    const title = oneLine(s.title, MAX_STEP_TITLE) || firstLineOf(instructionMd, 60);

    let botId: Id | null = null;
    if (s.botId !== null && s.botId !== undefined && s.botId !== '') {
      if (typeof s.botId !== 'string' || !opts.botUsable(s.botId)) {
        throw new WorkflowStepError(`Step ${n} names an agent that does not exist.`);
      }
      botId = s.botId;
    }

    let approval: ApprovalPolicy | null = null;
    if (s.approval !== null && s.approval !== undefined) {
      if (!APPROVALS.includes(s.approval as ApprovalPolicy)) {
        throw new WorkflowStepError(`Step ${n}: "${String(s.approval)}" is not an approval setting. Use ask_always, ask_on_write, auto, or leave it to the agent.`);
      }
      approval = s.approval as ApprovalPolicy;
    }

    let toolAllowlist: string[] | null = null;
    if (s.toolAllowlist !== null && s.toolAllowlist !== undefined) {
      if (!Array.isArray(s.toolAllowlist)) throw new WorkflowStepError(`Step ${n}: tools must be a list of names.`);
      const names = [...new Set(s.toolAllowlist.map((t) => (typeof t === 'string' ? t.trim() : '')))];
      const bad = names.find((t) => !TOOL_NAME.test(t));
      if (bad !== undefined) {
        throw new WorkflowStepError(`Step ${n}: "${bad}" is not a tool name. Tools are written server/tool, e.g. "github/list_issues".`);
      }
      if (names.length > MAX_STEP_TOOLS) throw new WorkflowStepError(`Step ${n} names more than ${MAX_STEP_TOOLS} tools.`);
      // An empty list would mean "no restriction" further down, which is the
      // opposite of what an emptied picker looks like. Null says it plainly.
      toolAllowlist = names.length > 0 ? names : null;
    }

    return {
      id,
      title,
      instructionMd,
      botId,
      toolAllowlist,
      approval,
      onlyIf: optionalLine(s.onlyIf, MAX_STEP_CONDITION, 'only if', n),
      forEach: optionalLine(s.forEach, MAX_STEP_CONDITION, 'for each', n),
    };
  });
}

/** What one earlier step produced, as the next step's bot is shown it. */
export interface EarlierStep {
  title: string;
  status: 'done' | 'skipped';
  /** Its final message, or why it was skipped. */
  output: string;
}

/** How much of each earlier step's message the next one is given, and of all of them. */
export const EARLIER_OUTPUT_CHARS = 1_500;
export const EARLIER_TOTAL_CHARS = 6_000;

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}… [cut]`;
}

/**
 * What a step's bot is told.
 *
 * Words matter twice here. The bot reads it, so it says plainly what is this
 * step and what is not; and the mock engine reads it too, acting on a handful
 * of words (see runtime/src/mock.ts), so the frame around the step's own
 * instruction is written without any of them -- a test's step does exactly
 * what its instruction says and nothing the frame happened to mention.
 */
export function stepPrompt(input: {
  workflowName: string;
  index: number;
  total: number;
  step: Pick<WorkflowStep, 'title' | 'instructionMd' | 'onlyIf' | 'forEach'>;
  earlier: readonly EarlierStep[];
}): string {
  const { step } = input;
  const parts: string[] = [
    `Workflow "${input.workflowName}", step ${input.index + 1} of ${input.total}: ${step.title}`,
    '',
    step.instructionMd.trim(),
  ];

  if (input.earlier.length > 0) {
    let budget = EARLIER_TOTAL_CHARS;
    const lines: string[] = [];
    // Newest last, and the newest are the ones kept when the total runs out:
    // the step just before is the one this step most likely builds on.
    for (let i = input.earlier.length - 1; i >= 0; i -= 1) {
      const e = input.earlier[i]!;
      const body = e.status === 'skipped' ? `(skipped: ${e.output.trim() || 'its condition did not hold'})` : clip(e.output, EARLIER_OUTPUT_CHARS) || '(it posted nothing)';
      if (budget - body.length < 0 && lines.length > 0) {
        lines.unshift(`${i + 1}. ${e.title}: (left out for length)`);
        continue;
      }
      budget -= body.length;
      lines.unshift(`${i + 1}. ${e.title}\n${body}`);
    }
    parts.push('', 'What the steps before this one produced:', '', lines.join('\n\n'));
  }

  if (step.onlyIf) {
    parts.push(
      '',
      `Only if: ${step.onlyIf}`,
      `Check this first, from what came before and anything you need to look up. If it does not hold, call ${SKIP_STEP_TOOL} with one line on why, and stop there. If it holds, carry on with the step.`,
    );
  }

  if (step.forEach) {
    parts.push(
      '',
      `For each: ${step.forEach}`,
      'Work through every item in this one run, one after another. End with a short report that names each item and what happened to it.',
    );
  }

  parts.push(
    '',
    'Do this step only; the other steps run on their own. End with a short account of what this step produced, because the next step is given it.',
  );
  return parts.join('\n');
}

/**
 * A trigger event's outcome in words, for its history (A2). The same words
 * the Triggers screen uses, so a refusal reads the same in both places.
 */
export const TRIGGER_OUTCOME_WORDS: Readonly<Record<string, string>> = {
  ran: 'Started a run',
  unmatched: 'Not the kind this one listens for',
  duplicate: 'A repeat of one already handled',
  signature: 'Signature did not match',
  malformed: 'Body was not readable',
  rate: 'Too many, too fast',
  daily: 'Over the daily limit',
  paused: 'The agent could not run',
  disabled: 'This event is off',
  filtered: 'Did not pass the filter',
  error: 'Could not check',
  baseline: 'First look',
};
