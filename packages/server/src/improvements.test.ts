import { describe, expect, it } from 'vitest';
import type { Improvement, MethodResults } from '@harness/core';
import { OWNER } from '@harness/store';
import { learningWorkspace } from './__fixtures__/learningKit.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * Keeping, rejecting and undoing improvements (bots that learn, step 2). The
 * one rule: nothing changes until a person keeps it, and a Keep can be undone
 * for 7 days, leaving memory exactly as it was.
 */

const DAY = 86_400_000;

function kit(now?: () => number) {
  const w = learningWorkspace(() => '{"proposals":[]}', now ? { now } : {});
  const deps = { store: w.store, bus: w.bus, improvements: w.improvements, review: w.review, taste: w.taste } as unknown as RpcDeps;
  const call = <M extends keyof MethodResults>(m: M, p: unknown = {}) => dispatch(m, p, deps) as Promise<MethodResults[M]>;
  const propose = (over: Partial<Parameters<typeof w.store.improvements.propose>[0]> = {}): Improvement =>
    w.store.improvements.propose({
      botId: w.botId,
      scope: 'bot',
      scopeId: w.botId,
      kind: 'lesson',
      afterText: 'Send reports as PDF, not Word.',
      rationale: 'Asked for PDF three times.',
      evidence: [{ type: 'feedback', id: 'fbk_x' }],
      confidence: 0.9,
      source: 'review',
      ...over,
    });
  const notes = () => w.store.bots.require(w.botId).profileMd;
  return { ...w, call, propose, notes };
}

describe('keep', () => {
  it('adds a lesson through the memory repo, with where it came from on the item and its event', async () => {
    const k = kit();
    const p = k.propose();
    expect(k.notes()).toBe('');
    const kept = await k.call('improvements.keep', { id: p.id });
    expect(kept).toMatchObject({ status: 'kept', decidedBy: 'owner' });
    const item = k.store.memory.get(kept.appliedRef!)!;
    expect(item).toMatchObject({ kind: 'lesson', scope: 'bot', source: 'improvement', sourceRef: p.id, confidence: 0.9, evidence: [{ type: 'feedback', id: 'fbk_x' }] });
    expect(k.notes()).toBe('- Send reports as PDF, not Word.');
    expect(k.store.memory.events(item.id)).toMatchObject([{ action: 'create', source: 'improvement', sourceRef: p.id }]);
    expect(k.events.map((e) => e.event)).toEqual(expect.arrayContaining(['memory.changed', 'bot.updated', 'improvements.updated']));
  });

  it('"Edit and keep" applies the person’s words and says it was edited', async () => {
    const k = kit();
    const p = k.propose({ kind: 'memory_add', afterText: 'Acme’s contact is Dana.', scope: 'client', scopeId: 'acme' });
    const kept = await k.call('improvements.keep', { id: p.id, text: 'Acme’s contact is Dana Reyes.' });
    expect(kept).toMatchObject({ status: 'edited', afterText: 'Acme’s contact is Dana Reyes.' });
    expect(k.store.memory.get(kept.appliedRef!)).toMatchObject({ scope: 'client', scopeId: 'acme', kind: 'fact', text: 'Acme’s contact is Dana Reyes.' });
    expect(k.notes()).toBe(''); // a client note is not a line in the bot's notes
  });

  it('edits and forgets the note it targets, keeping its bullet and pin', async () => {
    const k = kit();
    const a = k.store.memory.create({ scope: 'bot', scopeId: k.botId, text: 'Reports go out on Fridays', pinned: true }, OWNER);
    const b = k.store.memory.create({ scope: 'bot', scopeId: k.botId, text: 'Old contact is Sam' }, OWNER);
    const edit = k.propose({ kind: 'memory_edit', targetId: a.id, beforeText: 'Reports go out on Fridays', afterText: 'Reports go out on Thursdays' });
    const forget = k.propose({ kind: 'memory_forget', targetId: b.id, beforeText: 'Old contact is Sam', afterText: 'Old contact is Sam' });
    await k.call('improvements.keep', { id: edit.id });
    await k.call('improvements.keep', { id: forget.id });
    expect(k.notes()).toBe('- [pin] Reports go out on Thursdays');
    expect(k.store.memory.get(b.id)?.forgottenAt).not.toBeNull();
  });

  it('refuses a second decision, and refuses to keep a skill edit before the join', async () => {
    const k = kit();
    const p = k.propose();
    await k.call('improvements.reject', { id: p.id });
    await expect(k.call('improvements.keep', { id: p.id })).rejects.toThrow(/already decided/);
    const skill = k.propose({ kind: 'skill_edit', targetId: 'skl_1', afterText: 'x' });
    await expect(k.call('improvements.keep', { id: skill.id })).rejects.toThrow(/cannot be kept yet/);
  });

  it('"Keep all from this bot" keeps new notes and lessons only', async () => {
    const k = kit();
    const target = k.store.memory.create({ scope: 'bot', scopeId: k.botId, text: 'Ships on Fridays' }, OWNER);
    const add = k.propose({ kind: 'memory_add', afterText: 'Fiscal year starts in February.' });
    const lesson = k.propose();
    const edit = k.propose({ kind: 'memory_edit', targetId: target.id, afterText: 'Ships on Thursdays' });
    const skill = k.propose({ kind: 'skill_edit', targetId: 'skl_1', afterText: 'x' });
    const { kept } = await k.call('improvements.keepAll', { botId: k.botId });
    expect(kept.map((i) => i.id).sort()).toEqual([add.id, lesson.id].sort());
    expect(k.store.improvements.get(edit.id)?.status).toBe('proposed');
    expect(k.store.improvements.get(skill.id)?.status).toBe('proposed');
  });

  it('keeps a taste card from the Improvements list the way the Taste panel does', async () => {
    const k = kit();
    const fb = [1, 2, 3].map(() => k.store.feedback.record({ kind: 'edit', botId: k.botId, before: 'Hi!', after: 'Hi' }));
    const t = k.store.feedback.propose({ scope: 'bot', botId: k.botId, text: 'No exclamation marks.', evidence: fb.map((f) => f.id), source: 'no-exclamations' });
    const kept = await k.call('improvements.keep', { id: t.id });
    expect(kept).toMatchObject({ kind: 'taste', status: 'kept' });
    expect(k.store.memory.get(kept.appliedRef!)).toMatchObject({ kind: 'taste', pinned: true, sourceRef: t.id });
    expect(k.store.feedback.proposal(t.id)?.status).toBe('kept');
  });
});

describe('undo', () => {
  it('puts memory back exactly as it was, for every kind', async () => {
    const k = kit();
    const keep = (k as ReturnType<typeof kit>);
    const a = keep.store.memory.create({ scope: 'bot', scopeId: keep.botId, text: 'Reports go out on Fridays' }, OWNER);
    const b = keep.store.memory.create({ scope: 'bot', scopeId: keep.botId, text: 'Old contact is Sam' }, OWNER);
    const before = keep.notes();
    const items = keep.store.memory.list({ scope: 'bot', scopeId: keep.botId }).map((i) => [i.id, i.text]);

    const add = await keep.call('improvements.keep', { id: keep.propose().id });
    const edit = await keep.call('improvements.keep', { id: keep.propose({ kind: 'memory_edit', targetId: a.id, afterText: 'Reports go out on Thursdays' }).id });
    const forget = await keep.call('improvements.keep', { id: keep.propose({ kind: 'memory_forget', targetId: b.id, afterText: 'Old contact is Sam' }).id });
    expect(keep.notes()).not.toBe(before);

    for (const i of [forget, edit, add]) expect(await keep.call('improvements.undo', { id: i.id })).toMatchObject({ status: 'undone' });
    expect(keep.notes().split('\n').sort()).toEqual(before.split('\n').sort());
    expect(keep.store.memory.list({ scope: 'bot', scopeId: keep.botId }).map((i) => [i.id, i.text]).sort()).toEqual(items.sort());
    /* The trail says what undid what. */
    expect(keep.store.memory.events(a.id).filter((e) => e.sourceRef === edit.id).map((e) => e.action)).toEqual(['edit', 'edit']);
    await expect(keep.call('improvements.undo', { id: add.id })).rejects.toThrow(/Only a kept suggestion/);
  });

  it('is refused after 7 days', async () => {
    let now = Date.now();
    const k = kit(() => now);
    const kept = await k.call('improvements.keep', { id: k.propose().id });
    now += 7 * DAY + 60_000;
    await expect(k.call('improvements.undo', { id: kept.id })).rejects.toThrow(/more than 7 days/);
  });
});

describe('expiry', () => {
  it('expires what waited more than 14 days, and only that', () => {
    const k = kit();
    const old = k.propose({ createdAt: new Date(Date.now() - 15 * DAY).toISOString() });
    const young = k.propose({ afterText: 'Lead with the number.', createdAt: new Date(Date.now() - 13 * DAY).toISOString() });
    expect(k.improvements.expire().map((i) => i.id)).toEqual([old.id]);
    expect(k.store.improvements.get(young.id)?.status).toBe('proposed');
  });
});

describe('improvements.* protocol', () => {
  it('lists what waits and what was decided, with where each piece of evidence leads', async () => {
    const k = kit();
    const runId = k.run({ prompt: 'Write the weekly report', reply: 'Here it is as a Word file.' });
    const fbk = k.correct(runId, 'No, as a PDF please');
    const p = k.propose({ evidence: [{ type: 'feedback', id: fbk }, { type: 'run', id: runId }, { type: 'message', id: 'msg_gone' }] });
    const decided = k.propose({ afterText: 'Lead with the number.' });
    await k.call('improvements.reject', { id: decided.id });

    const list = await k.call('improvements.list', { botId: k.botId });
    expect(list.proposed.map((i) => i.id)).toEqual([p.id]);
    expect(list.history.map((i) => [i.id, i.status])).toEqual([[decided.id, 'rejected']]);
    expect(list.links[fbk]).toMatchObject({ type: 'feedback', label: 'Your correction', runId, threadId: k.threadId });
    expect(list.links[runId]).toMatchObject({ type: 'run', runId, threadId: k.threadId });
    expect(list.links.msg_gone).toBeUndefined();
    expect(list.spentTodayUsd).toBe(0);

    expect(await k.call('improvements.counts')).toEqual({ byBot: { [k.botId]: 1 }, total: 1 });
  });

  it('refuses a budget out of range when a bot is updated', async () => {
    const k = kit();
    await expect(k.call('bot.update', { botId: k.botId, patch: { learningBudgetUsd: -1 } })).rejects.toThrow(/between \$0 and \$5/);
    const bot = await k.call('bot.update', { botId: k.botId, patch: { learningBudgetUsd: 0.123, learningEnabled: false } });
    expect(bot).toMatchObject({ learningBudgetUsd: 0.12, learningEnabled: false });
  });
});
