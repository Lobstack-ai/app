import { describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import { JobMoveError } from './repos/jobs.js';

function setup() {
  const store = openStore({ file: ':memory:' });
  const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
  const ch = store.channels.dmFor(ada.id, ada.name);
  const origin = store.threads.create({ channelId: ch.id, botId: ada.id });
  const work = store.threads.create({ channelId: ch.id, botId: ada.id, title: 'Job' });
  return { store, ada, origin, work };
}

describe('jobs', () => {
  it('round-trips everything a job carries, and links its card', () => {
    const { store, ada, origin, work } = setup();
    const job = store.jobs.create({ title: 'Audit pricing', brief: 'Compare our pricing to three rivals', ownerBotId: ada.id, threadId: work.id, originThreadId: origin.id, origin: 'person' });
    expect(job).toMatchObject({ status: 'planning', plan: null, autoApprovePlan: false, origin: 'person', threadId: work.id });
    const card = store.messages.create({ threadId: origin.id, authorKind: 'bot', authorId: ada.id, bodyMd: 'Delegated', jobId: job.id });
    expect(store.messages.get(card.id)!.jobId).toBe(job.id);
    store.jobs.setOriginMessage(job.id, card.id);

    const plan = { summary: 'Three steps', steps: [{ text: 'Find rivals' }, { text: 'Read their pages' }, { text: 'Write the table' }], estimate: '10 minutes' };
    const awaiting = store.jobs.move(job.id, 'awaiting_plan', { plan });
    expect(awaiting.plan).toEqual(plan);
    const running = store.jobs.move(job.id, 'running');
    expect(running.planApprovedAt).not.toBeNull();
    const review = store.jobs.move(job.id, 'in_review', { resultSummary: 'Done: table posted' });
    expect(review.resultSummary).toBe('Done: table posted');
    const done = store.jobs.move(job.id, 'done');
    expect(done.finishedAt).not.toBeNull();
    expect(store.jobs.forThread(work.id)!.id).toBe(job.id);
    expect(store.jobs.list({ originThreadId: origin.id }).map((j) => j.id)).toEqual([job.id]);
    expect(store.jobs.list({ open: true })).toEqual([]);
  });

  it('refuses a move that skips the plan or the review', () => {
    const { store, ada, work } = setup();
    const job = store.jobs.create({ title: 't', brief: 'b', ownerBotId: ada.id, threadId: work.id, origin: 'person' });
    expect(() => store.jobs.move(job.id, 'in_review')).toThrow(JobMoveError);
    store.jobs.move(job.id, 'awaiting_plan');
    expect(() => store.jobs.move(job.id, 'done')).toThrow(/cannot be done now/);
    store.jobs.move(job.id, 'cancelled');
    expect(() => store.jobs.move(job.id, 'running')).toThrow(JobMoveError);
  });
});
