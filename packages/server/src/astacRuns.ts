/**
 * Astac runs that outlive the app being closed.
 *
 * A model's run ends with the daemon: what it was thinking is gone. A program
 * can be started over from what happened to it and be exactly where it was, so
 * its run is kept on disk while it goes (runtime astac/runFile.ts), and the
 * next boot starts it again: a new run in the same conversation, with the same
 * message, on the same terms -- nobody watching stays nobody watching. The
 * engine finds the file and carries on. A card that was waiting is asked again.
 *
 * A run is left alone, and its file deleted, when carrying it on would be a
 * surprise: its agent or conversation is gone, or it is more than a week old.
 * One that is part of a workflow or a delegated job is that machinery's to
 * start again; its file waits for the same message.
 */

import { DEFAULT_EFFORT, astacProgram, botRuntime, type Id, type Run } from '@harness/core';
import { astac } from '@harness/runtime';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import type { StartRunInput } from './orchestrator.js';

const MAX_AGE_MS = 7 * 24 * 60 * 60_000;

/** How a run was started, for starting it again. */
interface Origin
  extends Pick<StartRunInput, 'routineId' | 'initiator' | 'unattended' | 'startedBy' | 'client' | 'approvalPolicy' | 'effort' | 'toolAllowlist'> {
  runId: Id;
  messageDepth: number;
  /** Something else starts this one again. */
  leave: boolean;
}

export function originOf(
  run: Run,
  active: { unattended: boolean; approvalPolicy: StartRunInput['approvalPolicy']; initiator: NonNullable<StartRunInput['initiator']>; messageDepth: number },
  toolAllowlist?: string[],
): Origin {
  return {
    runId: run.id,
    routineId: run.routineId ?? null,
    initiator: active.initiator,
    unattended: active.unattended,
    startedBy: run.startedBy ?? null,
    client: run.client ?? null,
    approvalPolicy: active.approvalPolicy ?? null,
    effort: run.effort ?? DEFAULT_EFFORT,
    messageDepth: active.messageDepth,
    leave: Boolean(run.workflowRunId || run.dryRun),
    ...(toolAllowlist?.length ? { toolAllowlist } : {}),
  };
}

export async function carryOnRuns(d: {
  store: Store;
  bus: EventBus;
  dir: string;
  start: (input: StartRunInput) => Promise<{ runId: Id }>;
  now: Date;
}): Promise<Id[]> {
  const { store, bus, dir, start, now } = d;
  const started: Id[] = [];
  for (const { botId, threadId, run } of astac.RunFile.unfinished(dir)) {
    const kept = run.read();
    const origin = (kept?.start.origin ?? null) as Origin | null;
    const bot = store.bots.get(botId);
    const thread = store.threads.get(threadId);
    const was = origin ? store.runs.get(origin.runId) : null;
    const say = (text: string): void => {
      const message = was ? store.messages.get(was.messageId) : null;
      if (message) bus.emit('message.updated', { message: store.messages.setBody(message.id, text) });
    };
    if (!kept || !origin || !was || !bot || bot.archived || !thread || astacProgram(botRuntime(bot)) !== kept.start.name) {
      run.end();
      continue;
    }
    if (now.getTime() - Date.parse(kept.start.at) > MAX_AGE_MS) {
      run.end();
      say('_Lobstack closed during this run more than a week ago, so it wasn’t carried on. Send the message again to start over._');
      continue;
    }
    if (origin.leave || store.jobs.forThread(threadId)) continue;
    try {
      const { runId: _was, messageDepth, leave: _leave, ...how } = origin;
      const next = await start({ ...how, threadId, botId, prompt: kept.start.prompt, startDepth: messageDepth });
      say('_Lobstack closed during this run. It carries on below._');
      started.push(next.runId);
    } catch (err) {
      // Its budget is spent, say, or it is already busy. The same message carries it on later.
      log().warn('astac', 'a run could not be carried on yet', { botId, threadId, err });
    }
  }
  return started;
}
