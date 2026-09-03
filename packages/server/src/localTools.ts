import type { Bot, Id, LocalToolSpec } from '@harness/core';
import { nowIso } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { grantedToolNames, assertValidCron, nextRunAt } from './routines.js';
import { redact } from './vault.js';

/**
 * Tools the harness implements itself.
 *
 * These are the difference between a chat client and a team: a bot can pass
 * work to a colleague, write down what it learned, and turn a thread that
 * worked into a routine that runs again. They are ordinary tool calls from the
 * model's point of view, and they go through the same approval machinery as
 * anything else -- `handoff_to_bot` and `save_routine` are not read-only, so a
 * bot on `ask_on_write` has to ask before spending another bot's time.
 */

export interface LocalToolContext {
  store: Store;
  bus: EventBus;
  bot: Bot;
  threadId: Id;
  runId: Id;
  /** Start a run on another bot. Injected to avoid a cycle with the orchestrator. */
  startHandoffRun: (input: {
    toBotId: Id;
    fromBotId: Id;
    task: string;
    context: string;
  }) => Promise<{ threadId: Id; runId: Id }>;
}

const asString = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v : fallback;

export function buildLocalTools(ctx: LocalToolContext): LocalToolSpec[] {
  // Only bots this one can already see. Offering every bot in the workspace
  // gives a bot exposed in a public channel -- and therefore exposed to
  // whatever it reads -- a lateral path to one sitting in a private channel
  // with production connectors.
  const thread = ctx.store.threads.get(ctx.threadId);
  const channel = thread ? ctx.store.channels.get(thread.channelId) : undefined;
  const visible =
    channel && channel.kind === 'channel' ? new Set(channel.memberBotIds) : null;

  const teammates = ctx.store.bots
    .list()
    .filter((b) => b.id !== ctx.bot.id)
    .filter((b) => (visible ? visible.has(b.id) : true));

  const tools: LocalToolSpec[] = [];

  /* ---------------------------------------------------------------- */
  /* remember                                                          */
  /* ---------------------------------------------------------------- */
  tools.push({
    name: 'remember',
    description:
      'Write a durable fact or preference into your own memory, so you apply it in every future ' +
      'conversation. Use this when the person corrects you, states a preference, or tells you ' +
      'something about how they want work done. Keep each entry to one line. Do not record ' +
      'secrets, credentials, or anything that will be stale next week.',
    readOnly: false,
    parameters: {
      type: 'object',
      properties: {
        fact: {
          type: 'string',
          description: 'One line, phrased so it still makes sense months from now.',
        },
      },
      required: ['fact'],
    },
    handler: async (args) => {
      const fact = asString((args as { fact?: unknown } | null)?.fact).trim();
      if (!fact) return { ok: false, error: 'fact was empty' };
      if (fact.length > 400) {
        return { ok: false, error: 'Too long. One line, under 400 characters.' };
      }
      // The tool description asks the model not to write secrets here. That is
      // a request, not a control -- and this line ends up in the system prompt
      // of every future turn and in plaintext on disk, so it gets the same
      // redaction as any other model output.
      const updated = ctx.store.bots.appendProfile(ctx.bot.id, `- ${redact(fact)}`);
      ctx.bus.emit('bot.updated', { bot: updated });
      return { ok: true, remembered: fact };
    },
  });

  /* ---------------------------------------------------------------- */
  /* handoff_to_bot                                                    */
  /* ---------------------------------------------------------------- */
  if (teammates.length > 0) {
    tools.push({
      name: 'handoff_to_bot',
      description:
        'Hand a piece of work to another bot in this workspace and let it run. Use this when a ' +
        'teammate is better suited to part of the task -- they have the connector, the context, ' +
        'or the job description for it. Include everything they need; they cannot see this ' +
        'conversation. Available bots: ' +
        teammates.map((b) => `${b.name} (${b.role || 'no stated role'})`).join('; '),
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          bot: {
            type: 'string',
            description: 'The name of the bot to hand off to.',
            enum: teammates.map((b) => b.name),
          },
          task: {
            type: 'string',
            description: 'What you want them to do, written as an instruction.',
          },
          context: {
            type: 'string',
            description:
              'Everything they need that they cannot see: findings so far, ids, file paths, ' +
              'constraints. They start with no knowledge of this thread.',
          },
        },
        required: ['bot', 'task'],
      },
      handler: async (args) => {
        const a = (args ?? {}) as { bot?: unknown; task?: unknown; context?: unknown };
        const name = asString(a.bot).trim();
        const task = asString(a.task).trim();
        const context = asString(a.context).trim();

        const target = ctx.store.bots.findByName(name);
        if (!target) {
          return {
            ok: false,
            error: `No bot named "${name}". Available: ${teammates.map((b) => b.name).join(', ')}.`,
          };
        }
        if (target.id === ctx.bot.id) {
          return { ok: false, error: 'You cannot hand off to yourself.' };
        }
        if (target.archived) {
          return { ok: false, error: `${target.name} is archived.` };
        }
        if (!task) {
          return { ok: false, error: 'task was empty.' };
        }

        const result = await ctx.startHandoffRun({
          toBotId: target.id,
          fromBotId: ctx.bot.id,
          task,
          context,
        });

        return {
          ok: true,
          handedTo: target.name,
          threadId: result.threadId,
          note:
            `${target.name} has started work in their own thread. They will report back there. ` +
            `You do not need to wait for them; finish your own part and say what you handed over.`,
        };
      },
    });
  }

  /* ---------------------------------------------------------------- */
  /* save_routine                                                      */
  /* ---------------------------------------------------------------- */
  tools.push({
    name: 'save_routine',
    description:
      'Save what you just did as a reusable routine, so it can be run again or put on a ' +
      'schedule. Only do this when the person asks you to remember a workflow. Write the ' +
      'instruction so it works on a future day with different data -- describe the procedure, ' +
      'not the specific values you happened to see today.',
    readOnly: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short name, e.g. "Morning inbox triage".' },
        instruction: {
          type: 'string',
          description:
            'The procedure, in the imperative, generalised so it works on any future run.',
        },
        cron: {
          type: 'string',
          description:
            'Optional 5-field cron expression in local time, e.g. "0 8 * * 1-5" for weekdays ' +
            'at 8am. Omit for a routine that only runs when asked.',
        },
      },
      required: ['name', 'instruction'],
    },
    handler: async (args) => {
      const a = (args ?? {}) as { name?: unknown; instruction?: unknown; cron?: unknown };
      const name = asString(a.name).trim();
      const instruction = asString(a.instruction).trim();
      const cron = asString(a.cron).trim() || null;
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

      const created = ctx.store.routines.create({
        botId: ctx.bot.id,
        name,
        instructionMd: instruction,
        toolAllowlist,
        sourceThreadId: ctx.threadId,
        scheduleCron: cron,
      });
      // Arm it. `routines.create` always stores a null next-run time, and only
      // the scheduler's boot pass fills those in -- so a routine created after
      // boot would sit dormant until the next restart.
      const routine = cron
        ? ctx.store.routines.update(created.id, { nextRunAt: nextRunAt(cron) })
        : created;

      ctx.bus.emit('routine.updated', { routine });
      return {
        ok: true,
        routineId: routine.id,
        scheduled: routine.nextRunAt ? `next run ${routine.nextRunAt}` : 'runs only when asked',
        toolAllowlist,
      };
    },
  });

  /* ---------------------------------------------------------------- */
  /* ask_human                                                         */
  /* ---------------------------------------------------------------- */
  tools.push({
    name: 'ask_human',
    description:
      'Ask the person a question and stop. Use this when you genuinely cannot proceed -- an ' +
      'ambiguous requirement, a missing credential, a choice that is not yours to make. Do not ' +
      'use it to ask permission for a tool call; the workspace already does that. After calling ' +
      'this, end your turn.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'One clear question.' },
        why: {
          type: 'string',
          description: 'One line on why you cannot continue without an answer.',
        },
      },
      required: ['question'],
    },
    handler: async (args) => {
      const a = (args ?? {}) as { question?: unknown; why?: unknown };
      const question = asString(a.question).trim();
      const why = asString(a.why).trim();
      if (!question) return { ok: false, error: 'question was empty.' };

      const message = ctx.store.messages.create({
        threadId: ctx.threadId,
        authorKind: 'system',
        authorId: 'system',
        bodyMd: redact(
          `**${ctx.bot.name} needs an answer**\n\n${question}${why ? `\n\n_${why}_` : ''}`,
        ),
      });
      ctx.bus.emit('message.created', { message });
      ctx.bus.emit('notice', {
        level: 'info',
        message: `${ctx.bot.name} asked a question in this thread.`,
      });
      return {
        ok: true,
        asked: question,
        note: 'The question has been posted. End your turn now and wait for a reply.',
        at: nowIso(),
      };
    },
  });

  return tools;
}
