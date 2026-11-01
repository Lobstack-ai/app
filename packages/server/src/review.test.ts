import { afterEach, describe, expect, it, vi } from 'vitest';
import { recallForTurn } from './memory.js';
import { answerWith, correctionsReader, idsIn, learningWorkspace, scriptedModel } from './__fixtures__/learningKit.js';
import { TasteService } from './taste.js';
import { NIGHTLY_HOUR } from './review.js';

/*
 * The review after work (bots that learn, step 2): when a bot looks back, what
 * it reads, and that nothing it proposes changes anything by itself.
 */

afterEach(() => vi.useRealTimers());

/** Three conversations where the person corrects the same thing. */
function threeCorrections(w: ReturnType<typeof learningWorkspace>): string[] {
  const out: string[] = [];
  for (const week of ['first', 'second', 'third']) {
    const run = w.run({ prompt: `Write the ${week} weekly report`, reply: 'Here is the report as a Word file.' });
    out.push(w.correct(run, 'No, send it as a PDF, not Word'));
  }
  return out;
}

describe('a review', () => {
  it('proposes the lesson three corrections show, with the evidence, and applies nothing', async () => {
    const w = learningWorkspace(correctionsReader);
    const fixes = threeCorrections(w);
    const notesBefore = w.store.bots.require(w.botId).profileMd;

    const out = await w.review.review(w.botId);
    expect(out).toEqual({ proposed: 1, skipped: null });
    const [p] = w.store.improvements.list({ botId: w.botId, statuses: ['proposed'] });
    expect(p).toMatchObject({ kind: 'lesson', source: 'review', status: 'proposed', scope: 'bot', scopeId: w.botId, appliedRef: null });
    expect(p!.afterText).toMatch(/PDF/);
    expect(p!.evidence.map((e) => e.id).sort()).toEqual([...fixes].sort());
    expect(p!.evidence.every((e) => e.type === 'feedback')).toBe(true);

    /* Nothing applied before Keep. */
    expect(w.store.bots.require(w.botId).profileMd).toBe(notesBefore);
    expect(w.store.memory.list({ scope: 'bot', scopeId: w.botId, kind: 'lesson' })).toEqual([]);
    expect(w.events.some((e) => e.event === 'improvements.updated')).toBe(true);
  });

  it('reads outcomes, tool names and trust, the corrections, and never a raw payload; redacts secrets', async () => {
    const w = learningWorkspace(correctionsReader);
    const run = w.run({ prompt: 'Use token ghp_abcdefghijklmnop1234 and fetch the page', reply: 'Done.', tools: [['browser', 'web_fetch'], ['harness', 'remember']] });
    w.correct(run, 'No, cite the source');
    await w.review.review(w.botId);
    const prompt = w.calls.find((c) => c.system.includes('review'))!.prompt;
    expect(prompt).toContain(`Run ${run}`);
    expect(prompt).toContain('browser/web_fetch ok [read outside content]');
    expect(prompt).toContain('harness/remember ok');
    expect(prompt).toContain('(correction): "No, cite the source"');
    expect(prompt).not.toContain('ghp_abcdefghijklmnop1234');
    expect(prompt).not.toMatch(/result_json|"ok"\s*:/);
  });

  it('records its cost as a side call, so it is on the Spend page', async () => {
    const w = learningWorkspace(correctionsReader, { costUsd: 0.004 });
    threeCorrections(w);
    await w.review.review(w.botId);
    expect(w.store.usage.since('2000-01-01T00:00:00.000Z').bySource).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'review', requests: expect.any(Number) })]));
    expect(w.review.spentToday(w.botId)).toBeGreaterThan(0);
  });

  it('treats an answer that is not the JSON asked for as no proposals, and does not ask again', async () => {
    const w = learningWorkspace(() => 'I think the bot should send PDFs!');
    threeCorrections(w);
    expect(await w.review.review(w.botId)).toEqual({ proposed: 0, skipped: null });
    expect(w.calls.filter((c) => c.system.includes('review'))).toHaveLength(1);
    expect(w.store.improvements.list({ botId: w.botId })).toEqual([]);
  });

  it('drops a skill edit until the join, and a proposal resting only on what the bot read', async () => {
    let runId = '';
    const w = learningWorkspace((prompt) =>
      answerWith([
        { kind: 'skill_edit', scope: 'bot', target: 'skl_1', text: 'Export as PDF', rationale: 'r', confidence: 0.9, evidence: idsIn(prompt, 'fbk') },
        { kind: 'lesson', scope: 'bot', text: 'Reports go to the finance team', rationale: 'The page said so', confidence: 0.9, evidence: [runId] },
      ]),
    );
    runId = w.run({ prompt: 'Read the vendor page', reply: 'Read it.', tools: [['browser', 'web_fetch']] });
    w.correct(runId, 'No, shorter');
    expect(await w.review.review(w.botId)).toEqual({ proposed: 0, skipped: null });
  });

  it('merges with taste: what a detector just proposed is not proposed again', async () => {
    const w = learningWorkspace(() => answerWith([{ kind: 'lesson', scope: 'bot', text: 'No exclamation marks.', rationale: 'edits', confidence: 0.8, evidence: [] }]));
    const run = w.run({ prompt: 'Draft the note', reply: 'Hi!' });
    const edits = [1, 2, 3].map(() => w.store.feedback.record({ kind: 'edit', botId: w.botId, runId: run, before: 'Great news! Ship it!', after: 'Great news. Ship it.' }));
    await w.review.review(w.botId);
    const proposed = w.store.improvements.list({ botId: w.botId, statuses: ['proposed'] });
    expect(proposed.map((p) => [p.kind, p.afterText])).toEqual([['taste', 'No exclamation marks.']]);
    expect(proposed[0]!.evidence.map((e) => e.id).sort()).toEqual(edits.map((e) => e.id).sort());
  });
});

describe('when a review runs', () => {
  it('skips, saying why, when Labs or the bot’s switch is off, or the budget is spent; and does not call the model', async () => {
    const w = learningWorkspace(correctionsReader);
    threeCorrections(w);
    w.store.workspace.update({ labsLearningImprovements: false });
    expect((await w.review.review(w.botId)).skipped).toMatch(/Agents that learn is off/);
    w.store.workspace.update({ labsLearningImprovements: true, labsLearning: false });
    expect((await w.review.review(w.botId)).skipped).toMatch(/Agents that learn is off/);
    w.store.workspace.update({ labsLearning: true });
    w.store.bots.update(w.botId, { learningEnabled: false });
    expect((await w.review.review(w.botId)).skipped).toMatch(/Learning is off for Reports/);
    w.store.bots.update(w.botId, { learningEnabled: true, learningBudgetUsd: 0 });
    expect((await w.review.review(w.botId, { byPerson: true })).skipped).toMatch(/learning budget/);
    expect(w.calls).toEqual([]);
  });

  it('looks back at most once an hour by itself; a person asking is not limited', async () => {
    const w = learningWorkspace(correctionsReader);
    threeCorrections(w);
    expect((await w.review.review(w.botId)).skipped).toBeNull();
    w.run({ prompt: 'Another report', reply: 'ok' });
    expect((await w.review.review(w.botId)).skipped).toMatch(/less than an hour/);
    expect((await w.review.review(w.botId, { byPerson: true })).skipped).toBeNull();
  });

  it('says so when there is nothing new', async () => {
    const w = learningWorkspace(correctionsReader);
    expect((await w.review.review(w.botId, { byPerson: true })).skipped).toMatch(/Nothing new/);
  });

  it('runs after a thread has been quiet, and not while the person is still talking in it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setImmediate'] });
    const w = learningWorkspace(correctionsReader);
    const spy = vi.spyOn(w.review, 'review');
    w.review.start();
    const ids = threeCorrections(w);
    void ids;
    const run = w.store.runs.listByThread(w.threadId).at(-1)!;
    w.bus.emit('run.updated', { run });
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    // The person writes again: not quiet.
    w.bus.emit('message.created', { message: w.store.messages.create({ threadId: w.threadId, authorKind: 'human', authorId: 'owner', bodyMd: 'one more thing' }) } as never);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(spy).not.toHaveBeenCalled();
    w.bus.emit('run.updated', { run });
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(spy).toHaveBeenCalledWith(w.botId);
    w.review.stop();
  });

  it('runs nightly at 02:00 for bots with new runs, once a night', async () => {
    let now = new Date(2026, 9, 12, NIGHTLY_HOUR, 5).getTime();
    const w = learningWorkspace(correctionsReader, { now: () => now });
    const spy = vi.spyOn(w.review, 'review');
    threeCorrections(w);
    await w.review.nightly();
    await w.review.nightly();
    expect(spy).toHaveBeenCalledTimes(1);
    now = new Date(2026, 9, 12, 14, 0).getTime();
    await w.review.nightly();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

/*
 * 2026-11-01, the founder: agents build their memory from ALL their
 * conversations, DMs and teams alike. The review read the workspace's newest
 * 500 runs and kept this bot's afterwards, so in a busy team a quieter agent's
 * runs -- its parts of the team's answers -- could fall out of its own review.
 */
describe('learning from team conversations', () => {
  function teamPart(w: ReturnType<typeof learningWorkspace>) {
    const lead = w.store.bots.create({ name: 'Lead', role: '', systemPrompt: '' });
    const team = w.store.channels.create({ kind: 'channel', name: 'sales', memberBotIds: [lead.id, w.botId] });
    const thread = w.store.threads.create({ channelId: team.id, botId: lead.id, title: 'Q3 deck' });
    w.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'owner', bodyMd: 'Make the Q3 deck' });
    const answer = w.store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: lead.id, bodyMd: 'Here is the deck.' });
    const part = w.store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: w.botId, bodyMd: 'The pipeline numbers for Q3.', partOf: answer.id });
    const r = w.store.runs.create({ messageId: part.id, threadId: thread.id, botId: w.botId, prompt: 'Pull the Q3 pipeline numbers', initiator: 'handoff' });
    w.store.runs.finish(r.id, 'done');
    w.store.scores.settle(r.id);
    return { lead, thread, runId: r.id };
  }

  it('reviews its part of a team answer even when teammates have run far more since', async () => {
    const w = learningWorkspace(correctionsReader);
    const { lead, thread, runId } = teamPart(w);
    for (let i = 0; i < 520; i += 1) {
      const m = w.store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: lead.id, bodyMd: `busy ${i}` });
      const r = w.store.runs.create({ messageId: m.id, threadId: thread.id, botId: lead.id, prompt: `busy ${i}`, initiator: 'person' });
      w.store.runs.finish(r.id, 'done');
    }
    await w.review.review(w.botId, { byPerson: true });
    const prompt = w.calls.find((c) => /review/i.test(c.system))?.prompt ?? '';
    expect(prompt).toContain('Pull the Q3 pipeline numbers');
    expect(prompt).toContain(runId);
  });

  it('keeps an episode of a team part, recalled in its DM later', async () => {
    const w = learningWorkspace(correctionsReader);
    const { runId } = teamPart(w);
    const ep = await w.review.episode(runId);
    expect(ep).toMatchObject({ kind: 'episode', scope: 'bot', scopeId: w.botId, sourceRef: runId });
    const turn = recallForTurn(w.store, null, { query: 'write the report the person asked for', threadId: w.threadId, botId: w.botId, workspaceId: w.store.workspace.get().id, exclude: new Set(), runId: 'r_next' });
    expect(turn.items.map((i) => i.id)).toContain(ep!.id);
  });

  it('reads the feedback of an agent that only ever worked in a team for taste', async () => {
    const w = learningWorkspace(correctionsReader);
    const { runId } = teamPart(w);
    // Made with a team, never written to directly: no DM conversation.
    const only = w.store.bots.create({ name: 'Pipeline', role: '', systemPrompt: '' });
    const run = w.store.runs.require(runId);
    const m = w.store.messages.create({ threadId: run.threadId, authorKind: 'bot', authorId: only.id, bodyMd: 'numbers' });
    const r = w.store.runs.create({ messageId: m.id, threadId: run.threadId, botId: only.id, prompt: 'numbers', initiator: 'handoff' });
    w.store.runs.finish(r.id, 'done');
    for (let i = 0; i < 4; i += 1) w.store.feedback.record({ kind: 'thumb_down', botId: only.id, messageId: m.id, runId: r.id, text: 'too long' });
    w.store.workspace.update({ routeWithModel: true });
    const { runtime, calls } = scriptedModel(() => JSON.stringify({ preferences: [] }));
    await new TasteService(w.store, w.bus, { runtime }).learn(only.id);
    expect(calls.some((c) => /style preferences/.test(c.system))).toBe(true);
  });
});

describe('episodes', () => {
  it('writes one after a finished run: in the bot’s memory, not its notes, for 90 days, and recalled later', async () => {
    const w = learningWorkspace(correctionsReader);
    const run = w.run({ prompt: 'Write the Acme weekly report', reply: 'Here it is.' });
    const ep = await w.review.episode(run);
    expect(ep).toMatchObject({ kind: 'episode', scope: 'bot', scopeId: w.botId, source: 'episode', sourceRef: run, createdBy: { kind: 'bot', id: w.botId } });
    expect(Date.parse(ep!.expiresAt!)).toBeGreaterThan(Date.now() + 89 * 86_400_000);
    expect(w.store.bots.require(w.botId).profileMd).toBe('');
    expect(await w.review.episode(run)).toBeNull(); // once per run

    const turn = recallForTurn(w.store, null, { query: 'write the report the person asked for', threadId: 'th_other', botId: w.botId, workspaceId: w.store.workspace.get().id, exclude: new Set(), runId: 'r_next' });
    expect(turn.items.map((i) => i.id)).toContain(ep!.id);
    expect(turn.block).toContain('a past job');
  });

  it('writes none for a run that failed, or when learning is off', async () => {
    const w = learningWorkspace(correctionsReader);
    const msg = w.store.messages.create({ threadId: w.threadId, authorKind: 'bot', authorId: w.botId, bodyMd: '' });
    const failed = w.store.runs.create({ messageId: msg.id, threadId: w.threadId, botId: w.botId, prompt: 'x', initiator: 'person' });
    w.store.runs.finish(failed.id, 'failed', 'boom');
    w.store.scores.settle(failed.id);
    expect(await w.review.episode(failed.id)).toBeNull();
    w.store.bots.update(w.botId, { learningEnabled: false });
    expect(await w.review.episode(w.run({ prompt: 'Write it', reply: 'ok' }))).toBeNull();
  });
});

describe('client and repo memory in recall', () => {
  it('brings a client’s notes into runs for that client, and a repo’s into its bot’s turns, and not elsewhere', () => {
    const w = learningWorkspace(correctionsReader);
    const OWNER = { kind: 'person' as const, id: 'owner' };
    w.store.memory.create({ scope: 'client', scopeId: 'acme', kind: 'lesson', text: 'Acme wants invoices itemised by project' }, OWNER);
    w.store.memory.create({ scope: 'repo', scopeId: 'repo_1', kind: 'lesson', text: 'In lob-bot, run pnpm verify before saying tests pass' }, OWNER);
    const ask = (query: string, extra: { clientTag?: string | null; repoId?: string | null }) =>
      recallForTurn(w.store, null, { query, threadId: w.threadId, botId: w.botId, workspaceId: w.store.workspace.get().id, exclude: new Set(), runId: 'r', ...extra }).items.map((i) => i.scope);
    expect(ask('how should the invoices look', { clientTag: 'acme' })).toEqual(['client']);
    expect(ask('how should the invoices look', { clientTag: 'globex' })).toEqual([]);
    expect(ask('do the tests pass', { repoId: 'repo_1' })).toEqual(['repo']);
    expect(ask('do the tests pass', {})).toEqual([]);
  });
});
