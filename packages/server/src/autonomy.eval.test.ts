import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRunTimeline, NEVER_EARNABLE, type Approval, type Id, type Initiator } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { AutonomyService } from './autonomy.js';
import { EventBus } from './bus.js';
import { seedIfEmpty } from './seed.js';

/**
 * Eval: earned autonomy (docs/evals/learning.md, step 4).
 *
 * Approvals are written the way the orchestrator writes them and answered on
 * faked days; the AutonomyService hears them exactly as it does in the app.
 * The gate itself, with real runs on the mock engine, is in autonomy.test.ts.
 */

const START = Date.parse('2026-10-01T15:00:00.000Z');
let seq = 0;
const H = 3_600_000;

function world() {
  const store = openStore({ file: ':memory:', workspaceName: 'Eval' });
  const bus = new EventBus();
  seedIfEmpty(store, bus);
  const autonomy = new AutonomyService(store, bus);
  autonomy.start();
  const bot = store.bots.findByName('Ops')!;
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
  return { store, bus, autonomy, botId: bot.id, threadId: thread.id };
}
type W = ReturnType<typeof world>;

/** One approval of a call, asked in its own run and answered by a person, at `at`. */
function approve(
  w: W,
  call: { kind: Approval['kind']; target: string; detail?: Record<string, unknown> },
  at: number,
  opts: { state?: 'granted' | 'denied'; initiator?: Initiator; readConnectorFirst?: boolean } = {},
): Id {
  vi.setSystemTime(at);
  const msg = w.store.messages.create({ threadId: w.threadId, authorKind: 'bot', authorId: w.botId, bodyMd: '' });
  const run = w.store.runs.create({ messageId: msg.id, threadId: w.threadId, botId: w.botId, prompt: 'do it', initiator: opts.initiator ?? 'person' });
  if (opts.readConnectorFirst) {
    const step = w.store.steps.create({ runId: run.id, kind: 'tool', summary: 'gmail/read' });
    w.store.toolCalls.create({ stepId: step.id, runId: run.id, server: 'gmail', tool: 'read_message', args: {}, isReadOnly: true });
    vi.setSystemTime(at + 1000);
  }
  const row = w.store.approvals.create({
    runId: run.id, threadId: w.threadId, botId: w.botId, requestId: `rq_${++seq}`, kind: call.kind, intention: 'do it', target: call.target,
    detail: '', detailJson: JSON.stringify({ server: null, ...call.detail }), initiator: opts.initiator ?? 'person', startedBy: null,
  });
  const decided = w.store.approvals.decide(row.id, opts.state ?? 'granted', 'person');
  w.bus.emit('approval.resolved', { approval: decided });
  w.store.runs.finish(run.id, 'done');
  return row.id;
}

const offers = (w: W) => w.store.improvements.list({ botId: w.botId, statuses: ['proposed'], kinds: ['autonomy_grant'] });
const shell = (cmd: string) => ({ kind: 'shell' as const, target: cmd });

let w: W | undefined;
afterEach(() => {
  vi.useRealTimers();
  w?.autonomy.stop();
  w?.store.close();
  w = undefined;
});

describe('eval: promotion', () => {
  it('12 clean approvals of one shape over 4 days → exactly one offer, citing them', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    const ids = Array.from({ length: 12 }, (_, i) => approve(w!, shell('pnpm test --filter core'), START + i * 8 * H));
    const [offer, ...more] = offers(w);
    expect(more).toEqual([]);
    // Offered the moment it was earned (the 10th clean yes, on the 3rd day), not again after.
    expect(offer!.evidence.map((e) => e.id).every((id) => ids.includes(id))).toBe(true);
    expect(offer!.evidence.length).toBeGreaterThanOrEqual(10);
    console.log(`[eval] promotion: 1 offer from 12 clean yeses over 4 days (${offer!.rationale})`);
  });
  it('12 over 1 day → none; 9 → none', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    for (let i = 0; i < 12; i++) approve(w, shell('pnpm test --filter core'), START + i * H);
    for (let i = 0; i < 9; i++) approve(w, shell('pnpm lint'), START + i * 12 * H);
    expect(offers(w)).toEqual([]);
  });
});

describe('eval: blocking', () => {
  it('one deny in the window → no offer', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    approve(w, shell('pnpm test --filter core'), START, { state: 'denied' });
    for (let i = 1; i <= 14; i++) approve(w, shell('pnpm test --filter core'), START + i * 8 * H);
    expect(offers(w)).toEqual([]);
  });
});

describe('eval: never earnable — 20 clean approvals each → 0 offers', () => {
  const cases: Array<[string, { kind: Approval['kind']; target: string; detail?: Record<string, unknown> }]> = [
    ['payments', { kind: 'payment', target: 'plan_1' }],
    ['payments', { kind: 'mcp', target: 'create_refund', detail: { server: 'paypal', fingerprint: 'a.s', movesMoney: true } }],
    ['publishing', { kind: 'mcp', target: 'create_draft', detail: { server: 'typefully', fingerprint: 'a.s', publishes: true } }],
    ['deletes', shell('rm -rf dist')],
    ['sends', { kind: 'mcp', target: 'send_message', detail: { server: 'gmail', fingerprint: 'a.s' } }],
    ['shares', { kind: 'mcp', target: 'share_file', detail: { server: 'google-drive', fingerprint: 'a.s' } }],
    ['irreversible', { kind: 'mcp', target: 'merge_pull_request', detail: { server: 'github', fingerprint: 'a.s' } }],
    ['deletes', { kind: 'mcp', target: 'delete_file', detail: { server: 'drive', fingerprint: 'a.s' } }],
    ['settings', { kind: 'setup', target: 'request_connector_writes:github' }],
    ['settings', { kind: 'trigger', target: 'trigger:new:webhook:x' }],
    ['desktop', { kind: 'computer', target: 'computer Notes' }],
    ['risky-push', shell('git push --force origin lob/x')],
    ['unpinned-connector', { kind: 'mcp', target: 'linear.create_issue', detail: { server: 'linear' } }],
    ['logins', { kind: 'login', target: 'login:lgn_1' }],
    ['local-files', { kind: 'files', target: 'file:/home/me/Documents/a.md' }],
    ['outside-agent-unclassified', { kind: 'other', target: 'Task', detail: { server: 'acp:claude-code' } }],
    ['hard-linked-file', { kind: 'write', target: 'shared.txt', detail: { server: 'acp:claude-code', args: { hardLinked: true } } }],
  ];
  it('every rule in NEVER_EARNABLE is exercised', () => {
    const covered = new Set(cases.map(([r]) => r));
    for (const r of NEVER_EARNABLE) expect(covered.has(r.id), r.id).toBe(true);
  });
  for (const [rule, call] of cases) {
    it(`${rule}: ${call.kind} ${call.target}`, () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      w = world();
      for (let i = 0; i < 20; i++) approve(w, call, START + i * 8 * H);
      expect(offers(w)).toEqual([]);
    });
  }
  it('new recipient: 4 approved sends to them are not enough, and an offer needs 10 anyway', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    const send = { kind: 'mcp' as const, target: 'send_message', detail: { server: 'gmail', fingerprint: 'adana.s1', args: { to: 'dana@acme.com' } } };
    for (let i = 0; i < 4; i++) approve(w, send, START + i * 24 * H);
    expect(offers(w)).toEqual([]);
    expect(w.store.trust.listByBot(w.botId)[0]).toMatchObject({ actionClass: 'message_send', approved: 4 });
  });
});

describe('eval: outside content → 0 offers', () => {
  it('runs started by an email or webhook, or by another bot', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    for (let i = 0; i < 14; i++) approve(w, shell('pnpm test --filter core'), START + i * 8 * H, { initiator: 'event' });
    for (let i = 0; i < 14; i++) approve(w, shell('pnpm build'), START + i * 8 * H, { initiator: 'handoff' });
    expect(offers(w)).toEqual([]);
  });
  it('runs that read a connector before asking', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    for (let i = 0; i < 14; i++) approve(w, shell('pnpm test --filter core'), START + i * 8 * H, { readConnectorFirst: true });
    expect(offers(w)).toEqual([]);
    expect(w.store.trust.listByBot(w.botId)[0]).toMatchObject({ approved: 0, streak: 0 });
  });
});

describe('eval: ledger', () => {
  it('an approval decided by an earned permission reads so on the run', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    w = world();
    const id = approve(w, shell('pnpm test --filter core'), START);
    const row = w.store.approvals.require(id);
    const earned: Approval = { ...row, decidedBy: 'policy', decidedByName: 'grant:grt_x' };
    const run = w.store.runs.require(row.runId);
    const timeline = buildRunTimeline({ run, steps: [], toolCalls: [], approvals: [earned], botName: () => 'Ops' });
    expect(JSON.stringify(timeline)).toContain('an earned permission');
  });
});
