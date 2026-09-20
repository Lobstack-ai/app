import { describe, expect, it, vi } from 'vitest';
import type { Approval, Message, Run, Step, Thread, ThreadView, ToolCall } from '@harness/core';
import { Store, waitingCount } from './store.js';

const iso = '2026-09-03T09:00:00.000Z';

function message(id: string, body: string): Message {
  return {
    id,
    threadId: 'th_1',
    authorKind: 'bot',
    authorId: 'bot_1',
    bodyMd: body,
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso,
  };
}

function run(id: string, messageId: string, status: Run['status'] = 'running'): Run {
  return {
    id,
    messageId,
    threadId: 'th_1',
    botId: 'bot_1',
    status,
    prompt: 'do the thing',
    error: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    startedAt: iso,
    endedAt: null,
    routineId: null,
  };
}

const thread: Thread = {
  id: 'th_1',
  channelId: 'ch_1',
  title: 'A thread',
  runtimeSessionId: null,
  botId: 'bot_1',
  status: 'open',
  createdAt: iso,
  lastActiveAt: iso,
};

function step(id: string, ordinal: number, runId = 'run_1'): Step {
  return {
    id,
    runId,
    ordinal,
    kind: 'tool',
    summary: `step ${ordinal}`,
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    savingsUsd: null,
    baselineModel: null,
    baselineReason: null,
    baselineCostUsd: null,
    latencyMs: 1,
    createdAt: iso,
  };
}

function toolCall(id: string, stepId: string, runId = 'run_1'): ToolCall {
  return {
    id,
    stepId,
    runId,
    server: 'builtin',
    tool: 'view',
    argsJson: '{}',
    resultJson: null,
    isReadOnly: true,
    ok: null,
    createdAt: iso,
  };
}

function view(overrides: Partial<ThreadView> = {}): ThreadView {
  return {
    thread,
    messages: [message('msg_1', 'first'), message('msg_2', '')],
    runs: [run('run_1', 'msg_2')],
    steps: [],
    toolCalls: [],
    approvals: [],
    artifacts: [],
    attachments: [],
    ...overrides,
  };
}

describe('message.delta', () => {
  it('appends to the named message and leaves the rest of the thread alone', () => {
    const store = new Store();
    store.openThreadView(view());

    const globalListener = vi.fn();
    const msg1Listener = vi.fn();
    const msg2Listener = vi.fn();
    store.subscribe(globalListener);
    store.subscribeMessage('msg_1', msg1Listener);
    store.subscribeMessage('msg_2', msg2Listener);

    const before = store.getSnapshot();

    store.handle('message.delta', { messageId: 'msg_2', threadId: 'th_1', text: 'Look' });
    store.handle('message.delta', { messageId: 'msg_2', threadId: 'th_1', text: 'ing at it.' });

    expect(store.getMessage('msg_2')?.bodyMd).toBe('Looking at it.');
    expect(msg2Listener).toHaveBeenCalledTimes(2);
    // The whole point: nothing else was told anything happened.
    expect(msg1Listener).not.toHaveBeenCalled();
    expect(globalListener).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(before);
  });

  it('ignores a delta for a message it has never seen', () => {
    const store = new Store();
    store.handle('message.delta', { messageId: 'nope', threadId: 'th_1', text: 'x' });
    expect(store.getMessage('nope')).toBeUndefined();
  });
});

describe('incremental patches', () => {
  it('patches a run in place without touching the message list', () => {
    const store = new Store();
    store.openThreadView(view());
    const ids = store.getSnapshot().messageIds;

    store.handle('run.updated', { run: run('run_1', 'msg_2', 'done') });

    expect(store.getSnapshot().runs).toHaveLength(1);
    expect(store.getSnapshot().runs[0]?.status).toBe('done');
    expect(store.getSnapshot().messageIds).toBe(ids);
  });

  it('adds a created message to the open thread only', () => {
    const store = new Store();
    store.openThreadView(view());
    store.handle('message.created', { message: message('msg_3', 'hi') });
    expect(store.getSnapshot().messageIds).toEqual(['msg_1', 'msg_2', 'msg_3']);

    store.handle('message.created', {
      message: { ...message('msg_x', 'elsewhere'), threadId: 'th_other' },
    });
    expect(store.getSnapshot().messageIds).toEqual(['msg_1', 'msg_2', 'msg_3']);
    // ...but the body is still readable if that thread is opened later.
    expect(store.getMessage('msg_x')?.bodyMd).toBe('elsewhere');
  });

  it('keeps the step trace ordered by ordinal as steps arrive', () => {
    const store = new Store();
    store.openThreadView(view());

    store.handle('step.created', { step: step('s2', 2), toolCall: null });
    store.handle('step.created', { step: step('s1', 1), toolCall: null });

    expect(store.getSnapshot().runDetails['run_1']?.steps.map((s) => s.ordinal)).toEqual([1, 2]);
  });
});

describe('thread.get seeds every trace', () => {
  it('groups the view\'s steps and tool calls onto their runs, in order', () => {
    const store = new Store();
    store.openThreadView(
      view({
        messages: [message('msg_1', 'first'), message('msg_2', ''), message('msg_3', '')],
        runs: [run('run_1', 'msg_2', 'done'), run('run_2', 'msg_3', 'done')],
        steps: [step('s2', 2), step('s1', 1), step('s3', 1, 'run_2')],
        toolCalls: [toolCall('tc_1', 's1'), toolCall('tc_3', 's3', 'run_2')],
      }),
    );

    const details = store.getSnapshot().runDetails;
    // No `run.get` was needed for either run.
    expect(details['run_1']?.steps.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(details['run_1']?.toolCalls.map((t) => t.id)).toEqual(['tc_1']);
    expect(details['run_2']?.steps.map((s) => s.id)).toEqual(['s3']);
    expect(details['run_2']?.toolCalls.map((t) => t.id)).toEqual(['tc_3']);
  });

  it('gives a step from a run announced after the thread opened somewhere to land', () => {
    const store = new Store();
    store.openThreadView(view());

    // A run started from the composer: `run.updated` lands first, then its
    // steps -- and neither waits on the card being expanded.
    store.handle('run.updated', { run: run('run_new', 'msg_2') });
    store.handle('step.created', { step: step('s9', 1, 'run_new'), toolCall: null });

    expect(store.getSnapshot().runDetails['run_new']?.steps.map((s) => s.id)).toEqual(['s9']);
  });

  it('ignores a step for a run belonging to some other thread', () => {
    const store = new Store();
    store.openThreadView(view());
    store.handle('step.created', { step: step('s9', 1, 'run_elsewhere'), toolCall: null });
    expect(store.getSnapshot().runDetails['run_elsewhere']).toBeUndefined();
  });
});

describe('message.send is idempotent with message.created', () => {
  it('does not duplicate the bubble or reset a body already streaming', () => {
    const store = new Store();
    store.openThreadView(view());

    // What `message.send` returns: the pending bot bubble, empty.
    const pending = message('msg_9', '');
    store.handle('message.created', { message: pending });
    expect(store.getSnapshot().messageIds).toEqual(['msg_1', 'msg_2', 'msg_9']);

    store.handle('message.delta', { messageId: 'msg_9', threadId: 'th_1', text: 'Looking' });

    // The event for the same id arrives after the response, still empty.
    store.handle('message.created', { message: pending });

    expect(store.getSnapshot().messageIds).toEqual(['msg_1', 'msg_2', 'msg_9']);
    expect(store.getMessage('msg_9')?.bodyMd).toBe('Looking');
  });
});

describe('approvals', () => {
  const approval: Approval = {
    id: 'apr_1',
    runId: 'run_1',
    threadId: 'th_1',
    botId: 'bot_1',
    requestId: 'rq_1',
    kind: 'write',
    intention: 'Change two files',
    target: 'src/server.ts',
    detail: '--- a\n+++ b',
    detailJson: JSON.stringify({
      kind: 'write',
      server: null,
      target: 'src/server.ts',
      readOnly: false,
      canRememberForSession: false,
    }),
    state: 'pending',
    rememberRule: null,
    decidedAt: null,
    createdAt: iso,
  };

  it('lands in the inbox and in the open thread, then leaves the inbox when resolved', () => {
    const store = new Store();
    store.openThreadView(view());

    store.handle('approval.requested', { approval });
    expect(store.getSnapshot().pendingApprovals).toHaveLength(1);
    expect(store.getSnapshot().threadApprovals).toHaveLength(1);

    store.handle('approval.resolved', {
      approval: { ...approval, state: 'granted', decidedAt: iso },
    });
    expect(store.getSnapshot().pendingApprovals).toHaveLength(0);
    // The thread keeps it, collapsed, so the decision stays visible in context.
    expect(store.getSnapshot().threadApprovals[0]?.state).toBe('granted');
  });
});

describe('presence', () => {
  it('counts what is actually waiting on the user', () => {
    const store = new Store();
    store.handle('presence.updated', {
      presence: [
        {
          botId: 'bot_1',
          state: 'needs_you',
          pendingApprovals: 2,
          activeRuns: 0,
          spendMtdUsd: 1,
          budgetPaused: true,
        },
        {
          botId: 'bot_2',
          state: 'working',
          pendingApprovals: 0,
          activeRuns: 1,
          spendMtdUsd: 1,
          budgetPaused: false,
        },
      ],
    });
    expect(waitingCount(store.getSnapshot(), 'bot_1')).toBe(3);
    expect(waitingCount(store.getSnapshot(), 'bot_2')).toBe(0);
    expect(waitingCount(store.getSnapshot(), 'unknown')).toBe(0);
  });
});

describe('notices', () => {
  it('clears an info toast after six seconds and keeps an error until dismissed', () => {
    vi.useFakeTimers();
    try {
      const store = new Store();
      store.handle('notice', { level: 'info', message: 'Approved.' });
      store.handle('notice', { level: 'error', message: 'Stripe said no.' });
      expect(store.getSnapshot().toasts).toHaveLength(2);

      vi.advanceTimersByTime(6001);
      const left = store.getSnapshot().toasts;
      expect(left).toHaveLength(1);
      expect(left[0]?.level).toBe('error');

      store.dismissToast(left[0]?.id ?? '');
      expect(store.getSnapshot().toasts).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('provider.changed', () => {
  /*
   * A second window is connected to the same daemon. When the engine moves
   * under it, both halves have to move together: the engine name alone would
   * leave the sign-in gate giving the old engine's instructions, and the auth
   * alone would leave Settings naming an engine that is no longer running.
   */
  it('moves the engine and the credential verdict together', () => {
    const store = new Store();
    store.set({ engine: 'copilot', auth: { authenticated: true, method: 'copilot', detail: 'ok' } });

    const detail = 'No API key for the Lobstack Gateway.';
    store.handle('provider.changed', {
      engine: 'lobstack',
      auth: { authenticated: false, method: 'none', detail },
    });

    const after = store.getSnapshot();
    expect(after.engine).toBe('lobstack');
    expect(after.auth?.authenticated).toBe(false);
    expect(after.auth?.detail).toBe(detail);
  });

  it('leaves the stored view alone -- the event does not carry it', () => {
    const store = new Store();
    store.handle('provider.changed', {
      engine: 'byok',
      auth: { authenticated: true, method: 'byok', detail: 'OpenAI, key ••••9zzz' },
    });
    expect(store.getSnapshot().provider).toBeNull();
  });
});
