import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Approval, Message, Run, Step, Thread, ThreadView, ToolCall } from '@harness/core';
import { EVENTS } from './app.js';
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
    initiator: 'person',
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
  skillHintDismissedAt: null,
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
    injection: null,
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
    state: 'pending',    initiator: 'person',
    decidedBy: null,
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

/*
 * A DAEMON OLDER THAN THIS WINDOW.
 *
 * `ThreadView` says every list is there, and on a real machine one was not.
 * The shell attaches to whatever is already listening on the daemon port, a
 * 0.3.1 install was, and that daemon's `threadView` returns six lists where
 * this one expects seven -- it predates attachments entirely:
 *
 *     function threadView(store, threadId) {
 *       return { thread, messages, runs, steps, toolCalls, approvals, artifacts };
 *     }
 *
 * `for (const a of view.attachments)` threw `attachments is not iterable`, and
 * because it threw between `#attachments.clear()` and the `set()` at the end,
 * the window kept rendering the PREVIOUS conversation with `threadLoading`
 * false. Four toasts naming a minified variable, and a window showing the
 * wrong thread.
 *
 * `checkProtocol` in `app.tsx` is what tells the person why. This is what
 * keeps the window usable while they read it.
 */
describe('a thread view from an older daemon', () => {
  /** Exactly what a 0.3.1 daemon sends: every list but `attachments`. */
  function v031(): ThreadView {
    const { attachments: _drop, ...rest } = view();
    return rest as ThreadView;
  }

  it('renders the thread instead of throwing', () => {
    const store = new Store();
    expect(() => store.openThreadView(v031())).not.toThrow();

    const state = store.getSnapshot();
    expect(state.messageIds).toEqual(['msg_1', 'msg_2']);
    expect(state.thread).toEqual(thread);
    expect(state.threadLoading).toBe(false);
    expect(state.view).toEqual({ kind: 'thread', threadId: thread.id });
  });

  it('reports no attachments rather than undefined', () => {
    const store = new Store();
    store.openThreadView(v031());
    expect(store.getAttachments('msg_1')).toEqual([]);
  });

  it('survives every list being missing, not just attachments', () => {
    const store = new Store();
    // The shape a much older daemon, or a truncated payload, could produce.
    const bare = { thread, messages: [message('msg_1', 'hi')] } as unknown as ThreadView;
    expect(() => store.openThreadView(bare)).not.toThrow();
    const state = store.getSnapshot();
    expect(state.messageIds).toEqual(['msg_1']);
    expect(state.runs).toEqual([]);
    expect(state.threadApprovals).toEqual([]);
  });

  /*
   * The half-mutation is the part that made this look like a different bug.
   * A throw must leave the open thread exactly as it was, so the window is
   * showing a stale conversation OR a new one and never a splice of both.
   */
  it('leaves the previous thread untouched when the payload is unusable', () => {
    const store = new Store();
    store.openThreadView(view({ attachments: [] }));
    const before = store.getSnapshot();

    // No `thread` at all: nothing can render this, and it must not be applied.
    expect(() => store.openThreadView({} as unknown as ThreadView)).toThrow();

    const after = store.getSnapshot();
    expect(after.messageIds).toEqual(before.messageIds);
    expect(after.thread).toEqual(before.thread);
    expect(after.view).toEqual(before.view);
  });
});

describe('leaving the Apps page', () => {
  it('opening a thread from the Apps page clears its open state', () => {
    const store = new Store();
    store.setView({ kind: 'apps' });
    expect(store.getSnapshot().apps).not.toBeNull();
    store.openThreadView(view());
    const state = store.getSnapshot();
    expect(state.view).toEqual({ kind: 'thread', threadId: thread.id });
    expect(state.apps).toBeNull();
  });

  it('a raw view patch away from Apps clears it too', () => {
    const store = new Store();
    store.openApps({ filter: 'all' });
    store.set({ view: { kind: 'home' } });
    expect(store.getSnapshot().apps).toBeNull();
  });

  it('keeps a window opened over a thread when the thread reloads', () => {
    const store = new Store();
    store.openThreadView(view());
    store.openAppsOver({ filter: 'all' });
    store.openThreadView(view());
    expect(store.getSnapshot().apps).toEqual({ filter: 'all' });
  });
});

describe('what the window listens for', () => {
  it('is everything the store knows what to do with', () => {
    const source = readFileSync(new URL('./store.ts', import.meta.url), 'utf8');
    const handled = [...source.matchAll(/^ {6}case '([a-z]+\.[a-zA-Z]+)':/gm)].map((m) => m[1]!);
    expect(handled.length).toBeGreaterThan(20);
    expect(handled.filter((e) => !(EVENTS as readonly string[]).includes(e))).toEqual([]);
  });
});
