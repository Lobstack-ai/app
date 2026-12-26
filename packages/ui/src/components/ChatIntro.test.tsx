import { BOT_TEMPLATES, CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Thread } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ThreadView } from './Thread.js';
import { applyAnswer, introTurns } from './ChatIntro.js';
import { answerIntro, bindIntro, introFor, resetIntros, startIntro, type IntroAnswer } from '../lib/chatIntro.js';
import { freeName, jobTemplate, starterJob, topJobs } from '../lib/starterJobs.js';
import { startJobAgent } from '../views/FirstBot.js';
import { onComposerFill, takeQueuedFill } from '../lib/composerFill.js';
import { Welcome, WELCOME_SCREEN } from './Welcome.js';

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
  it('opens on a hello with the first task typed below and no naming question (UX 7)', () => {
    const { store, actions, transport } = setup();
    startIntro(bot.id, job.id, bot.name);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ThreadView />
      </RuntimeProvider>,
    );
    expect(html).not.toContain('What would you like to call me?');
    expect(html).not.toContain('is fine');
    expect(html).not.toContain('Call it something else');
    expect(html).toContain('I typed a first task for you in the message box below');
    expect(html).toContain('click my name at the top');
    expect(html).toContain('Getting started');
    // In place of the "Meet {name}" card, not as well as it.
    expect(html).not.toContain('What it can do');
  });

  it('asks with the one ask card every question uses (UX 9), not pills', () => {
    const { store, actions, transport } = setup();
    store.set({ catalog: [{ kind: 'linear', label: 'Linear', status: 'available' } as never] });
    startIntro(bot.id, job.id, bot.name);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ThreadView />
      </RuntimeProvider>,
    );
    expect(html).toContain('class="ask"');
    expect(html).not.toContain('class="qr"');
    expect(html).toContain('>Connect Linear</span>');
    // Typing does not answer the intro, and focus is not on the card: no hint to promise.
    expect(html).not.toContain('ask__hint');
  });

  it('walks through what it can do, the app it works best with and what it asks', () => {
    const record = { botId: bot.id, threadId: thread.id, jobId: job.id, firstName: bot.name, answers: [] as IntroAnswer[] };
    const entry = { kind: 'linear', label: 'Linear', status: 'available' } as never;
    const say = (answers: IntroAnswer[]) =>
      introTurns({ record: { ...record, answers }, bot, job, template, skills: [], entry, connected: false, who: null });

    const first = say([]);
    expect(first.map((t) => t.step)).toEqual(['connect']);
    expect(first[0]!.lines.find((l) => l.bullets)?.bullets).toHaveLength(2);
    expect(first[0]!.choices?.map((c) => c.label)).toEqual(['Connect Linear', 'Skip for now']);

    const asked = say([{ step: 'connect', choice: 'skip' }]);
    expect(asked.map((t) => t.step)).toEqual(['connect', 'schedule']);
    const asks = asked.at(-1)!;
    expect(asks.lines[0]!.text).toContain('I stop and ask you');
    expect(asks.lines[0]!.bullets).toEqual(template.alwaysAsks.slice(0, 3));

    // Answering the schedule is the end: the task was in the box all along.
    const all = say([
      { step: 'connect', choice: 'skip' },
      { step: 'schedule', choice: 'no' },
    ]);
    expect(all.map((t) => t.step)).toEqual(['connect', 'schedule']);
  });

  it('a record answered before UX 7 (name, try) still reads, and is not asked again', () => {
    const old = [{ step: 'name', name: 'Iris' }, { step: 'connect', choice: 'skip' }] as unknown as IntroAnswer[];
    const turns = introTurns({
      record: { botId: bot.id, threadId: thread.id, jobId: job.id, answers: old },
      bot,
      job,
      template,
      skills: [],
      entry: { kind: 'linear', label: 'Linear', status: 'available' } as never,
      connected: false,
      who: null,
    });
    expect(turns.map((t) => t.step)).toEqual(['connect', 'schedule']);
  });

  it('never claims the agent has a computer of its own, and says agents, not bots', () => {
    const turns = introTurns({
      record: { botId: bot.id, threadId: thread.id, jobId: job.id, answers: [{ step: 'connect', choice: 'skip' }, { step: 'schedule', choice: 'no' }] },
      bot,
      job,
      template,
      skills: [],
      entry: undefined,
      connected: false,
      who: null,
    });
    const words = JSON.stringify(turns) + JSON.stringify(WELCOME_SCREEN);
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

  it('answering every step sends no message: a routine, and nothing else', async () => {
    const { actions, calls } = setup();
    startIntro(bot.id, job.id, bot.name);
    const filled: string[] = [];
    const stop = onComposerFill((t) => filled.push(t));
    const ctx = { bot, job, template, entry: undefined };
    await applyAnswer(actions, ctx, { step: 'connect', choice: 'skip' });
    await applyAnswer(actions, ctx, { step: 'schedule', choice: 'yes' });
    stop();

    expect(calls).not.toContain('message.send');
    expect(calls.filter((c) => c.startsWith('message.') || c.startsWith('thread.'))).toEqual([]);
    expect(calls).toContain('routine.create');
    expect(filled).toEqual([]);
    expect(introFor(thread)?.answers.map((a) => a.step)).toEqual(['connect', 'schedule']);
  });

  it('a step is answered once', () => {
    startIntro(bot.id, job.id);
    answerIntro(bot.id, { step: 'connect', choice: 'skip' });
    answerIntro(bot.id, { step: 'connect', choice: 'connect' });
    expect(introFor(thread)?.answers).toEqual([{ step: 'connect', choice: 'skip' }]);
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
  it('is one question: Lob working, above the choice, with nothing to click through first', () => {
    const html = renderToStaticMarkup(<Welcome onDone={() => undefined} onStartJob={async () => ({ ok: true })} />);
    expect(html).toContain('What should your first agent do?');
    expect(html).toContain('Pick one. It asks before it changes anything, and you get a receipt for every job.');
    expect(html).toContain('class="mascot welcome__mark"');
    expect(html).toContain('/avatars/states/working');
    expect(html).toContain('Skip');
    expect(html).not.toContain('>Next<');
    expect(html).not.toContain('>Back<');
  });

  it('the choice is six jobs and one way to a whole team (approved design, 2026-12-15)', () => {
    const html = renderToStaticMarkup(<Welcome onDone={() => undefined} onStartJob={async () => ({ ok: true })} onTeams={() => undefined} />);
    const jobs = html.match(/class="welcome__job"/g) ?? [];
    expect(jobs).toHaveLength(6);
    for (const [ask, blurb] of [
      ['Answer my email', 'Drafts replies; you send'],
      ['Keep my books', 'Budgets, invoices, receipts'],
      ['Research a topic', 'Reads the web, writes it up'],
      ['Fix my code', 'Changes files, runs tests'],
      ['Plan my week', 'Calendar and to-dos'],
      ['Write a post', 'Blog, LinkedIn, newsletter'],
    ]) {
      expect(html).toContain(`>${ask}</span>`);
      expect(html).toContain(`>${blurb}</span>`);
    }
    expect(html).toContain('Or set up a whole team →');
    // The old welcome's four team cards and "See all" are gone.
    expect(html).not.toContain('Start a team');
    expect(html).not.toContain('See all');
  });

});

describe('one agent, one click (UX 7)', () => {
  it('a job makes its agent under its own name and opens its conversation with the first task typed, nothing sent', async () => {
    const { transport, calls } = recording();
    const store = new Store();
    const actions = new Actions(store, transport);
    store.applyBootstrap(await transport.request('system.bootstrap', {} as never));
    const before = store.getSnapshot().bots.map((b) => b.name);
    const pick = starterJob('support-inbox')!;
    const made = await startJobAgent(actions, pick);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    // The job's own name (or the next free one): no question about what to call it.
    expect(made.bot.name).toBe(freeName(jobTemplate(pick).name, before));
    expect(introFor({ id: 'any', botId: made.bot.id })?.jobId).toBe('support-inbox');
    // Its conversation is open, with the task waiting in the box.
    const s = store.getSnapshot();
    expect(s.view.kind).toBe('thread');
    expect(s.thread?.botId).toBe(made.bot.id);
    expect(takeQueuedFill()).toBe(pick.firstTask);
    expect(calls).not.toContain('message.send');
    transport.close();
  });

  it('every welcome job is a starter job', () => {
    expect(topJobs()).toHaveLength(6);
    expect(new Set(topJobs().map((j) => j.id)).size).toBe(6);
    for (const j of topJobs()) expect(starterJob(j.id)).toBe(j);
  });

  it('every welcome job makes its agent from a template and asks for something it writes, never sends', () => {
    for (const j of topJobs()) {
      expect(jobTemplate(j), j.id).toBeDefined();
      expect(j.firstTask, j.id).toMatch(/\[[^\]]+\]/);
      expect(j.firstTask, j.id).toMatch(/document|fix/i);
    }
  });
});
