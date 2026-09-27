import type { Bot, Id, LocalToolSpec, Message } from '@harness/core';
import { nowIso } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import type { DispatchOutcome } from './dispatch.js';
import { grantedToolNames, assertValidCron, nextRunAt } from './routines.js';
import { mediaTypeFor, readInside } from './artifacts.js';
import { redact } from './vault.js';

/**
 * Tools the harness implements itself.
 *
 * These are the difference between a chat client and a team: a bot can speak to
 * a colleague, pass work to one, write down what it learned, and turn a thread
 * that worked into a routine that runs again. They are ordinary tool calls from
 * the model's point of view, and they go through the same approval machinery as
 * anything else -- `ask_teammate`, `handoff_to_bot` and `save_routine` are not
 * read-only, so a bot on `ask_on_write` has to ask before spending another bot's
 * time.
 *
 * TWO WAYS TO REACH A COLLEAGUE, AND THE MODEL MUST NOT CONFUSE THEM
 *
 * `ask_teammate` speaks HERE: a real message in this thread, visible to the
 * person and to everyone else, answered here, with the whole conversation
 * readable by whoever is asked.
 *
 * `handoff_to_bot` sends work AWAY: a private thread nobody in this
 * conversation can see, started from nothing but what the caller writes down,
 * with no reply coming back.
 *
 * They are both legitimate and they are not substitutes. Their descriptions
 * below are written to be told apart at a glance, because a model that reaches
 * for the wrong one either drops the conversation into a thread nobody is
 * watching or clutters a channel with work that should have been delegated.
 */

/**
 * `runId`, `runMessageId` and `messageDepth` describe the run making the CALL,
 * and the orchestrator supplies them as getters: one session serves many runs.
 * Read them inside a handler, never copy them out while building the tools.
 */
export interface LocalToolContext {
  store: Store;
  bus: EventBus;
  bot: Bot;
  threadId: Id;
  runId: Id;
  /** The message this run is streaming into. Parent for anything else it posts. */
  runMessageId: Id;
  /**
   * The `triggerDepth` every message this run writes must carry.
   * See `MAX_TRIGGER_DEPTH` in the orchestrator for what counts it.
   */
  messageDepth: number;
  /**
   * Tell the run it has put a question to a person.
   *
   * Without this the run ends with an empty message — `ask_human` tells the
   * model to end its turn, so no assistant text is produced — and the
   * completion path labels that `_No reply._`, which reads as an accusation
   * that the PERSON did not answer, sitting directly above a question they
   * have not been given the chance to answer yet.
   */
  noteAskedHuman?: (question: string) => void;
  /** Start a run on another bot. Injected to avoid a cycle with the orchestrator. */
  startHandoffRun: (input: {
    toBotId: Id;
    fromBotId: Id;
    task: string;
    context: string;
  }) => Promise<{ threadId: Id; runId: Id }>;
  /**
   * Invoke a teammate on a message already posted in this thread.
   *
   * Optional: a daemon with no dispatcher attached simply does not offer
   * `ask_teammate`. Never throws -- see `Dispatcher.fromBot`.
   */
  dispatchToTeammate?: (input: {
    message: Message;
    toBotId: Id;
  }) => Promise<DispatchOutcome>;
  /**
   * Where this bot works. The ONLY directory `post_file` may read from.
   *
   * A worktree when the bot has a repo bound, otherwise its own scratch
   * directory. Either way it is the same path handed to the engine as
   * `workingDirectory`, so "here" means one thing to the model and to this
   * tool -- the same argument shellTool makes about its own cwd.
   */
  workingDir?: string;
  /**
   * Put a file into the thread. Injected, to avoid a cycle with the
   * orchestrator, and absent on a daemon with no place to put one.
   */
  publishArtifact?: (input: {
    name: string;
    title: string;
    mediaType: string;
    data: Buffer;
  }) => Promise<{ ok: true; bytes: number } | { ok: false; error: string }>;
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
  /* post_file                                                         */
  /* ---------------------------------------------------------------- */
  const publishArtifact = ctx.publishArtifact;
  const workingDir = ctx.workingDir;
  if (publishArtifact && workingDir) {
    tools.push({
      name: 'post_file',
      description:
        'Put a file into this conversation, where the person can open and download it. ' +
        'Use `path` for a file you have made in your working directory -- a PDF, a ' +
        'spreadsheet, an image, a video, anything -- or `content` to write a short text ' +
        'file inline. This is different from writing a file with a command: a command ' +
        'produces a file where you work, and nobody sees it; this puts it in front of the ' +
        'person. Post the finished thing, not your intermediate steps.',
      readOnly: false,
      /*
       * Its own kind, not `custom_tool`, so the unattended carve-out in
       * `applyApprovalPolicy` can find it. A routine that builds a report at
       * 6am and posts it is the main use for this, and every non-read-only
       * call on an unattended run is otherwise auto-denied.
       */
      kind: 'artifact',
      /*
       * THE RULE KEY, AND WHY IT IS NOT THE DEFAULT.
       *
       * A local tool has no call fingerprint -- `rememberRuleFor` reads
       * `server` and `fingerprint` out of `detailJson`, and a local tool
       * writes neither -- so `target` IS the whole granularity of "always
       * allow" (see `ruleFor` in core/prompt.ts). The default target is the
       * TOOL NAME, which would make one click authorise every future file
       * this bot posts, from anywhere it can read, for the rest of the
       * session. Keying on the specific file is the difference between
       * "allow this report each time" and "allow this bot to post anything".
       */
      targetFor: (args) => {
        const a = (args ?? {}) as { filename?: unknown; path?: unknown };
        const name = asString(a.filename) || 'a file';
        const from = asString(a.path);
        return from ? `post_file ${name} from ${from}` : `post_file ${name} (inline)`;
      },
      parameters: {
        type: 'object',
        properties: {
          filename: {
            type: 'string',
            description: 'What it is called in the conversation, e.g. "q3-report.pdf".',
          },
          path: {
            type: 'string',
            description:
              'A file in your working directory to post. Relative to where you work. ' +
              'Use this or `content`, not both.',
          },
          content: {
            type: 'string',
            description: 'The text of the file, when you are writing it here rather than on disk.',
          },
          title: {
            type: 'string',
            description: 'One line shown above it in the conversation. Optional.',
          },
        },
        required: ['filename'],
      },
      handler: async (args) => {
        const a = (args ?? {}) as {
          filename?: unknown;
          path?: unknown;
          content?: unknown;
          title?: unknown;
        };
        const filename = asString(a.filename).trim();
        if (!filename) return { ok: false, error: 'filename was empty' };

        const path = asString(a.path).trim();
        const content = typeof a.content === 'string' ? a.content : null;
        /* Both or neither is a model that has not decided what it is doing.
           Refused with a sentence rather than guessed at. */
        if (path && content !== null) {
          return { ok: false, error: 'Give either `path` or `content`, not both.' };
        }
        if (!path && content === null) {
          return { ok: false, error: 'Give `path` for a file on disk, or `content` to write one.' };
        }

        let data: Buffer;
        try {
          data = path ? readInside(workingDir, path) : Buffer.from(content ?? '', 'utf8');
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }

        const out = await publishArtifact({
          name: filename,
          title: asString(a.title).trim(),
          mediaType: mediaTypeFor(filename),
          data,
        });
        if (!out.ok) return { ok: false, error: out.error };
        return { ok: true, posted: filename, bytes: out.bytes };
      },
    });
  }

  /* ---------------------------------------------------------------- */
  /* ask_teammate                                                      */
  /* ---------------------------------------------------------------- */
  const dispatchToTeammate = ctx.dispatchToTeammate;
  if (teammates.length > 0 && dispatchToTeammate) {
    tools.push({
      name: 'ask_teammate',
      description:
        'Say something to another bot IN THIS CONVERSATION and get them to answer here. ' +
        'Your message is posted in this thread where the person and everyone else can read ' +
        'it, and their reply lands here too -- they can see everything that has been said. ' +
        'Use this to ask a colleague a question, get a second opinion, or have them check ' +
        'something being discussed right now. ' +
        'This is NOT handoff_to_bot: that takes a job away into a private thread nobody ' +
        'here can see and nothing comes back. Ask here; hand off only to delegate. ' +
        'Say it once and stop -- they will answer on their own, and repeating yourself ' +
        'starts a second run. Available bots: ' +
        teammates.map((b) => `${b.name} (${b.role || 'no stated role'})`).join('; '),
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          bot: {
            type: 'string',
            description: 'The name of the bot to speak to.',
            enum: teammates.map((b) => b.name),
          },
          message: {
            type: 'string',
            description:
              'What you want to say to them, written as you would say it out loud in the ' +
              'channel. They can see the conversation, so do not re-explain it.',
          },
        },
        required: ['bot', 'message'],
      },
      handler: async (args) => {
        const a = (args ?? {}) as { bot?: unknown; message?: unknown };
        const name = asString(a.bot).trim();
        const text = asString(a.message).trim();

        const target = ctx.store.bots.findByName(name);
        if (!target || !teammates.some((b) => b.id === target.id)) {
          return {
            ok: false,
            error: `No bot called "${name}" is in this conversation. Here: ${teammates
              .map((b) => b.name)
              .join(', ')}.`,
          };
        }
        if (target.id === ctx.bot.id) {
          return { ok: false, error: 'You cannot address yourself.' };
        }
        if (!text) return { ok: false, error: 'message was empty.' };

        // Posted BEFORE the dispatch is decided, so the question is on screen
        // whatever the answer is. A refusal with nothing to refuse reads as a
        // bot that ignored its colleague.
        const posted = ctx.store.messages.create({
          threadId: ctx.threadId,
          authorKind: 'bot',
          authorId: ctx.bot.id,
          bodyMd: redact(`**@${target.name}** ${text}`),
          // The name stays in the body, because that is how it reads in a
          // conversation. `askedBotId` is the same fact as data, so nothing
          // downstream has to find it by parsing a sentence.
          askedBotId: target.id,
          parentId: ctx.runMessageId,
          triggerDepth: ctx.messageDepth,
        });
        ctx.bus.emit('message.created', { message: posted });

        // The dispatcher does not throw, but this handler runs inside another
        // bot's turn and a surprise here would fail that run rather than this
        // call. Belt and braces.
        const outcome = await dispatchToTeammate({ message: posted, toBotId: target.id }).catch(
          (err: unknown) => ({
            botId: target.id,
            runId: null,
            messageId: null,
            reason: 'unavailable' as const,
            detail: err instanceof Error ? err.message : 'That bot could not be started.',
          }),
        );

        if (!outcome.runId) {
          return {
            ok: false,
            posted: true,
            error:
              outcome.detail ??
              `${target.name} could not be brought into the conversation.`,
            note:
              'Your message is in the thread, but nobody was invoked. Carry on without ' +
              'them and say what you could not get an answer on.',
          };
        }

        return {
          ok: true,
          asked: target.name,
          note:
            `${target.name} is answering in this thread. Do not wait for them and do not ` +
            `ask again — finish your own reply and say what you asked them.`,
          at: nowIso(),
        };
      },
    });
  }

  /* ---------------------------------------------------------------- */
  /* handoff_to_bot                                                    */
  /* ---------------------------------------------------------------- */
  if (teammates.length > 0) {
    tools.push({
      name: 'handoff_to_bot',
      description:
        'Hand a whole piece of work AWAY to another bot, to be done privately and ' +
        'separately. They get their own thread, which nobody in this conversation can see; ' +
        'they start from nothing but what you write here, and nothing they find comes back ' +
        'to you. Use this to delegate a job -- they have the connector, the context or the ' +
        'job description for it -- not to ask a question. ' +
        'To speak to a colleague about what is being discussed here, where the person can ' +
        'see it and the answer arrives in this thread, use ask_teammate instead. ' +
        'Available bots: ' +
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

        // Visible bots only, exactly as `ask_teammate` does.
        //
        // `findByName` alone resolved ANY bot in the workspace, which is the
        // lateral path the comment at the top of this file describes and then
        // failed to close on this tool: a bot exposed in a public channel --
        // and therefore exposed to whatever it reads there -- could hand work
        // to one sitting in a private channel with production connectors, and
        // that bot would carry it out in a thread nobody in the public channel
        // can see. The offered `enum` was already narrow; an enum is a hint to
        // a model, not a control.
        const target = ctx.store.bots.findByName(name);
        if (!target || !teammates.some((b) => b.id === target.id)) {
          return {
            ok: false,
            error:
              `You cannot hand work to "${name}" — it is not in this conversation. ` +
              `Available: ${teammates.map((b) => b.name).join(', ')}.`,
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
        parentId: ctx.runMessageId,
        // Same depth as the rest of this run's output. It addresses a person,
        // not a bot, so nothing chains off it -- but a message with a depth of
        // 0 sitting in the middle of a deep exchange would be a lie in a column
        // the loop brake reads.
        triggerDepth: ctx.messageDepth,
      });
      ctx.bus.emit('message.created', { message });
      // So the run does not end up labelled "No reply".
      ctx.noteAskedHuman?.(question);
      ctx.bus.emit('notice', {
        level: 'info',
        message: `${ctx.bot.name} needs an answer in this thread.`,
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
