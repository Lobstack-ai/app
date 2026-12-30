/**
 * `run_routine`: run one of this bot's own routines now, the Routines screen's
 * "Run now" from the bot's side.
 *
 * Kept apart from routineTools.ts (list, change, delete), which the
 * automations work owns: this one only STARTS what already exists, through the
 * same `Scheduler.run` the button calls, so the routine runs exactly as it
 * would by hand -- in its own thread, as its bot, held to its own tool list.
 *
 * WHERE IT IS REFUSED, AND WHY
 *
 *  - Only the bot's own routines: a routine is a prompt another bot is given,
 *    and starting someone else's is a lateral path (routineTools.ts).
 *  - Only with a person watching. Started from a run nobody watches it would
 *    be a scheduled run starting more runs.
 *  - Never from inside a routine's or a trigger's run. A routine whose
 *    instruction says "run the morning sweep" would otherwise start itself in
 *    a fresh thread each time -- a new thread gets a fresh rate window, so
 *    nothing else would stop it.
 *
 * Starting a run spends the person's money, so it is an ordinary write: asked
 * about on "ask on write", keyed per routine.
 */

import { historyLink, type Id, type LocalToolSpec, type Routine } from '@harness/core';
import type { Store } from '@harness/store';

export interface RunRoutineContext {
  store: Store;
  botId: Id;
  /** The run making the call. Read at call time. */
  runId: () => Id;
  unattended: () => boolean;
  /** Scheduler.run, attended, as the person who started this run. */
  run: (routineId: Id) => Promise<{ runId: Id }>;
}

export const RUN_ROUTINE_TOOLS = ['run_routine'] as const;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

class RunRoutineError extends Error {}

export function buildRunRoutineTool(ctx: RunRoutineContext): LocalToolSpec[] {
  const { store } = ctx;

  function mine(key: unknown): Routine {
    const k = str(key).trim();
    if (!k) throw new RunRoutineError('Say which routine, by name or id. list_routines shows yours.');
    const own = store.routines.listByBot(ctx.botId);
    const byId = own.find((r) => r.id === k);
    if (byId) return byId;
    const named = own.filter((r) => r.name.toLowerCase() === k.toLowerCase());
    if (named.length === 1) return named[0]!;
    if (named.length > 1) throw new RunRoutineError(`You have ${named.length} routines called "${k}". Use its id from list_routines.`);
    throw new RunRoutineError(`You have no routine called "${k}". list_routines shows yours.`);
  }

  function refusal(): string | null {
    if (ctx.unattended()) return 'A routine can only be started now while a person is here. It will run on its own schedule.';
    const run = store.runs.get(ctx.runId());
    if (run?.routineId || run?.initiator === 'event') {
      return 'A routine or a trigger cannot start a routine. Do the work in this run, or say what should run next.';
    }
    return null;
  }

  return [
    {
      name: 'run_routine',
      description:
        'Run one of your own routines now, as "Run now" in Schedules does: in its own thread, as you, with its own ' +
        'instruction and tools. Its results land in that thread, not here. Only when the person asks.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: { routine: { type: 'string', description: 'The routine, by name or id.' } },
        required: ['routine'],
      },
      targetFor: (args) => `run_routine:${str(obj(args).routine).trim().toLowerCase()}`,
      intentionFor: (args) => `Run the schedule ${str(obj(args).routine)} now`,
      detailFor: (args) => {
        const why = refusal();
        if (why) throw new RunRoutineError(why);
        const r = mine(obj(args).routine);
        return `${r.name}\n\n${r.instructionMd}`;
      },
      handler: async (args) => {
        const why = refusal();
        if (why) return { ok: false, error: why };
        const r = mine(obj(args).routine);
        const { runId } = await ctx.run(r.id);
        const threadId = store.runs.get(runId)?.threadId;
        return {
          ok: true,
          started: r.name,
          ...(threadId ? { link: historyLink(threadId, null) } : {}),
          note: 'It is running in its own thread. Say so, with the link; do not wait for it.',
        };
      },
    },
  ];
}
