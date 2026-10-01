/**
 * A bot looking after its own routines: list them, change one, delete one.
 *
 * `save_routine` (localTools.ts) already makes one. Before these, a bot could
 * make a routine and then never see it again -- a person who said "move my
 * morning sweep to 7" or "stop that Friday report" had to go and find the
 * screen themselves.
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

import type { Id, LocalToolSpec, Routine } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { removeRoutine, updateRoutine, type RoutinePatch } from './routineService.js';
import { assertValidCron } from './routines.js';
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
  function patchOf(a: Record<string, unknown>): RoutinePatch {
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
    if (Object.keys(patch).length === 0) {
      throw new RoutineToolError('Say what to change: new_name, instruction, cron or enabled.');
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
          })),
        };
      },
    },

    {
      name: 'update_routine',
      description:
        'Change one of your routines: its name, its instruction, its schedule (a 5-field cron in its own time zone, or "" ' +
        'for only when asked) or whether it is on. Only what you name changes. Always asks the person.',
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
        },
        required: ['routine'],
      },
      targetFor: (args) => `update_routine:${str(obj(args).routine).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        if (a.enabled === false && Object.keys(a).length <= 2) return `Pause the routine ${str(a.routine)}`;
        if (a.enabled === true && Object.keys(a).length <= 2) return `Turn on the routine ${str(a.routine)}`;
        return `Change the routine ${str(a.routine)}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const r = mine(a.routine);
        const p = patchOf(a);
        const lines = [r.name, ''];
        if (p.name !== undefined) lines.push(`Name: ${r.name} → ${p.name}`);
        if (p.scheduleCron !== undefined) lines.push(`Schedule: ${scheduleWords(r)} → ${scheduleWords({ scheduleCron: p.scheduleCron, timezone: r.timezone ?? null })}`);
        if (p.enabled !== undefined) lines.push(`On: ${r.enabled ? 'yes' : 'no'} → ${p.enabled ? 'yes' : 'no'}`);
        if (p.instructionMd !== undefined) lines.push('', 'Instruction, before:', r.instructionMd, '', 'Instruction, after:', p.instructionMd);
        return redact(lines.join('\n'));
      },
      handler: async (args) => {
        const a = obj(args);
        const r = mine(a.routine);
        const after = updateRoutine({ store, bus }, r.id, patchOf(a));
        return { ok: true, routine: after.name, schedule: scheduleWords(after), on: after.enabled, nextRun: after.nextRunAt };
      },
    },

    {
      name: 'delete_routine',
      description: 'Delete one of your routines. It cannot be undone. Always asks the person; only when they asked for it.',
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: { routine: { type: 'string', description: 'The routine, by name or id.' } },
        required: ['routine'],
      },
      targetFor: (args) => `delete_routine:${str(obj(args).routine).trim().toLowerCase()}`,
      intentionFor: (args) => `Delete the routine ${str(obj(args).routine)}`,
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
