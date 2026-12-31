import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeKit, type Kit } from './__fixtures__/triggerKit.js';
import { alike, brief, repeatedJobs, tryOnJob } from './repeats.js';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
});
afterEach(() => kit.close());

type Call = [server: string, tool: string, args: unknown, result: unknown, readOnly?: boolean, ok?: boolean];

/** A run of an ordinary agent, as the app would have written it down. */
function did(prompt: string, calls: Call[], opts: { cost?: number; failed?: boolean; dryRun?: boolean } = {}): string {
  const bot = kit.store.bots.list()[0]!;
  const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  const m = kit.store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '', parentId: null, triggerDepth: 0 });
  const run = kit.store.runs.create({ messageId: m.id, threadId: thread.id, botId: bot.id, prompt, routineId: null, initiator: 'person', ...(opts.dryRun ? { dryRun: true } : {}) });
  for (const [server, tool, args, result, readOnly = false, ok = true] of calls) {
    const step = kit.store.steps.create({ runId: run.id, kind: 'tool', summary: tool });
    const c = kit.store.toolCalls.create({ stepId: step.id, runId: run.id, server, tool, args, isReadOnly: readOnly });
    kit.store.toolCalls.complete(c.id, { ok, result });
  }
  kit.store.runs.addUsage(run.id, { tokensIn: 1000, tokensOut: 100, tokensCached: 0, costUsd: opts.cost ?? 0.04 });
  kit.store.runs.finish(run.id, opts.failed ? 'failed' : 'done');
  return run.id;
}

/** Late invoices are read from one app, and each one becomes an issue in another. */
const invoices = (n: number, ids: string[]): Call[] => [
  ['stripe', 'list_invoices', { status: 'overdue' }, { data: ids.map((id) => ({ id, total: n })) }, true],
  ...ids.map((id): Call => ['linear', 'create_issue', { title: `Chase ${id}` }, { ok: true }]),
];
const CHASE = `app stripe {
  fn list_invoices(status: Text) -> Data
}
app linear {
  fn create_issue!(title: Text)
}
agent Chase {
  uses stripe, linear
  fn main() {
    for i in stripe.list_invoices("overdue").list("data") {
      let id = i.text("id")
      ask "Open an issue for {id}?" { linear.create_issue!("Chase {id}") }
    }
  }
}`;

describe('noticing a job that keeps coming back', () => {
  it('finds the same steps for the same kind of ask, however many things there were each time', () => {
    const runs = [did('Chase the late invoices from March', invoices(1, ['A1'])), did('Chase the late invoices from April please', invoices(2, ['B1', 'B2'])), did('chase late invoices from May', invoices(3, ['C1', 'C2', 'C3']))];
    const [job, ...more] = repeatedJobs(kit.store);
    expect(more).toEqual([]);
    expect(new Set(job!.runs)).toEqual(new Set(runs));
    expect(job).toMatchObject({ steps: ['stripe.list_invoices', 'linear.create_issue'], usd: 0.04, routineId: null });
    expect(brief(kit.store, job!)).toContain('linear.create_issue (changes something)');
  });

  it('leaves alone what isn’t one: twice, another kind of ask, other steps, a failure, a dry run, only looking', () => {
    did('Chase the late invoices', invoices(1, ['A1']));
    did('Chase the late invoices', invoices(1, ['A2']));
    did('Write me a poem about lobsters', invoices(1, ['A3']));
    did('Chase the late invoices', [...invoices(1, ['A4']), ['slack', 'post_message', { text: 'done' }, { ok: true }]]);
    did('Chase the late invoices', invoices(1, ['A5']), { failed: true });
    did('Chase the late invoices', invoices(1, ['A6']), { dryRun: true });
    did('Chase the late invoices', [['stripe', 'list_invoices', { status: 'overdue' }, { data: [] }, true], ['linear', 'create_issue', { title: 'x' }, 'no', false, false]]);
    for (let i = 0; i < 4; i += 1) did('How many invoices are late?', [['stripe', 'list_invoices', { status: 'overdue' }, { data: [] }, true], ['stripe', 'list_customers', {}, { data: [] }, true]]);
    expect(repeatedJobs(kit.store)).toEqual([]);
  });

  it('counts words and not numbers', () => {
    expect(alike('Send invoice 4021 on 2026-12-01', 'send invoice 9 on 2027-01-01')).toBe(1);
    expect(alike('Pay the rent', 'Water the plants')).toBeLessThan(0.5);
  });
});

describe('trying a program on it', () => {
  const three = (): string[] => [did('Chase the late invoices', invoices(1, ['A1'])), did('Chase the late invoices', invoices(1, ['B1', 'B2'])), did('Chase the late invoices', invoices(1, []))];

  it('says it would have done the same, and nothing real happens', async () => {
    three();
    did('Chase the late invoices', invoices(1, ['C1']));
    const [job] = repeatedJobs(kit.store);
    const before = kit.store.approvals.listPending().length;
    const tried = await tryOnJob(kit.store, CHASE, job!);
    expect(tried.map((t) => [t.verdict, t.extra, t.missing, t.why])).toEqual(job!.runs.map(() => ['same', [], [], null]));
    expect(kit.store.approvals.listPending()).toHaveLength(before);
  });

  it('says what it would leave out, and what it would add', async () => {
    const run = did('Chase the late invoices', invoices(1, ['A1', 'A2']));
    const first = CHASE.replace('for i in stripe.list_invoices("overdue").list("data") {', 'for i in stripe.list_invoices("overdue").list("data").take(1) {');
    expect(await tryOnJob(kit.store, first, { runs: [run] })).toMatchObject([{ verdict: 'different', extra: [], missing: [expect.stringContaining('Chase A2')] }]);
    const other = CHASE.replaceAll('Chase {id}', 'Late: {id}');
    expect(await tryOnJob(kit.store, other, { runs: [run] })).toMatchObject([{ verdict: 'different', extra: [expect.stringContaining('Late: A1'), expect.stringContaining('Late: A2')], missing: [expect.stringContaining('Chase A1'), expect.stringContaining('Chase A2')] }]);
  });

  it('never guesses: a look that run didn’t take can’t be told', async () => {
    const run = did('Chase the late invoices', invoices(1, ['A1']));
    const [t] = await tryOnJob(kit.store, CHASE.replace('("overdue")', '("open")'), { runs: [run] });
    expect(t).toMatchObject({ verdict: 'unknown', why: expect.stringContaining('look at something that run didn’t') });
  });

  it('files too: what was read is given back, and what was written is compared', async () => {
    const calls = (n: string): Call[] => [
      ['local', 'read_file', { path: 'in.txt' }, { content: `  ${n}  ` }, true],
      ['local', 'write_file', { path: 'out.txt', content: n.toUpperCase() }, { ok: true }],
    ];
    const runs = ['ana', 'bo', 'cy'].map((n) => did('Tidy the list', calls(n)));
    const source = `agent Tidy {\n  uses files\n  fn main() {\n    let t = files.read("in.txt").trim().upper()\n    ask "Replace it?" { files.write!("out.txt", t) }\n  }\n}`;
    expect((await tryOnJob(kit.store, source, { runs })).map((t) => t.verdict)).toEqual(['same', 'same', 'same']);
  });
});
