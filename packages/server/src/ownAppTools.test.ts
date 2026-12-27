import { cleanAccess, evaluateSpend, looserSpending, DEFAULT_PAYMENT_NETWORK, type AgentAccess } from '@harness/core';
import { memoryVault } from './vault.js';
import { MyMoney } from './payments/mine.js';
import { describe, expect, it, vi } from 'vitest';
import { buildOwnAppTools, type OwnApps } from './ownAppTools.js';

const apps = (): OwnApps => ({
  zone: () => 'America/Chicago',
  mail: {
    accounts: () => [{ id: 'a1', address: 'dana@northwind.example' }] as never,
    list: vi.fn(async () => ({ rows: [{ id: 'm1', from: { name: 'Priya', address: 'p@acme.example' }, subject: 'Pilot', at: 'x', unread: true, preview: 'Hi', attachments: false }], next: null }) as never),
    thread: vi.fn(async () => ({ subject: 'Pilot', messages: [] }) as never),
    draft: vi.fn(async () => 'd1'),
    move: vi.fn(async () => []),
  },
  calendar: { list: () => ({ calendars: [{ id: 'c1', name: 'Work', readOnly: false }] }) as never, events: async () => [], saveEvent: vi.fn(async () => ({ undo: 'u', id: 'e1', told: 0 })) },
});
const names = (a: Partial<AgentAccess>): string[] => buildOwnAppTools(apps(), () => cleanAccess(a)).map((t) => t.name);

describe('an agent in the person’s own Mail and Calendar', () => {
  it('has nothing until the person lets it in, and never a way to send or delete', () => {
    expect(names({})).toEqual([]);
    expect(names({ mail: 'read' })).toEqual(['read_my_mail', 'read_my_email']);
    const all = names({ mail: 'save', calendar: 'save' });
    expect(all).toEqual(['read_my_mail', 'read_my_email', 'save_mail_draft', 'move_my_mail', 'read_my_calendar', 'save_calendar_event']);
    expect(all.some((n) => /send|delete/.test(n))).toBe(false);
  });

  it('stops at once when the access is taken away mid-run', async () => {
    let now = cleanAccess({ mail: 'read' });
    const a = apps();
    const [list] = buildOwnAppTools(a, () => now);
    expect(await list!.handler({})).toContain('Pilot');
    now = cleanAccess({ mail: 'none' });
    expect(await list!.handler({})).toBe('The person took this access away.');
    expect(a.mail!.list).toHaveBeenCalledTimes(1);
  });

  it('files mail to the archive, never to the trash', async () => {
    const a = apps();
    const move = buildOwnAppTools(a, () => cleanAccess({ mail: 'save' })).find((t) => t.name === 'move_my_mail')!;
    await move.handler({ ids: ['m1'], to: 'trash' });
    expect(a.mail!.move).toHaveBeenCalledWith('a1', ['m1'], 'archive');
  });
});

describe('paying someone new', () => {
  const rules = { perPaymentUsd: 10, dailyUsd: 50, autoApproveUsd: 5, unattendedDailyUsd: 5, allowedPayees: [] };
  const req = { amountUsd: 1, payTo: '0xabc', host: 'api.example.com', network: DEFAULT_PAYMENT_NETWORK.id, unattended: false };
  const none = { todayUsd: 0, unattendedTodayUsd: 0 };
  it('asks even under the auto approve line, and never happens with nobody there', () => {
    expect(evaluateSpend(rules, { ...req, known: false }, none).verdict).toBe('ask');
    expect(evaluateSpend(rules, { ...req, known: false, unattended: true }, none).verdict).toBe('refuse');
    expect(evaluateSpend(rules, { ...req, known: true }, none).verdict).toBe('allow');
  });
  it('remembers who was approved, up to what was approved', () => {
    const money = new MyMoney(null, memoryVault());
    expect(money.knows('api.example.com', 1)).toBe(false);
    money.approve({ id: 'API.example.com', usd: 1, paid: true });
    expect(money.knows('api.example.com', 1)).toBe(true);
    expect(money.knows('api.example.com', 2)).toBe(false);
    money.unapprove('api.example.com');
    expect(money.approved).toEqual([]);
  });
  it('takes a PIN to loosen a limit, never to tighten one', () => {
    expect(looserSpending(rules, { ...rules, dailyUsd: 5, autoApproveUsd: 0 })).toBe(false);
    expect(looserSpending(rules, { ...rules, autoApproveUsd: 6 })).toBe(true);
    expect(looserSpending({ ...rules, allowedPayees: ['a.com'] }, rules)).toBe(true);
    expect(looserSpending(rules, { ...rules, allowedPayees: ['a.com'] })).toBe(false);
  });
});
