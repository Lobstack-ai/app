import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Message, Run, Skill, Step, Thread } from '@harness/core';
import { SKILL_HINT_MIN_TOOL_STEPS } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ThreadView } from './Thread.js';

/**
 * The offer to save a thread as a skill.
 *
 * `shouldSuggestSkill` in core owns the rule and is tested there against every
 * input on its own. What is worth proving here is the wiring: that the counts
 * this view gathers out of a real thread view reach that rule intact, and that
 * the card is drawn — or not — accordingly. The two are easy to get wrong
 * independently of each other, because the rule counts unique tool summaries
 * from successful runs and the view holds steps on a per-run map.
 */

const ISO = '2026-09-03T09:00:00.000Z';

function thread(over: Partial<Thread> = {}): Thread {
  return {
    id: 'th_1',
    channelId: 'ch_1',
    title: 'Check the overnight logs',
    runtimeSessionId: null,
    botId: 'bot_1',
    status: 'open',
    createdAt: ISO,
    lastActiveAt: ISO,
    skillHintDismissedAt: null,
    ...over,
  };
}

function message(id: string, authorKind: Message['authorKind']): Message {
  return {
    id,
    threadId: 'th_1',
    authorKind,
    authorId: authorKind === 'human' ? 'me' : 'bot_1',
    bodyMd: 'something',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: ISO,
  };
}

function run(status: Run['status']): Run {
  return {
    id: 'run_1',
    messageId: 'msg_2',
    threadId: 'th_1',
    botId: 'bot_1',
    status,
    prompt: 'read the logs',
    error: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    startedAt: ISO,
    endedAt: status === 'done' ? ISO : null,
    routineId: null,
    initiator: 'person',
  };
}

/** `n` tool steps with distinct summaries, which is what the rule counts. */
function steps(n: number, summary = (i: number) => `ran step ${i}`): Step[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `st_${i}`,
    runId: 'run_1',
    ordinal: i + 1,
    kind: 'tool' as const,
    summary: summary(i),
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
  }));
}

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

function render(opts: {
  thread?: Thread;
  runs?: Run[];
  steps?: Step[];
  messages?: Message[];
  skills?: Skill[];
  /** The conversation's channel: a DM (the default) or a team. */
  kind?: 'dm' | 'channel';
  simple?: boolean;
}): string {
  const store = new Store();
  const actions = new Actions(store, new FixtureTransport());
  const th = opts.thread ?? thread();
  store.set({
    ready: true,
    status: 'open',
    simple: opts.simple ?? false,
    bots: [bot('bot_1', 'Ana')],
    channels: [
      {
        id: 'ch_1',
        workspaceId: 'ws',
        kind: opts.kind ?? 'dm',
        name: opts.kind === 'channel' ? 'sales' : 'Ana',
        ...CHANNEL_TEAM_DEFAULTS,
        memberBotIds: ['bot_1'],
        archived: false,
        createdAt: ISO,
      },
    ],
    skills: opts.skills ?? [],
    view: { kind: 'thread', threadId: th.id },
  });
  store.openThreadView({
    thread: th,
    messages: opts.messages ?? [message('msg_1', 'human'), message('msg_2', 'bot')],
    runs: opts.runs ?? [run('done')],
    steps: opts.steps ?? steps(SKILL_HINT_MIN_TOOL_STEPS),
    toolCalls: [],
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

describe('offering to save a thread as a skill', () => {
  it('offers once a thread has done real work and settled', () => {
    const html = render({});
    expect(html).toMatch(/Keep how this was done\?/);
    expect(html).toMatch(/Not Now/);
  });

  it('says nothing while the bot is still working', () => {
    const html = render({ runs: [run('running')] });
    expect(html).not.toMatch(/Keep how this was done\?/);
  });

  it('says nothing about a thread that has already been declined', () => {
    const html = render({ thread: thread({ skillHintDismissedAt: ISO }) });
    expect(html).not.toMatch(/Keep how this was done\?/);
  });

  it('does not offer to save what this thread already became', () => {
    const skill = {
      id: 'sk_1',
      workspaceId: 'ws',
      slug: 'overnight-logs',
      title: 'Overnight logs',
      description: '',
      body: '',
      version: '',
      author: '',
      license: '',
      category: '',
      tags: [],
      source: 'thread' as const,
      sourcePath: null,
      sourceThreadId: 'th_1',
      currentVersion: 1,
      createdAt: ISO,
      updatedAt: ISO,
    };
    expect(render({ skills: [skill] })).not.toMatch(/Keep how this was done\?/);
  });

  /*
   * The rule counts UNIQUE summaries, matching `distilSkill`, which dedupes
   * them before writing the body. A loop that read the same file forty times
   * is one thing learned and would distil to a one-line skill.
   */
  it('counts a repeated step once, so a loop does not earn the offer', () => {
    const html = render({ steps: steps(SKILL_HINT_MIN_TOOL_STEPS + 6, () => 'read a file') });
    expect(html).not.toMatch(/Keep how this was done\?/);
  });

  it('stays quiet in a thread no person spoke in', () => {
    const html = render({ messages: [message('msg_2', 'bot')] });
    expect(html).not.toMatch(/Keep how this was done\?/);
  });
});

/*
 * The half-decisions (2026-11-01): the one-line "Details" under a finished
 * reply is the default in every conversation, DMs included, in Advanced;
 * Simple shows nothing under it. And a team's conversation has no "Run as a
 * job" and no thinking dial: there they would target an arbitrary agent.
 */
describe('under a finished reply', () => {
  it('is one quiet receipt in a DM, as in a team (it replaced "Details")', () => {
    for (const kind of ['dm', 'channel'] as const) {
      const html = render({ kind });
      expect(html, kind).toContain('run--quiet');
      expect(html, kind).not.toMatch(/>Details</);
      expect(html, kind).toMatch(/class="run__details run__receipt receipt"/);
      expect(html, kind).not.toMatch(/Done · \d+ steps/);
    }
  });

  it('is the same receipt in Simple, and no Details', () => {
    const html = render({ simple: true });
    expect(html).toMatch(/class="run__details run__receipt receipt"/);
    expect(html).not.toMatch(/>Details</);
  });

  /* The conversation design (2026-12-15): what it did folds into one line above the reply, and the receipt comes last. */
  it('folds the steps above the reply, and puts the receipt after it', () => {
    const html = render({});
    const fold = html.indexOf('class="reply-fold__line"');
    const body = html.indexOf('class="msg__body"', fold);
    const receipt = html.indexOf('run__receipt');
    expect(fold).toBeGreaterThan(-1);
    expect(body).toBeGreaterThan(fold);
    expect(receipt).toBeGreaterThan(body);
  });
});

describe('the composer', () => {
  it('offers Run in the background in a DM, and not in a team', () => {
    expect(render({ kind: 'dm' })).toContain('Run in the background');
    const team = render({ kind: 'channel' });
    expect(team).not.toContain('Run in the background');
    expect(team).not.toContain('Thinking:');
  });
});
