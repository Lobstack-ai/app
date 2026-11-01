import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Thread } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ThreadView } from './Thread.js';
import { applyAnswer, introTurns, taskTeaser } from './ChatIntro.js';
import { answerIntro, bindIntro, introFor, resetIntros, startIntro, type IntroAnswer } from '../lib/chatIntro.js';
import { jobTemplate, starterJob } from '../lib/starterJobs.js';
import { onComposerFill } from '../lib/composerFill.js';
import { Welcome, WELCOME_SCREENS } from './Welcome.js';

/**
 * The first agent introduces itself in its conversation (simple mode), and
 * none of it reaches the model: it is never a message in the thread, and
 * answering it sends nothing.
 */

const ISO = '2026-10-25T09:00:00.000Z';
const job = starterJob('weekly-report')!;
const template = jobTemplate(job);

const bot: Bot = {
  id: 'bot_1',
  workspaceId: 'ws',
  name: 'Weekly report',
  role: template.role,
  systemPrompt: template.systemPrompt,
  approvalPolicy: 'ask_on_write',
  skillIds: [],
  connectorIds: [],
  thinkingDefault: null,
  budgetUsd: null,
  repoId: null,
  billTo: null,
  avatar: null,
  archived: false,
  createdAt: ISO,
  updatedAt: ISO,
} as unknown as Bot;

const thread: Thread = {
  id: 'th_1',
  channelId: 'ch_1',
  title: '',
  runtimeSessionId: null,
  botId: 'bot_1',
  status: 'open',
  createdAt: ISO,
  lastActiveAt: ISO,
  skillHintDismissedAt: null,
};

/** A transport that writes down every request it is given. */
function recording(): { transport: FixtureTransport; calls: string[] } {
  const transport = new FixtureTransport();
  const calls: string[] = [];
  const request = transport.request.bind(transport);
  (transport as { request: typeof transport.request }).request = ((method: string, params: unknown) => {
    calls.push(method);
    return (request as (m: string, p: unknown) => Promise<unknown>)(method, params);
  }) as typeof transport.request;
  return { transport, calls };
}

function setup(): { store: Store; actions: Actions; transport: FixtureTransport; calls: string[] } {
  const { transport, calls } = recording();
  const store = new Store();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    simple: true,
    bots: [bot],
    channels: [{ id: 'ch_1', workspaceId: 'ws', kind: 'dm', name: bot.name, ...CHANNEL_TEAM_DEFAULTS, memberBotIds: [bot.id], archived: false, createdAt: ISO }],
    view: { kind: 'thread', threadId: thread.id },
  });
  store.openThreadView({ thread, messages: [], runs: [], steps: [], toolCalls: [], approvals: [], artifacts: [], attachments: [] });
  return { store, actions, transport, calls };
}

const g = globalThis as { window?: unknown; document?: unknown };
let hadWindow = false;

beforeEach(() => {
  resetIntros();
  // composerFill dispatches a window event; node has no window.
  hadWindow = 'window' in g;
  if (!hadWindow) g.window = new EventTarget();
});

afterEach(() => {
  resetIntros();
  if (!hadWindow) delete g.window;
});

describe('the first agent introduces itself', () => {
  it('opens on a hello and what to call it, with the default name as a quick reply', () => {
    const { store, actions, transport } = setup();
    startIntro(bot.id, job.id, bot.name);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ThreadView />
      </RuntimeProvider>,
    );
    expect(html).toContain('What would you like to call me?');
    expect(html).toContain('Weekly report is fine');
    expect(html).toContain('Call it something else');
    expect(html).toContain('Getting started');
    // In place of the "Meet {name}" card, not as well as it.
    expect(html).not.toContain('What it can do');
  });

  it('walks through what it can do, the app it works best with, what it asks, and a task to try', () => {
    const record = { botId: bot.id, threadId: thread.id, jobId: job.id, firstName: bot.name, answers: [] as IntroAnswer[] };
    const entry = { kind: 'linear', label: 'Linear', status: 'available' } as never;
    const say = (answers: IntroAnswer[]) =>
      introTurns({ record: { ...record, answers }, bot, job, template, skills: [], entry, connected: false, who: null });

    expect(say([]).map((t) => t.step)).toEqual(['name']);
    const named = say([{ step: 'name', name: 'Iris' }]);
    expect(named.map((t) => t.step)).toEqual(['name', 'connect']);
    expect(named[1]!.lines.find((l) => l.bullets)?.bullets).toHaveLength(2);
    expect(named[1]!.choices?.map((c) => c.label)).toEqual(['Connect Linear', 'Skip for now']);

    const asked = say([{ step: 'name', name: 'Iris' }, { step: 'connect', choice: 'skip' }]);
    const asks = asked.at(-1)!;
    expect(asks.lines[0]!.text).toContain('I stop and ask you');
    expect(asks.lines[0]!.bullets).toEqual(template.alwaysAsks.slice(0, 3));

    const all = say([
      { step: 'name', name: 'Iris' },
      { step: 'connect', choice: 'skip' },
      { step: 'schedule', choice: 'no' },
    ]);
    const last = all.at(-1)!;
    expect(last.step).toBe('try');
    expect(last.choices?.[0]?.label).toBe(`Try: ${taskTeaser(job.firstTask)}`);
    expect(last.lines[0]!.text).toContain('nothing happens until you press Send');
  });

  it('never claims the agent has a computer of its own, and says agents, not bots', () => {
    const turns = introTurns({
      record: { botId: bot.id, threadId: thread.id, jobId: job.id, answers: [{ step: 'name', name: 'x' }, { step: 'connect', choice: 'skip' }, { step: 'schedule', choice: 'no' }] },
      bot,
      job,
      template,
      skills: [],
      entry: undefined,
      connected: false,
      who: null,
    });
    const words = JSON.stringify(turns) + JSON.stringify(WELCOME_SCREENS);
    expect(words).not.toMatch(/its own computer|has its own computer/i);
    expect(words).not.toMatch(/\bbots?\b/i);
  });
});

describe('the intro does not reach the model', () => {
  it('is not a message in the thread: the thread the runtime reads is exactly as empty as before', () => {
    const { store, actions, transport, calls } = setup();
    startIntro(bot.id, job.id, bot.name);
    renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ThreadView />
      </RuntimeProvider>,
    );
    expect(store.getSnapshot().messageIds).toEqual([]);
    expect(calls.filter((c) => c.startsWith('message.'))).toEqual([]);
  });

  it('answering every step sends no message: a rename, a routine, and text in the box', async () => {
    const { actions, calls } = setup();
    startIntro(bot.id, job.id, bot.name);
    const filled: string[] = [];
    const stop = onComposerFill((t) => filled.push(t));
    const ctx = { bot, job, template, entry: undefined };
    await applyAnswer(actions, ctx, { step: 'name', name: 'Iris' });
    await applyAnswer(actions, ctx, { step: 'connect', choice: 'skip' });
    await applyAnswer(actions, ctx, { step: 'schedule', choice: 'yes' });
    await applyAnswer(actions, ctx, { step: 'try', choice: 'task' });
    stop();

    expect(calls).not.toContain('message.send');
    expect(calls.filter((c) => c.startsWith('message.') || c.startsWith('thread.'))).toEqual([]);
    expect(calls).toContain('bot.update');
    // The first task is put in the box, ready to send -- and only that.
    expect(filled).toEqual([job.firstTask]);
    expect(introFor(thread)?.answers.map((a) => a.step)).toEqual(['name', 'connect', 'schedule', 'try']);
  });

  it('a step is answered once', () => {
    startIntro(bot.id, job.id);
    answerIntro(bot.id, { step: 'name', name: 'A' });
    answerIntro(bot.id, { step: 'name', name: 'B' });
    expect(introFor(thread)?.answers).toEqual([{ step: 'name', name: 'A' }]);
  });

  it('lives only in the conversation it first opened in', () => {
    startIntro(bot.id, job.id);
    expect(introFor(thread)).not.toBeNull();
    bindIntro(bot.id, thread.id);
    expect(introFor(thread)).not.toBeNull();
    // A later conversation with the same agent has no intro.
    expect(introFor({ ...thread, id: 'th_2' })).toBeNull();
  });
});

describe('the welcome', () => {
  it('is two steps, and starts with Lob meeting you', () => {
    expect(WELCOME_SCREENS.length).toBe(2);
    const html = renderToStaticMarkup(<Welcome onDone={() => undefined} />);
    expect(html).toContain('Meet your agents');
    expect(html).toContain('class="mascot lob--blue is-large welcome__lob"');
    expect(html).toContain('Skip');
    expect(html).toContain('Next');
    expect(html).not.toContain('Back');
    expect(html).not.toContain('<canvas');
  });

  it('ends on the choice: the four teams beside one agent, with Back and no Next', () => {
    const html = renderToStaticMarkup(<Welcome onDone={() => undefined} onStartTeam={async () => ({ ok: true })} initial={1} />);
    expect(html).toContain('Start a team');
    for (const team of ['Sales', 'Finance', 'Support', 'Marketing']) expect(html).toContain(`>${team}</span>`);
    expect(html).toContain('Make one agent');
    expect(html).toContain('Back');
    expect(html).not.toContain('>Next<');
  });

  it('says the agents work on your computer and ask first', () => {
    expect(WELCOME_SCREENS[0]!.lead).toContain('on your computer');
    expect(WELCOME_SCREENS[0]!.lead).toContain('ask before');
  });
});
