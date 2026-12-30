/**
 * An agent coming back to something, once (basicTools.ts `follow_up`). It
 * carries on in the conversation it was set in, with the tools that
 * conversation used and the ones no run is without, under the rules of a run
 * nobody is watching.
 */
import type { Alarm } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { clockAt } from './basicTools.js';
import type { Orchestrator } from './orchestrator.js';
import { grantedToolNames } from './threadWork.js';

/** As a schedule: it spends the free hop a person's message gets (routines.ts). */
const DEPTH = 1;

export async function followUp(deps: { store: Store; bus: EventBus; orchestrator: Pick<Orchestrator, 'startRun'> }, alarm: Alarm, late: boolean): Promise<void> {
  const { store, bus, orchestrator } = deps;
  const bot = alarm.botId ? store.bots.get(alarm.botId) : undefined;
  const thread = alarm.threadId ? store.threads.get(alarm.threadId) : undefined;
  if (!alarm.then || !bot || bot.archived || !thread) throw new Error('Its agent or its conversation is gone.');
  const due = clockAt(new Date(alarm.at), alarm.timezone).now;
  const message = store.messages.create({
    threadId: thread.id,
    authorKind: 'system',
    authorId: 'system',
    bodyMd: `**Follow-up: ${alarm.label}**\n\n_${late ? `Due ${due}. This computer was off or asleep then._` : 'Set earlier in this conversation._'}`,
    triggerDepth: DEPTH,
  });
  bus.emit('message.created', { message });
  await orchestrator.startRun({
    threadId: thread.id,
    botId: bot.id,
    prompt: alarm.label,
    promptForModel: `You set this for yourself earlier in this conversation, for ${due}${late ? ' (the computer was off then, so it is late)' : ''}:\n\n${alarm.then}`,
    unattended: true,
    initiator: 'routine',
    toolAllowlist: grantedToolNames(store, thread.id),
    startDepth: DEPTH,
  });
}
