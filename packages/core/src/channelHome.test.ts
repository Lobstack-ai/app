import { describe, expect, it } from 'vitest';
import {
  channelOverview,
  endingQuestion,
  lastSpeaker,
  latestToolStep,
  memberActivities,
  OVERVIEW_THREADS,
  openQuestion,
  waitingItems,
} from './channelHome.js';
import { offerAsk } from './channelOffer.js';
import { CHANNEL_TEAM_DEFAULTS, type Approval, type Channel, type Message, type Run, type Thread } from './domain.js';

const at = (n: number): string => new Date(Date.UTC(2026, 9, 1, 9, 0, n)).toISOString();
let seq = 0;

function msg(threadId: string, who: 'human' | 'bot' | 'system', body: string, extra: Partial<Message> = {}): Message {
  seq += 1;
  return {
    id: `msg_${seq}`,
    threadId,
    authorKind: who,
    authorId: who === 'human' ? 'user' : who === 'bot' ? 'bot_ledger' : 'system',
    bodyMd: body,
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: who === 'bot' ? 1 : 0,
    createdAt: at(seq),
    ...extra,
  };
}

function thread(id: string, title: string, n = 0, extra: Partial<Thread> = {}): Thread {
  return { id, channelId: 'ch_ops', title, runtimeSessionId: null, botId: 'bot_ledger', status: 'open', createdAt: at(n), lastActiveAt: at(n), skillHintDismissedAt: null, ...extra };
}

function approval(id: string, threadId: string, botId: string, n: number, state: Approval['state'] = 'pending'): Approval {
  return { id, runId: `run_${id}`, threadId, botId, state, createdAt: at(n), intention: 'Send an email', kind: 'tool' } as unknown as Approval;
}

function run(id: string, threadId: string, botId: string, status: Run['status'], n: number): Run {
  return { id, messageId: `msg_${id}`, threadId, botId, status, startedAt: at(n) } as unknown as Run;
}

describe('the question a reply ends on', () => {
  it('is the last sentence of the last line, when it ends in "?"', () => {
    expect(endingQuestion('The summary is ready.\n\nWhere should it go?')).toBe('Where should it go?');
    expect(endingQuestion('Done. **Want me to send it?**')).toBe('Want me to send it?');
    expect(endingQuestion('Is it this one? Or that one?')).toBe('Or that one?');
    expect(endingQuestion('Done. Anything else')).toBeNull();
    expect(endingQuestion('Is it ready?\n\nIt is.')).toBeNull();
    expect(endingQuestion('')).toBeNull();
  });

  it('is cut to one short line', () => {
    const q = endingQuestion(`${'word '.repeat(80)}ok?`)!;
    expect(q.length).toBeLessThanOrEqual(200);
    expect(q.endsWith('…')).toBe(true);
  });
});

describe('an open question', () => {
  it('a reply with choices, with its choices', () => {
    const h = [msg('th', 'human', 'Send the summary'), msg('th', 'bot', 'Ready.\n\nWhere should it go?', { ask: { question: 'Where should it go?', choices: ['Email', 'Post it'] } })];
    expect(openQuestion(h)).toMatchObject({ messageId: h[1]!.id, botId: 'bot_ledger', question: 'Where should it go?', choices: ['Email', 'Post it'] });
  });

  it('a reply ending in "?", answered in words', () => {
    const h = [msg('th', 'human', 'Month end?'), msg('th', 'bot', 'Mostly fine.\n\nWant me to re-run the export?')];
    expect(openQuestion(h)).toMatchObject({ question: 'Want me to re-run the export?', choices: [] });
  });

  it('gone once the person answers', () => {
    const h = [msg('th', 'bot', 'Want me to re-run the export?'), msg('th', 'human', 'Yes')];
    expect(openQuestion(h)).toBeNull();
  });

  it('never an offer, a question to a teammate, or a reply still being written', () => {
    const offer = msg('th', 'bot', 'I can draft follow-ups. Want me to?', { authorId: 'bot_sales', ask: offerAsk('I can draft follow-ups. Want me to?') });
    expect(openQuestion([msg('th', 'bot', 'Two are late.'), offer])).toBeNull();
    expect(openQuestion([msg('th', 'bot', '**@Ben** could you check this?', { askedBotId: 'bot_ben' })])).toBeNull();
    const writing = msg('th', 'bot', 'Should I');
    expect(openQuestion([{ ...writing, bodyMd: 'Is it?' }], new Set([writing.id]))).toBeNull();
  });

  it('reads past team-run parts and system notices to the answer people see', () => {
    const lead = msg('th', 'bot', 'All in order. Shall I send it?');
    const part = msg('th', 'bot', 'My part is done.', { authorId: 'bot_triage', partOf: lead.id });
    const notice = msg('th', 'system', 'Pipeline was not called.');
    expect(openQuestion([lead, part, notice])?.messageId).toBe(lead.id);
  });

  it("a teammate's part that asked on a card is waiting, until the person writes", () => {
    const lead = msg('th', 'bot', 'Books are fine; Pipeline needs one thing from you.');
    const part = msg('th', 'bot', 'Which region first?', { authorId: 'bot_sales', partOf: lead.id, ask: { question: 'Which region first?', choices: ['North', 'South'] } });
    expect(openQuestion([msg('th', 'human', 'Check both'), lead, part])).toMatchObject({ messageId: part.id, botId: 'bot_sales', choices: ['North', 'South'] });
    expect(openQuestion([lead, part, msg('th', 'human', 'North')])).toBeNull();
    /* A part that only ends in "?" is the lead's to pass on. */
    expect(openQuestion([lead, { ...part, ask: null }])).toBeNull();
  });

  it('who spoke last', () => {
    expect(lastSpeaker([])).toBeNull();
    expect(lastSpeaker([msg('th', 'bot', 'hi'), msg('th', 'human', 'yo')])).toBe('person');
    expect(lastSpeaker([msg('th', 'human', 'yo'), msg('th', 'bot', 'hi')])).toBe('bot_ledger');
  });
});

describe('waiting on you', () => {
  const threads = [thread('th_a', 'Month-end check', 1), thread('th_b', 'Payday', 2)];

  it("lists this channel's pending approvals first, then questions, newest first", () => {
    const items = waitingItems({
      threads,
      approvals: [
        approval('apr_1', 'th_a', 'bot_repo', 1),
        approval('apr_2', 'th_b', 'bot_repo', 5),
        approval('apr_other', 'th_elsewhere', 'bot_repo', 9),
        approval('apr_done', 'th_a', 'bot_repo', 9, 'granted'),
      ],
      histories: new Map([
        ['th_a', [msg('th_a', 'bot', 'Shall I re-run it?')]],
        ['th_b', [msg('th_b', 'bot', 'Done.')]],
      ]),
    });
    expect(items.map((i) => (i.kind === 'approval' ? i.approval.id : i.messageId))).toEqual(['apr_2', 'apr_1', expect.stringMatching(/^msg_/)]);
    expect(items[0]).toMatchObject({ kind: 'approval', threadTitle: 'Payday' });
    expect(items[2]).toMatchObject({ kind: 'question', threadId: 'th_a', threadTitle: 'Month-end check', question: 'Shall I re-run it?' });
  });
});

describe('what each member is doing here', () => {
  const threads = [thread('th_a', 'Month-end check'), thread('th_b', 'Payday')];

  it('a run on your yes wins, then the newest; runs elsewhere and non-members do not count', () => {
    const got = memberActivities({
      memberIds: ['bot_ledger', 'bot_repo', 'bot_sales'],
      threads,
      liveRuns: [
        run('r1', 'th_a', 'bot_ledger', 'running', 1),
        run('r2', 'th_b', 'bot_ledger', 'running', 5),
        run('r3', 'th_a', 'bot_repo', 'awaiting_approval', 1),
        run('r4', 'th_b', 'bot_repo', 'running', 9),
        run('r5', 'th_dm', 'bot_sales', 'running', 9),
        run('r6', 'th_a', 'bot_stranger', 'running', 9),
      ],
      latestStep: (id) => (id === 'r2' ? { summary: 'stripe/list_payouts', call: { server: 'stripe', tool: 'list_payouts', argsJson: '{}' } } : null),
    });
    expect(got.get('bot_ledger')).toMatchObject({ runId: 'r2', threadTitle: 'Payday', state: 'working', label: 'stripe/list_payouts', call: { tool: 'list_payouts' } });
    expect(got.get('bot_repo')).toMatchObject({ runId: 'r3', state: 'waiting', label: '', call: null });
    expect(got.has('bot_sales')).toBe(false);
    expect(got.has('bot_stranger')).toBe(false);
  });

  it("a run's latest tool step, with its call", () => {
    expect(
      latestToolStep(
        [
          { id: 's1', kind: 'tool', summary: 'gmail/read_email', ordinal: 1 },
          { id: 's2', kind: 'tool', summary: 'harness/update_brief', ordinal: 2 },
          { id: 's3', kind: 'model', summary: 'thinking', ordinal: 3 },
        ],
        [{ stepId: 's2', server: 'harness', tool: 'update_brief', argsJson: '{"add":{"kind":"question"}}' }],
      ),
    ).toEqual({ summary: 'harness/update_brief', call: { server: 'harness', tool: 'update_brief', argsJson: '{"add":{"kind":"question"}}' } });
    expect(latestToolStep([], [])).toBeNull();
  });
});

describe('the whole overview', () => {
  const channel: Channel = { id: 'ch_ops', workspaceId: 'ws', kind: 'channel', name: '#ops', ...CHANNEL_TEAM_DEFAULTS, memberBotIds: ['bot_ledger', 'bot_repo'], archived: false, createdAt: at(0) };

  it('recent conversations newest first (archived out), who spoke last, and counts per member', () => {
    const many = Array.from({ length: OVERVIEW_THREADS + 3 }, (_, i) => thread(`th_${i}`, `T${i}`, i));
    many.push(thread('th_gone', 'Gone', 999, { status: 'archived' }));
    const q = msg('th_22', 'bot', 'Shall I?', { authorId: 'bot_repo' });
    const o = channelOverview({
      channel,
      memberIds: ['bot_ledger', 'bot_repo'],
      threads: many,
      histories: new Map([['th_22', [msg('th_22', 'human', 'go'), q]], ['th_0', [msg('th_0', 'bot', 'Shall I?')]]]),
      approvals: [approval('apr_1', 'th_0', 'bot_ledger', 1)],
      liveRuns: [],
      latestStep: () => null,
    });
    expect(o.threads).toHaveLength(OVERVIEW_THREADS);
    expect(o.threads[0]).toMatchObject({ thread: { id: 'th_22' }, lastBy: 'bot_repo' });
    expect(o.threads.some((t) => t.thread.id === 'th_gone')).toBe(false);
    /* th_0 is past the recent 20: its approval still counts, its question is not looked for. */
    expect(o.waiting.map((w) => w.kind)).toEqual(['approval', 'question']);
    expect(o.members).toEqual([
      { botId: 'bot_ledger', activity: null, waiting: 1 },
      { botId: 'bot_repo', activity: null, waiting: 1 },
    ]);
  });
});
