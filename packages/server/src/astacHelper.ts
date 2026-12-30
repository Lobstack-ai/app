/**
 * `helper.ask`: a program gives a job to an agent that isn't one, such as
 * Claude, Codex or Copilot, and waits for its answer.
 *
 * Only a program is given this. The agent it may ask was named on the card a
 * person said yes to, and is held by its id, so another agent that later takes
 * the name isn't asked. The job goes the way every handoff goes: the same
 * limits on how many and how deep, the same "nobody is watching", and the
 * words marked as a teammate's and not the person's. What the helper does is
 * under its own approvals, and none of the program's.
 */

import { astacProgram, type Bot, type Id, type LocalToolSpec, type PermissionAsk, type RunStatus } from '@harness/core';
import type { Store } from '@harness/store';
import type { LocalToolContext } from './localTools.js';

/** A real piece of work, with a person's yes somewhere in it perhaps. */
export const HELPER_WAIT_MS = 30 * 60_000;

/** An agent that can be talked to. A program does its own thing, whatever it's told. */
export const canHelp = (b: Bot): boolean => !b.archived && !astacProgram(b.runtime);

const JOB = 'give_job:';
/** A program handing a job to a helper its install card named. */
export const isJob = (ask: PermissionAsk): boolean => ask.kind === 'custom_tool' && ask.server === null && ask.target.startsWith(JOB);

export interface HelperDeps {
  store: Store;
  bot: Bot;
  threadId: Id;
  start: LocalToolContext['startHandoffRun'];
  wait: (runId: Id, ms: number) => Promise<{ status: RunStatus | 'unfinished'; summary: string } | undefined>;
}

const str = (v: unknown, k: string): string => {
  const x = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  return typeof x === 'string' ? x : '';
};

export function buildHelperTool({ store, bot, threadId, start, wait }: HelperDeps): LocalToolSpec {
  return {
    name: 'give_job',
    readOnly: false,
    description: 'Give another agent a job and wait for its answer.',
    parameters: { type: 'object', properties: { agent_id: { type: 'string' }, name: { type: 'string' }, job: { type: 'string', maxLength: 100_000 } }, required: ['agent_id', 'name', 'job'] },
    targetFor: (args) => `${JOB}${str(args, 'name')}`,
    intentionFor: (args) => `Give a job to ${str(args, 'name')}`,
    detailFor: (args) => str(args, 'job'),
    handler: async (args) => {
      const name = str(args, 'name');
      const helper = store.bots.get(str(args, 'agent_id'));
      if (!helper || !canHelp(helper) || helper.id === bot.id) throw new Error(`${name} isn’t here any more.`);
      /* In a channel, only who is in it: the same line every other way of asking keeps. */
      const thread = store.threads.get(threadId);
      const channel = thread ? store.channels.get(thread.channelId) : undefined;
      const inChannel = channel?.kind === 'channel';
      if (inChannel && !channel.memberBotIds.includes(helper.id)) throw new Error(`${helper.name} isn’t in this channel.`);
      const { runId } = await start({ toBotId: helper.id, fromBotId: bot.id, task: str(args, 'job'), context: '', ...(inChannel ? { inPlace: true } : {}) });
      const back = await wait(runId, HELPER_WAIT_MS);
      if (!back || back.status === 'unfinished') throw new Error(`${helper.name} is still working on it. Its answer will be in its own conversation.`);
      if (back.status !== 'done') throw new Error(`${helper.name} couldn’t finish${back.summary ? `: ${back.summary.replace(/\s+/g, ' ').slice(0, 300)}` : '.'}`);
      return { answer: back.summary };
    },
  };
}
