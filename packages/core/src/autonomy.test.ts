import { describe, expect, it } from 'vitest';
import {
  actionClass,
  AUTONOMY,
  autonomyOfferText,
  earnable,
  isRiskyPush,
  NEVER_EARNABLE,
  proposeAutonomy,
  revokeLine,
  shapeLabel,
  shapeOf,
  towardAskingLess,
  trustRecord,
  type CallShape,
  type TrustObservation,
} from './autonomy.js';
import { applyApprovalPolicy, ruleFor } from './prompt.js';
import type { PermissionAsk } from './runtime.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-10-13T12:00:00.000Z');

const shell = (cmd: string): CallShape => shapeOf({ kind: 'shell', target: cmd, detailJson: JSON.stringify({ server: null }) });
const mcp = (server: string, tool: string, args: unknown, fingerprint: string | null = 'a1.s1', extra: object = {}): CallShape =>
  shapeOf({ kind: 'mcp', target: tool, detailJson: JSON.stringify({ server, fingerprint, args, ...extra }) });

/** `n` clean yeses, one every `everyHours` hours, ending an hour ago. */
function clean(n: number, everyHours: number, over: Partial<TrustObservation> = {}): TrustObservation[] {
  return Array.from({ length: n }, (_, i) => {
    const at = new Date(NOW - 3_600_000 - i * everyHours * 3_600_000).toISOString();
    return { approvalId: `apr_${i}`, at, day: at.slice(0, 10), state: 'granted', by: 'person', tainted: false, corrected: false, failed: false, ...over };
  });
}

const ctx = (s: CallShape, obs: TrustObservation[], over: Partial<Parameters<typeof proposeAutonomy>[0]> = {}) =>
  proposeAutonomy({ shape: s, record: trustRecord(obs), hasLiveGrant: false, hasPending: false, lastRejectedAt: null, now: NOW, ...over });

describe('the shape is the "Always allow" key', () => {
  it('matches ruleFor exactly, fingerprint included', () => {
    const s = mcp('gmail', 'send_message', { to: 'a@x.com' }, 'aabc.sdef');
    expect(s.key).toBe('mcp:gmail:send_message#aabc.sdef');
    const ask = { kind: 'shell', server: null, target: 'pnpm test --filter core' } as unknown as PermissionAsk;
    expect(shell('pnpm test --filter core').key).toBe(ruleFor(ask));
  });
  it('drift: another command is another shape', () => {
    expect(shell('pnpm test --filter core').key).not.toBe(shell('pnpm test --filter server').key);
    expect(shell('pnpm test --filter core').key).not.toBe(shell('rm -rf .').key);
  });
});

describe('promotion', () => {
  const s = shell('pnpm test --filter core');
  it('12 clean yeses over 4 days: an offer', () => {
    const obs = clean(12, 8); // every 8 hours: 96 hours, 4–5 days
    expect(trustRecord(obs).streakDays).toBeGreaterThanOrEqual(4);
    expect(ctx(s, obs)).toEqual({ propose: true });
  });
  it('12 over one day: none', () => expect(ctx(s, clean(12, 1))).toMatchObject({ propose: false, reason: 'too_few_days' }));
  it('9: none', () => expect(ctx(s, clean(9, 12))).toMatchObject({ propose: false, reason: 'too_few' }));
  it('one deny in the window: none', () => {
    const obs = clean(12, 8);
    obs.push({ ...obs[11]!, approvalId: 'apr_no', at: new Date(NOW - 20 * DAY).toISOString(), state: 'denied' });
    expect(ctx(s, obs)).toMatchObject({ propose: false, reason: 'recent_problem' });
  });
  it('a correction or a failure breaks the streak and blocks for 30 days', () => {
    const obs = clean(12, 8);
    obs[3] = { ...obs[3]!, corrected: true };
    expect(trustRecord(obs).streak).toBe(3);
    expect(ctx(s, obs)).toMatchObject({ propose: false });
    const failed = clean(12, 8);
    failed[0] = { ...failed[0]!, failed: true };
    expect(trustRecord(failed)).toMatchObject({ streak: 0, failedAfter: 1 });
  });
  it('outside content is not evidence: tainted yeses neither count nor break', () => {
    expect(ctx(s, clean(20, 8, { tainted: true }))).toMatchObject({ propose: false, reason: 'too_few' });
    const mixed = clean(12, 8);
    mixed.splice(2, 0, { ...mixed[2]!, approvalId: 'apr_t', tainted: true });
    expect(trustRecord(mixed).streak).toBe(12);
    expect(trustRecord(mixed).streakIds).not.toContain('apr_t');
  });
  it('no second offer while one waits or a grant is live, and none 30 days after a reject', () => {
    expect(ctx(s, clean(12, 8), { hasPending: true })).toMatchObject({ reason: 'already' });
    expect(ctx(s, clean(12, 8), { hasLiveGrant: true })).toMatchObject({ reason: 'already' });
    expect(ctx(s, clean(12, 8), { lastRejectedAt: NOW - 10 * DAY })).toMatchObject({ reason: 'rejected_recently' });
    expect(ctx(s, clean(12, 8), { lastRejectedAt: NOW - 31 * DAY })).toEqual({ propose: true });
  });
  it('the thresholds are the ones the spec names', () => {
    expect(AUTONOMY).toMatchObject({ cleanInARow: 10, minDays: 3, quietDays: 30, trialDays: 7, newRecipientMinSends: 5 });
  });
});

describe('never earnable', () => {
  const cases: Array<[string, CallShape]> = [
    ['payments', mcp('paypal', 'create_refund', { amount: '25' }, 'a.s', { movesMoney: true })],
    ['payments', shapeOf({ kind: 'payment', target: 'plan_123', detailJson: '{}' })],
    ['publishing', mcp('typefully', 'create_draft', { text: 'hi' }, 'a.s', { publishes: true })],
    ['deletes', shell('rm -rf build')],
    ['sends', mcp('gmail', 'send_message', { to: 'dana@acme.com' })],
    ['sends', mcp('slack', 'chat_postMessage', { channel: 'C1' })],
    ['shares', mcp('google-drive', 'share_file', { email: 'dana@acme.com' })],
    ['irreversible', mcp('github', 'merge_pull_request', { number: 1 })],
    ['deletes', shell('git branch -D old')],
    ['deletes', mcp('github', 'delete_branch', { name: 'x' })],
    ['deletes', shapeOf({ kind: 'write', target: 'notes/draft.md', detailJson: JSON.stringify({ args: { command: 'delete' } }) })],
    ['settings', shapeOf({ kind: 'setup', target: 'request_connector_writes:github', detailJson: '{}' })],
    ['settings', shapeOf({ kind: 'trigger', target: 'trigger:new:email:x', detailJson: '{}' })],
    ['settings', shapeOf({ kind: 'memory', target: 'remember', detailJson: '{}' })],
    ['settings', mcp('github', 'update_repo_settings', {})],
    ['desktop', shapeOf({ kind: 'computer', target: 'computer Notes', detailJson: '{}' })],
    ['risky-push', shell('git push origin main')],
    ['risky-push', shell('git push --force origin lob/th_1')],
    ['risky-push', shell('git push')],
    ['unpinned-connector', mcp('linear', 'create_issue', {}, null)],
    ['logins', shapeOf({ kind: 'login', target: 'login:lgn_1', detailJson: '{}' })],
    ['local-files', shapeOf({ kind: 'files', target: 'file:/home/me/Documents/a.md', detailJson: '{}' })],
    ['outside-agent-unclassified', shapeOf({ kind: 'other', target: 'Task', detailJson: JSON.stringify({ server: 'acp:claude-code' }) })],
    ['hard-linked-file', shapeOf({ kind: 'write', target: 'shared.txt', detailJson: JSON.stringify({ server: 'acp:claude-code', args: { hardLinked: true } }) })],
  ];
  for (const [rule, s] of cases) {
    it(`${rule}: ${s.key}`, () => {
      expect(earnable(s, 100)).toMatchObject({ ok: false, rule });
      // 20 clean yeses: still no offer.
      expect(ctx(s, clean(20, 8))).toMatchObject({ propose: false, reason: 'not_earnable' });
    });
  }
  it('every rule in the list has a case above', () => {
    const covered = new Set(cases.map(([r]) => r));
    for (const r of NEVER_EARNABLE) expect(covered.has(r.id), r.id).toBe(true);
  });
  /* Brandon, 2026-12-15: sending as you always asks, however many times it was approved. */
  it('a send is never earned, not even after many approved sends to the same person', () => {
    const send = mcp('gmail', 'send_message', { to: 'dana@acme.com' });
    expect(actionClass(send)).toBe('message_send');
    expect(earnable(send, 4)).toMatchObject({ ok: false, rule: 'sends' });
    expect(earnable(send, 500)).toMatchObject({ ok: false, rule: 'sends' });
  });
  it('earnable: a test command, a file edit, a push to a work branch, a browser click, a pinned connector write', () => {
    expect(earnable(shell('pnpm test --filter core')).ok).toBe(true);
    expect(earnable(shapeOf({ kind: 'write', target: 'packages/core/x.ts', detailJson: '{}' })).ok).toBe(true);
    expect(earnable(shell('git push -u origin lob/th_1')).ok).toBe(true);
    expect(earnable(mcp('browser', 'browser_click', { ref: 'e1' })).ok).toBe(true);
    expect(earnable(mcp('linear', 'create_issue', { title: 'x' })).ok).toBe(true);
  });
  it('push rules', () => {
    expect(isRiskyPush('git push origin HEAD:main')).toBe(true);
    expect(isRiskyPush('git push origin +lob/x')).toBe(true);
    expect(isRiskyPush('git push origin lob/x')).toBe(false);
    expect(isRiskyPush('pnpm test')).toBe(false);
  });
});

describe('the gate', () => {
  const ask = (kind: PermissionAsk['kind'], target: string): PermissionAsk => ({
    requestId: 'r', kind, intention: 'x', target, detail: '', readOnly: false, canRememberForSession: true, server: null, args: null,
  });
  const earned = { id: 'grt_1', attendedOnly: false };

  it('a live grant approves the call, attended or not, and says so', () => {
    expect(applyApprovalPolicy('ask_on_write', ask('write', 'a.ts'), new Set(), { unattended: false, earned })).toEqual({
      action: 'auto_approve', reason: 'Approved by an earned permission.', grantId: 'grt_1',
    });
    expect(applyApprovalPolicy('ask_on_write', ask('write', 'a.ts'), new Set(), { unattended: true, earned }).action).toBe('auto_approve');
  });
  it('UNATTENDED SHELL: still the hard stop, with a live shell grant', () => {
    const out = applyApprovalPolicy('ask_on_write', ask('shell', 'pnpm test'), new Set(), { unattended: true, earned: { id: 'g', attendedOnly: true } });
    expect(out.action).toBe('auto_deny');
    // Even a grant that (wrongly) said it was not attended-only.
    expect(applyApprovalPolicy('ask_on_write', ask('shell', 'pnpm test'), new Set(), { unattended: true, earned }).action).toBe('auto_deny');
  });
  it('no grant buys past money, the computer, setup or a trigger', () => {
    const o = { unattended: false, earned };
    expect(applyApprovalPolicy('ask_on_write', { ...ask('mcp', 'create_refund'), server: 'paypal' }, new Set(), { ...o, movesMoney: true }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask('computer', 'computer Notes'), new Set(), o).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask('setup', 'delete_table:x'), new Set(), o).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask('trigger', 'trigger:x'), new Set(), o).action).toBe('ask');
  });
});

describe('words', () => {
  it('says it plainly', () => {
    const label = shapeLabel(shell('pnpm test --filter core'));
    expect(label).toBe('Run `pnpm test --filter core`');
    expect(autonomyOfferText('Repo Watcher', 12, label)).toBe(
      'Repo Watcher has asked 12 times to run `pnpm test --filter core`. You said yes every time, with no changes. Let it do this without asking?',
    );
    expect(revokeLine('Repo Watcher', label, 'corrected')).toBe(
      'Repo Watcher will ask again before it does this: run `pnpm test --filter core`, because you corrected it.',
    );
  });
  it('the chip shows one or two yeses away, and never for what cannot be earned', () => {
    expect(towardAskingLess(shell('pnpm test'), { streak: 8, approved: 8 })).toEqual({ have: 8, need: 10 });
    expect(towardAskingLess(shell('pnpm test'), { streak: 7, approved: 7 })).toBeNull();
    expect(towardAskingLess(shell('rm -rf x'), { streak: 9, approved: 9 })).toBeNull();
  });
});
