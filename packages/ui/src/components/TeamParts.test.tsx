import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHANNEL_TEAM_DEFAULTS, type Bot, type Message, type Run, type Step, type ToolCall } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ThreadView } from './Thread.js';
import { partStatus } from './TeamParts.js';

/*
 * A team run's answer in a channel (agent channels, step 2): the teammates'
 * parts are not in the flow, they are folded under the lead's answer as
 * "Worked on by …", each with where it is.
 */

const ISO = '2026-10-29T09:00:00.000Z';

function bot(id: string, name: string): Bot {
  return {
    id,
    workspaceId: 'ws',
    name,
    role: '',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 20,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: ISO,
    updatedAt: ISO,
  };
}

function message(id: string, patch: Partial<Message>): Message {
  return {
    id,
    threadId: 'th_1',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: '',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 1,
    createdAt: ISO,
    ...patch,
  };
}

function run(id: string, messageId: string, botId: string, status: Run['status']): Run {
  return {
    id,
    messageId,
    threadId: 'th_1',
    botId,
    status,
    prompt: 'x',
    error: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    startedAt: ISO,
    endedAt: status === 'done' ? ISO : null,
    routineId: null,
    initiator: 'handoff',
  };
}

function render(extra: Message[] = [], askP1 = false): string {
  const store = new Store();
  const actions = new Actions(store, new FixtureTransport());
  store.set({
    ready: true,
    status: 'open',
    bots: [bot('bot_ledger', 'Ledger'), bot('bot_pipeline', 'Pipeline'), bot('bot_triage', 'Triage')],
    channels: [
      {
        id: 'ch_1',
        workspaceId: 'ws',
        kind: 'channel',
        name: '#sales',
        ...CHANNEL_TEAM_DEFAULTS,
        memberBotIds: ['bot_ledger', 'bot_pipeline', 'bot_triage'],
        archived: false,
        createdAt: ISO,
      },
    ],
    view: { kind: 'thread', threadId: 'th_1' },
  });
  const step: Step = {
    id: 'st_1',
    runId: 'run_p2',
    ordinal: 1,
    kind: 'tool',
    summary: 'gmail/search_threads',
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
    createdAt: ISO,
  };
  const call: ToolCall = {
    id: 'tc_1',
    stepId: 'st_1',
    runId: 'run_p2',
    server: 'gmail',
    tool: 'search_threads',
    argsJson: '{}',
    resultJson: null,
    isReadOnly: true,
    ok: true,
    injection: null,
    createdAt: ISO,
  };
  store.openThreadView({
    thread: {
      id: 'th_1',
      channelId: 'ch_1',
      title: 'Month end',
      runtimeSessionId: null,
      botId: 'bot_ledger',
      status: 'open',
      createdAt: ISO,
      lastActiveAt: ISO,
      skillHintDismissedAt: null,
    },
    messages: [
      message('msg_h', { authorKind: 'human', authorId: 'user', bodyMd: '@Ledger @Pipeline @Triage check the books and the deals', triggerDepth: 0 }),
      message('msg_lead', { parentId: 'msg_h' }),
      message('msg_p1', {
        authorId: 'bot_pipeline',
        bodyMd: 'PIPELINE PART: four deals close this month.',
        partOf: 'msg_lead',
        parentId: 'msg_lead',
        handoffFromBotId: 'bot_ledger',
        triggerDepth: 2,
        ...(askP1 ? { ask: { question: 'Which region first?', choices: ['North', 'South'] } } : {}),
      }),
      message('msg_p2', { authorId: 'bot_triage', partOf: 'msg_lead', parentId: 'msg_lead', handoffFromBotId: 'bot_ledger', triggerDepth: 2 }),
      ...extra,
    ],
    runs: [run('run_lead', 'msg_lead', 'bot_ledger', 'running'), run('run_p1', 'msg_p1', 'bot_pipeline', 'done'), run('run_p2', 'msg_p2', 'bot_triage', 'running')],
    steps: [step],
    toolCalls: [call],
    approvals: [],
    artifacts: [],
    attachments: [],
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport: new FixtureTransport() }}>
      <ThreadView />
    </RuntimeProvider>,
  );
}

describe('a lead’s answer, with its teammates’ parts folded under it', () => {
  it('names who worked on it, and leaves the parts out of the flow', () => {
    const html = render();
    expect(html).toMatch(/Worked on by Pipeline and Triage/);
    /* Folded: the part's words are not on the page until it is opened. */
    expect(html).not.toMatch(/PIPELINE PART/);
    /* One row each, saying where each one is. */
    expect(html).toMatch(/team-part is-done/);
    expect(html).toMatch(/team-part is-working/);
    /* Two parts' rows, and no message rows of their own. */
    expect(html.match(/data-message-id="msg_p/g) ?? []).toHaveLength(0);
  });

  it('says what a working part is doing, in plain words', () => {
    expect(render()).toMatch(/Searched[^<]*…/);
  });

  it("a part's question is answerable in its row, until the person writes", () => {
    const open = render([], true);
    expect(open).toMatch(/team-part__ask/);
    expect(open).toMatch(/aria-label="Which region first\?"/);
    expect(open).not.toMatch(/class="ask is-answered"/);
    expect(open.match(/<button[^>]*class="ask__choice"[^>]*>/g)?.every((b) => !b.includes('disabled'))).toBe(true);
    const answered = render([message('msg_h2', { authorKind: 'human', authorId: 'user', bodyMd: 'North', triggerDepth: 0 })], true);
    expect(answered).toMatch(/class="ask is-answered"/);
    expect(answered).toMatch(/ask__choice is-picked/);
  });

  it('while the lead works, the box takes more for it, with Stop for Send; and offers no @-mention list', () => {
    const html = render();
    expect(html).toMatch(/placeholder="Add something while [^"]+ works…"/);
    expect(html).toMatch(/class="composer__stop" aria-label="Stop" aria-keyshortcuts="Escape"/);
    expect(html).toContain('role="timer"');
    expect(html).not.toContain('class="mentions"');
    expect(html).not.toContain('aria-autocomplete');
  });
});

describe('partStatus', () => {
  const m = { bodyMd: '', ask: null };
  it('reads a run as a person would', () => {
    expect(partStatus(m, { status: 'awaiting_approval' }, null)).toEqual({ label: 'Needs you', tone: 'wait' });
    expect(partStatus(m, { status: 'failed' }, null).label).toBe('Couldn’t finish');
    expect(partStatus(m, { status: 'running' }, 'Read the invoices…').label).toBe('Read the invoices…');
    expect(partStatus(m, { status: 'running' }, null).label).toBe('Working on it…');
    expect(partStatus({ bodyMd: 'x', ask: null }, { status: 'done' }, null)).toEqual({ label: 'Done', tone: 'done' });
  });
});
