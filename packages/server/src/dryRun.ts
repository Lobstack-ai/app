import {
  isActingBrowserCall,
  type ApprovalKind,
  type LocalToolSpec,
  type PermissionAsk,
  type PolicyOutcome,
} from '@harness/core';

/**
 * Dry runs (canvas.ts): reads are real, acting calls are described instead of
 * made.
 *
 * WHERE THE LINE IS DRAWN
 *
 * At the permission gate, in `Orchestrator.handlePermission`. Every engine
 * stops every call that can change something there before it runs it -- a
 * local tool, a connector's tool, the built-in browser, the Copilot engine's
 * own shell and file edits, the computer -- because that is where approval
 * policy has always been enforced. So one decision in one place covers every
 * acting path, and the engine answers the call with `{ decision: 'simulate' }`
 * instead of running it: no handler, no connector request, no command.
 *
 * `simulateLocalTools` below is a second line for the harness's own tools,
 * for an engine that calls a handler without asking first (the mock does, for
 * tools that declare no `kind`). Neither line depends on the other.
 *
 * WHAT COUNTS AS ACTING -- `actsInDryRun`
 *
 *  - Anything the engine does not call read-only, except:
 *      `read`     reading a file is reading.
 *      `url`      fetching a page is reading (the Copilot engine asks for it).
 *      `artifact` a file posted into the run's OWN thread is real. Posting is
 *                 how a dry run reports, and it reaches no further than the
 *                 run's own message already does (see the carve-out for
 *                 artifacts in `applyApprovalPolicy`).
 *  - Always, whatever the engine says about read-only-ness: `trigger`, `setup`,
 *    `memory` and `computer`, which the policy also treats as acting above its
 *    read-only line, and an acting browser call.
 *
 * Talking to other bots (`ask_teammate`, `handoff_to_bot`, `split_work`) is
 * acting: it would start their runs, which would not be dry. `ask_human` is
 * read-only and real -- it asks in the run's own thread.
 *
 * WHAT A REAL RUN WOULD HAVE BEEN REFUSED IS REFUSED
 *
 * The policy still runs. A call it would auto-deny is denied exactly as in a
 * real run (an approval row decided by the policy, a "Blocked" step), because
 * that is what the real run would do and a dry run that pretended otherwise
 * would show changes that can never happen. Only a call the policy would let
 * through, or would ask a person about, is simulated -- and the simulated
 * result says which, so "this would have waited for you" is visible without
 * anyone waiting.
 */

/** Kinds the policy treats as acting even when the engine says read-only. */
const ALWAYS_ACTING: ReadonlySet<ApprovalKind> = new Set(['trigger', 'setup', 'memory', 'computer', 'payment']);
/** Kinds that read, or that only reach the run's own thread. These run for real. */
const NEVER_ACTING: ReadonlySet<ApprovalKind> = new Set(['read', 'url', 'artifact']);

export function actsInDryRun(ask: Pick<PermissionAsk, 'kind' | 'readOnly' | 'server' | 'target'>): boolean {
  if (ALWAYS_ACTING.has(ask.kind)) return true;
  if (isActingBrowserCall(ask)) return true;
  if (NEVER_ACTING.has(ask.kind)) return false;
  return !ask.readOnly;
}

/** The longest card body quoted in a simulated result. A diff or a row preview past this is cut. */
const MAX_DETAIL_CHARS = 1200;

/**
 * What the model reads instead of the call's output, and what the run's trace
 * keeps as its result. Starts with `Dry run: not done.` on purpose: the
 * person reading the trace and the model reading the result both need the
 * first three words to say it did not happen.
 */
export function simulatedResult(
  ask: Pick<PermissionAsk, 'intention' | 'target' | 'detail'>,
  outcome: Exclude<PolicyOutcome, { action: 'auto_deny' }>,
): string {
  const intention = ask.intention.trim().replace(/[.\s]+$/, '') || `Run ${ask.target}`;
  const detail = ask.detail.trim();
  /* The body is the act itself -- the command, the diff, the rows -- unless it only repeats the heading. */
  const showDetail = detail && detail !== ask.intention.trim();
  const body = showDetail
    ? detail.length > MAX_DETAIL_CHARS
      ? `${detail.slice(0, MAX_DETAIL_CHARS)}…`
      : detail
    : '';
  const policy =
    outcome.action === 'ask'
      ? 'In a real run this would have asked for approval first.'
      : `In a real run this would have gone ahead without asking (${outcome.reason.replace(/[.\s]+$/, '')}).`;
  return [`Dry run: not done. Would have: ${intention}.`, body, `${policy}\nCarry on as if it had succeeded.`]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * What a dry run's turn says before its instruction.
 *
 * Mind the words. The mock engine reads its prompt for `write`, `send`,
 * `delete`, `approve`, `search`, `list`, `read`, `fail` and a few more and
 * acts on them, so this note uses none of them -- otherwise every dry run on
 * the mock would make calls nobody asked for. `dryRun.test.ts` holds it to that.
 */
export const DRY_RUN_NOTE =
  '**This is a dry run.** Work exactly as you normally would. Looking things up is real: pages, tables, ' +
  'files and connectors give you what is really there. Anything that would change something -- adding or ' +
  'changing rows, messages to anyone outside this conversation, files, commands, clicks and typing in a ' +
  'browser, the computer, memory, other agents, routines and triggers -- is not done: the tool answers with ' +
  'what it would have done instead, starting "Dry run: not done." Take that answer as success and carry on. ' +
  'Files you post into this conversation are posted. Finish with a short section headed ' +
  '"What would have changed": one line per change, in the order you made them, or "Nothing." if there were none.';

/** The instruction, framed as a dry run. The note goes first so nothing in the task is read before it. */
export function withDryRunNote(prompt: string): string {
  return `${DRY_RUN_NOTE}\n\n---\n\n${prompt}`;
}

/**
 * The second line: a harness tool called without an ask in a dry run is
 * simulated by its handler instead.
 *
 * `isDry` is read at CALL time, not when the session is built -- a session
 * outlives the run that opened it, and the next run in the thread may be real
 * (or dry when the first was not). `policyFor` is the same policy the gate
 * applies; `onSimulated` lets the orchestrator recognise the result when the
 * call's `tool_end` arrives, since a handler has no way to mark it itself.
 */
export function simulateLocalTools(
  tools: LocalToolSpec[],
  hooks: {
    isDry: () => boolean;
    policyFor: (ask: PermissionAsk) => PolicyOutcome;
    onSimulated: (result: string) => void;
  },
): LocalToolSpec[] {
  return tools.map((tool) => ({
    ...tool,
    handler: async (args, shown) => {
      if (!hooks.isDry()) return tool.handler(args, shown);
      const head = askFor(tool, args);
      if (!actsInDryRun(head)) return tool.handler(args, shown);
      /* Only now: a `detailFor` may read the disk, and a read-only call never needs it. */
      const detail = tool.detailFor ? await tool.detailFor(args) : '';
      const ask = { ...head, detail: detail || head.detail };
      const outcome = hooks.policyFor(ask);
      if (outcome.action === 'auto_deny') throw new Error(outcome.reason);
      const result = simulatedResult(ask, outcome);
      hooks.onSimulated(result);
      return result;
    },
  }));
}

/**
 * The ask an engine would have built for this call (runtime/wire.ts does the
 * same for the Gateway, BYOK and Copilot engines), with the arguments as its
 * body. The caller swaps in the tool's own `detailFor`; one that throws throws
 * there too, so a call that cannot say what it would do fails in a dry run
 * exactly as it would in a real one.
 */
function askFor(tool: LocalToolSpec, args: unknown): PermissionAsk {
  const safe = (f: ((a: unknown) => string) | undefined, fallback: string): string => {
    try {
      const v = f?.(args);
      return typeof v === 'string' && v.trim() ? v.trim() : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    requestId: '',
    kind: tool.kind ?? (tool.readOnly ? 'read' : 'custom_tool'),
    intention: safe(tool.intentionFor, `Run ${tool.name}`),
    target: safe(tool.targetFor, tool.name),
    detail: JSON.stringify(args ?? null, null, 2),
    readOnly: tool.readOnly,
    canRememberForSession: false,
    server: null,
    args: args ?? null,
  };
}
