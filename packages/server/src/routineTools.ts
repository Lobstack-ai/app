/**
 * A bot looking after its own routines: make one, list them, change one,
 * delete one.
 *
 * `save_routine` makes one. Before the others, a bot could make a routine and
 * then never see it again -- a person who said "move my morning sweep to 7"
 * or "stop that Friday report" had to go and find the screen themselves.
 *
 * WORKFLOWS AND CATCH-UP (canvas.ts). `save_routine` and `update_routine`
 * take `steps` -- a routine with steps is a workflow, its steps run one after
 * another in one thread -- and `catch_up`, what to do about times missed
 * while the computer slept. What a bot may write into a step is narrower than
 * what a person may in the editor, because the step will run later with
 * nobody watching:
 *  - a step runs as the bot writing it. It may keep a step a person gave to
 *    another bot, never give one away itself: that would be one bot setting
 *    another's work, the lateral path described below.
 *  - a step's approval may ask MORE than its bot usually does, never less.
 *  - a step's tools must be among the routine's own (what the conversation it
 *    was learned from used), so a step cannot reach further than the routine.
 *
 * WHAT A BOT MAY TOUCH: its own routines, and no others. A routine's
 * instruction is a prompt another bot will be given with nobody watching, so
 * one bot rewriting another's is a lateral path this does not open.
 *
 * APPROVALS: `list_routines` is read-only and never asks. `update_routine` and
 * `delete_routine` change what runs later with nobody watching, so they are
 * approval kind `setup`: they always ask, even on "Never ask", "always allow"
 * is never offered, and a run with nobody watching cannot use them at all.
 * The change itself goes through routineService.ts, the code the Routines
 * screen uses.
 */

import {
  ProtocolError,
  CATCH_UP_POLICIES,
  isCatchUpPolicy,
  MAX_WORKFLOW_STEPS,
  tighterApproval,
  type ApprovalPolicy,
  type CatchUpPolicy,
  type Id,
  type LocalToolSpec,
  type Routine,
  type WorkflowStep,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { removeRoutine, stepsOrRefuse, updateRoutine, type RoutinePatch } from './routineService.js';
import { assertValidCron, grantedToolNames, nextRunAt, personTimeZone } from './routines.js';
import { SKIP_STEP_ALLOWLIST_NAME } from './workflows.js';
import { redact } from './vault.js';

export interface RoutineToolContext {
  store: Store;
  bus: EventBus;
  botId: Id;
}

export const ROUTINE_TOOLS = ['list_routines', 'update_routine', 'delete_routine'] as const;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

class RoutineToolError extends Error {}

function scheduleWords(r: Pick<Routine, 'scheduleCron' | 'timezone'>): string {
  return r.scheduleCron ? `${r.scheduleCron}${r.timezone ? ` (${r.timezone})` : ''}` : 'only when asked';
}

const CATCH_UP_WORDS: Record<CatchUpPolicy, string> = {
  ask: 'ask the person',
  once: 'run once on waking',
  all: 'run each missed time (up to 5)',
  skip: 'skip them',
};

/* ------------------------------------------------------------------ */
/* Steps, as a bot writes them                                          */
/* ------------------------------------------------------------------ */

/** The JSON Schema for `steps`, shared by save_routine and update_routine. */
const STEPS_SCHEMA = {
  type: 'array',
  maxItems: MAX_WORKFLOW_STEPS,
  description:
    'Optional. Makes this a workflow: steps that run one after another in one thread, each as its own run that is ' +
    'given what the steps before it produced. Leave it out for a one-step routine (the instruction is the whole of ' +
    'it). When changing a workflow, send the whole list; keep each existing step\'s id so its history follows it.',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'An existing step\'s id, from list_routines. Omit for a new step.' },
      title: { type: 'string', description: 'A few words: "Collect new issues".' },
      instruction: { type: 'string', description: 'What this step does, generalised so it works on any future run.' },
      bot: { type: 'string', description: 'Leave out: you run it. You can keep a step a person gave to another agent.' },
      tools: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional: narrow this step to these tools ("server/tool"), from the routine\'s own.',
      },
      approval: {
        type: 'string',
        enum: ['ask_always', 'ask_on_write'],
        description: 'Optional: make this step ask the person more than you usually do.',
      },
      only_if: { type: 'string', description: 'Optional: run this step only when this holds, e.g. "there are new issues".' },
      for_each: { type: 'string', description: 'Optional: do this step for each of these, e.g. "each new row of Leads".' },
    },
    required: ['instruction'],
  },
} as const;

const CATCH_UP_SCHEMA = {
  type: 'string',
  enum: [...CATCH_UP_POLICIES],
  description:
    'Optional, for a scheduled routine: what to do about times missed while the computer was asleep or the app ' +
    'closed. "ask" (the default) asks the person; "once" runs once on waking; "all" runs each missed time, up to 5, ' +
    'one after another; "skip" waits for the next time.',
} as const;

function botRef(store: Store, ref: string): { id: Id; name: string; approvalPolicy: ApprovalPolicy } | null {
  const bot = store.bots.get(ref) ?? store.bots.findByName(ref);
  return bot && !bot.archived ? bot : null;
}

/**
 * Steps from a bot's arguments, held to the rules at the top of this file and
 * then to core's `cleanSteps`. Undefined when the arguments leave them alone.
 */
function stepsFromArgs(
  store: Store,
  raw: unknown,
  ctx: { botId: Id; allowlist: readonly string[]; existing: readonly WorkflowStep[] | null },
): WorkflowStep[] | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (!Array.isArray(raw)) throw new RoutineToolError('steps must be a list of steps.');
  const self = store.bots.require(ctx.botId);
  const drafts = raw.map((item, i) => {
    const n = i + 1;
    const a = obj(item);
    const id = str(a.id).trim();
    const before = id ? ctx.existing?.find((s) => s.id === id) : undefined;

    let stepBot: Id | null = null;
    const ref = str(a.bot).trim();
    if (ref) {
      const found = botRef(store, ref);
      if (!found) throw new RoutineToolError(`Step ${n}: there is no agent called "${ref}".`);
      if (found.id !== self.id) {
        if (before?.botId !== found.id) {
          throw new RoutineToolError(
            `Step ${n}: a step you write runs as you. A person can give a step to ${found.name} in the workflow editor.`,
          );
        }
        stepBot = found.id;
      }
    }

    let approval: ApprovalPolicy | null = null;
    if (a.approval !== undefined && a.approval !== null && a.approval !== '') {
      const asked = str(a.approval) as ApprovalPolicy;
      const runner = stepBot ? store.bots.require(stepBot) : self;
      if (!['ask_always', 'ask_on_write', 'auto'].includes(asked)) {
        throw new RoutineToolError(`Step ${n}: approval is "ask_always" or "ask_on_write".`);
      }
      if (tighterApproval(runner.approvalPolicy, asked) !== asked) {
        throw new RoutineToolError(`Step ${n}: a step can ask the person more than ${runner.name} usually does, never less.`);
      }
      approval = asked;
    }

    let tools: string[] | null = null;
    if (Array.isArray(a.tools) && a.tools.length > 0) {
      tools = a.tools.map((t) => str(t).trim()).filter(Boolean);
      const outside = ctx.allowlist.length > 0 ? tools.filter((t) => t !== SKIP_STEP_ALLOWLIST_NAME && !ctx.allowlist.includes(t)) : [];
      if (outside.length > 0) {
        throw new RoutineToolError(
          `Step ${n}: ${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not among this routine's tools ` +
            `(${ctx.allowlist.join(', ')}). A step can narrow them, not add to them.`,
        );
      }
    }

    return {
      id,
      title: redact(str(a.title)),
      instructionMd: redact(str(a.instruction)),
      botId: stepBot,
      toolAllowlist: tools,
      approval,
      onlyIf: str(a.only_if) ? redact(str(a.only_if)) : null,
      forEach: str(a.for_each) ? redact(str(a.for_each)) : null,
    };
  });
  try {
    return stepsOrRefuse(store, drafts);
  } catch (err) {
    if (err instanceof ProtocolError) throw new RoutineToolError(err.message);
    throw err;
  }
}

function catchUpFromArgs(raw: unknown): CatchUpPolicy | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (!isCatchUpPolicy(raw)) throw new RoutineToolError('catch_up is one of "ask", "once", "all" or "skip".');
  return raw;
}

/** Steps as list_routines shows them, and as an approval card does. */
function stepsForBot(store: Store, steps: readonly WorkflowStep[]): Array<Record<string, unknown>> {
  return steps.map((s) => ({
    id: s.id,
    title: s.title,
    instruction: s.instructionMd,
    ...(s.botId ? { bot: store.bots.get(s.botId)?.name ?? 'a deleted agent' } : {}),
    ...(s.toolAllowlist ? { tools: s.toolAllowlist } : {}),
    ...(s.approval ? { approval: s.approval } : {}),
    ...(s.onlyIf ? { only_if: s.onlyIf } : {}),
    ...(s.forEach ? { for_each: s.forEach } : {}),
  }));
}

function stepsWords(store: Store, steps: readonly WorkflowStep[] | null | undefined): string {
  if (!steps || steps.length === 0) return 'none (one step: the instruction)';
  return steps
    .map((s, i) => {
      const extra = [
        s.botId ? `by ${store.bots.get(s.botId)?.name ?? 'a deleted agent'}` : null,
        s.onlyIf ? `only if ${s.onlyIf}` : null,
        s.forEach ? `for each ${s.forEach}` : null,
        s.approval ? `approval: ${s.approval}` : null,
        s.toolAllowlist ? `tools: ${s.toolAllowlist.join(', ')}` : null,
      ].filter(Boolean);
      return `${i + 1}. ${s.title}${extra.length ? ` (${extra.join('; ')})` : ''}\n   ${s.instructionMd.replace(/\n/g, '\n   ')}`;
    })
    .join('\n');
}

export interface SaveRoutineContext {
  store: Store;
  bus: EventBus;
  botId: Id;
  /** The conversation it is learned from: its tools become the routine's. */
  threadId: Id;
}

/**
 * `save_routine`: turn what was just done into a routine, or a workflow with
 * steps. Not `setup` kind: it is how the thing a person just asked for gets
 * kept, and an ordinary write's approval covers it, as it always has.
 */
export function buildSaveRoutineTool(ctx: SaveRoutineContext): LocalToolSpec {
  return {
    name: 'save_routine',
    description:
      'Save what you just did as a reusable routine, so it can be run again or put on a ' +
      'schedule. Only do this when the person asks you to remember a workflow. Write the ' +
      'instruction so it works on a future day with different data -- describe the procedure, ' +
      'not the specific values you happened to see today. For work in distinct stages (collect, ' +
      'then check, then report) give `steps`: each runs in turn and is given what the ones before ' +
      'it produced; a step can run "only if" something holds, or "for each" of a set of things.',
    readOnly: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short name, e.g. "Morning inbox triage".' },
        instruction: {
          type: 'string',
          description:
            'The procedure, in the imperative, generalised so it works on any future run. With steps, ' +
            'what the workflow is for, in a sentence or two.',
        },
        cron: {
          type: 'string',
          description:
            'Optional 5-field cron expression in local time, e.g. "0 8 * * 1-5" for weekdays ' +
            'at 8am. Omit for a routine that only runs when asked.',
        },
        steps: STEPS_SCHEMA,
        catch_up: CATCH_UP_SCHEMA,
      },
      required: ['name', 'instruction'],
    },
    handler: async (args) => {
      const a = obj(args);
      const name = str(a.name).trim();
      const instruction = str(a.instruction).trim();
      const cron = str(a.cron).trim() || null;
      if (!name || !instruction) {
        return { ok: false, error: 'name and instruction are both required.' };
      }

      // Validate here, not on the way to the scheduler. An unchecked cron is
      // stored, listed, shown in the UI with a schedule, reported back to the
      // user as "scheduled for weekdays at 8am" -- and never fires.
      if (cron) {
        try {
          assertValidCron(cron);
        } catch {
          return {
            ok: false,
            error:
              `"${cron}" is not a valid schedule. Use 5 fields, e.g. "0 8 * * 1-5" for ` +
              `weekdays at 8am, or omit it for a routine that only runs when asked.`,
          };
        }
      }

      // Restrict the routine to the tools this thread actually completed. A
      // routine that runs unattended must not have a wider reach than the
      // conversation it was learned from -- and in particular must not inherit
      // a call the human refused.
      const toolAllowlist = grantedToolNames(ctx.store, ctx.threadId);

      let steps: WorkflowStep[] | null | undefined;
      let catchUp: CatchUpPolicy | undefined;
      try {
        steps = stepsFromArgs(ctx.store, a.steps, { botId: ctx.botId, allowlist: toolAllowlist, existing: null });
        catchUp = catchUpFromArgs(a.catch_up);
      } catch (err) {
        if (err instanceof RoutineToolError) return { ok: false, error: err.message };
        throw err;
      }

      const created = ctx.store.routines.create({
        botId: ctx.botId,
        name: redact(name),
        instructionMd: redact(instruction),
        toolAllowlist,
        sourceThreadId: ctx.threadId,
        scheduleCron: cron,
        // A bot has no clock of its own. The person's zone, as their window
        // reported it, is what "every weekday at 9" means (#82).
        timezone: personTimeZone(),
        ...(catchUp ? { catchUp } : {}),
        ...(steps ? { steps } : {}),
      });
      // Arm it. `routines.create` always stores a null next-run time, and only
      // the scheduler's boot pass fills those in -- so a routine created after
      // boot would sit dormant until the next restart.
      const routine = cron
        ? ctx.store.routines.update(created.id, { nextRunAt: nextRunAt(cron, new Date(), created.timezone) })
        : created;

      ctx.bus.emit('routine.updated', { routine });
      return {
        ok: true,
        routineId: routine.id,
        scheduled: routine.nextRunAt ? `next run ${routine.nextRunAt}` : 'runs only when asked',
        toolAllowlist,
        ...(routine.steps ? { steps: stepsForBot(ctx.store, routine.steps) } : {}),
        catchUp: routine.catchUp ?? 'ask',
      };
    },
  };
}

export function buildRoutineTools(ctx: RoutineToolContext): LocalToolSpec[] {
  const { store, bus, botId } = ctx;

  /** One of this bot's own routines, by id or by name, or a refusal it can read. */
  function mine(key: unknown): Routine {
    const k = str(key).trim();
    if (!k) throw new RoutineToolError('Say which routine, by name.');
    const own = store.routines.listByBot(botId);
    const found = own.find((r) => r.id === k) ?? own.filter((r) => r.name.toLowerCase() === k.toLowerCase());
    if (Array.isArray(found)) {
      if (found.length === 1) return found[0]!;
      if (found.length > 1) throw new RoutineToolError(`You have ${found.length} routines called "${k}". Use its id from list_routines.`);
      throw new RoutineToolError(`You have no routine called "${k}". list_routines shows yours.`);
    }
    return found;
  }

  /** The patch the arguments ask for, checked before anyone is asked to approve it. */
  function patchOf(a: Record<string, unknown>, r: Routine): RoutinePatch {
    const patch: RoutinePatch = {};
    if (str(a.new_name).trim()) patch.name = redact(str(a.new_name).trim());
    if (str(a.instruction).trim()) patch.instructionMd = redact(str(a.instruction).trim());
    if (a.cron !== undefined) {
      const cron = str(a.cron).trim();
      if (cron) {
        try {
          assertValidCron(cron);
        } catch {
          throw new RoutineToolError(`"${cron}" is not a valid schedule. Use 5 fields, e.g. "0 8 * * 1-5", or "" for only when asked.`);
        }
      }
      patch.scheduleCron = cron || null;
    }
    if (typeof a.enabled === 'boolean') patch.enabled = a.enabled;
    const steps = stepsFromArgs(store, a.steps, { botId, allowlist: r.toolAllowlist, existing: r.steps ?? null });
    if (steps !== undefined) patch.steps = steps;
    const catchUp = catchUpFromArgs(a.catch_up);
    if (catchUp) patch.catchUp = catchUp;
    if (Object.keys(patch).length === 0) {
      throw new RoutineToolError('Say what to change: new_name, instruction, cron, enabled, steps or catch_up.');
    }
    return patch;
  }

  return [
    {
      name: 'list_routines',
      description:
        'List your own routines: work you run on a schedule or when asked. Shows each one\'s name, id, schedule, ' +
        'whether it is on, when it last and next runs, and its instruction.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        const own = store.routines.listByBot(botId);
        if (own.length === 0) return { routines: [], note: 'You have no routines. save_routine makes one.' };
        return {
          routines: own.map((r) => ({
            id: r.id,
            name: r.name,
            schedule: scheduleWords(r),
            on: r.enabled,
            lastRun: r.lastRunAt,
            nextRun: r.nextRunAt,
            instruction: r.instructionMd,
            catch_up: r.catchUp ?? 'ask',
            ...(r.steps?.length ? { steps: stepsForBot(store, r.steps) } : {}),
          })),
        };
      },
    },

    {
      name: 'update_routine',
      description:
        'Change one of your routines: its name, its instruction, its schedule (a 5-field cron in its own time zone, or "" ' +
        'for only when asked), whether it is on, its steps (send the whole list, keeping each step\'s id; [] makes it one ' +
        'step again) or what it does about missed times. Only what you name changes. Always asks the person.',
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: {
          routine: { type: 'string', description: 'The routine, by name or id.' },
          new_name: { type: 'string' },
          instruction: { type: 'string', description: 'The whole new instruction, generalised so it works on any future run.' },
          cron: { type: 'string', description: 'e.g. "30 7 * * 1-5" for weekdays at 7:30; "" for only when asked.' },
          enabled: { type: 'boolean', description: 'true to turn it on, false to pause it.' },
          steps: STEPS_SCHEMA,
          catch_up: CATCH_UP_SCHEMA,
        },
        required: ['routine'],
      },
      targetFor: (args) => `update_routine:${str(obj(args).routine).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        if (a.enabled === false && Object.keys(a).length <= 2) return `Pause the schedule ${str(a.routine)}`;
        if (a.enabled === true && Object.keys(a).length <= 2) return `Turn on the schedule ${str(a.routine)}`;
        return `Change the schedule ${str(a.routine)}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const r = mine(a.routine);
        const p = patchOf(a, r);
        const lines = [r.name, ''];
        if (p.name !== undefined) lines.push(`Name: ${r.name} → ${p.name}`);
        if (p.scheduleCron !== undefined) lines.push(`Schedule: ${scheduleWords(r)} → ${scheduleWords({ scheduleCron: p.scheduleCron, timezone: r.timezone ?? null })}`);
        if (p.enabled !== undefined) lines.push(`On: ${r.enabled ? 'yes' : 'no'} → ${p.enabled ? 'yes' : 'no'}`);
        if (p.catchUp !== undefined) lines.push(`Missed times: ${CATCH_UP_WORDS[r.catchUp ?? 'ask']} → ${CATCH_UP_WORDS[p.catchUp]}`);
        if (p.steps !== undefined) lines.push('', 'Steps, before:', stepsWords(store, r.steps), '', 'Steps, after:', stepsWords(store, p.steps));
        if (p.instructionMd !== undefined) lines.push('', 'Instruction, before:', r.instructionMd, '', 'Instruction, after:', p.instructionMd);
        return redact(lines.join('\n'));
      },
      handler: async (args) => {
        const a = obj(args);
        const r = mine(a.routine);
        const after = updateRoutine({ store, bus }, r.id, patchOf(a, r));
        return {
          ok: true,
          routine: after.name,
          schedule: scheduleWords(after),
          on: after.enabled,
          nextRun: after.nextRunAt,
          catch_up: after.catchUp ?? 'ask',
          ...(after.steps?.length ? { steps: stepsForBot(store, after.steps) } : {}),
        };
      },
    },

    {
      name: 'delete_routine',
      description: 'Delete one of your routines. It cannot be undone. Always asks the person; only when they asked for it.',
      readOnly: false,
      irreversible: true,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: { routine: { type: 'string', description: 'The routine, by name or id.' } },
        required: ['routine'],
      },
      targetFor: (args) => `delete_routine:${str(obj(args).routine).trim().toLowerCase()}`,
      intentionFor: (args) => `Delete the schedule ${str(obj(args).routine)}`,
      detailFor: (args) => {
        const r = mine(obj(args).routine);
        return redact(`${r.name}\nSchedule: ${scheduleWords(r)} · ${r.enabled ? 'on' : 'off'}\n\n${r.instructionMd}\n\nThis cannot be undone.`);
      },
      handler: async (args) => {
        const r = mine(obj(args).routine);
        removeRoutine({ store, bus }, r.id);
        return { ok: true, deleted: r.name };
      },
    },
  ];
}
