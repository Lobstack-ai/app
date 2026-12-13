import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { Approval, PhoneRelayView } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard } from '../components/ApprovalCard.js';
import { PhoneTab, TelegramApprovals } from './PhoneApprovals.js';

/*
 * Settings › Phone approvals, and what a card says about a phone. The daemon
 * does the pairing and the sealing (server/src/relay); these prove the window
 * says it plainly.
 */

const base: PhoneRelayView = { available: true, reason: null, phones: [], window: '1h', pairing: null, notifications: 'available', out: {} };

function render(node: ReactNode, phone: PhoneRelayView | null): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', phone });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

const approval = (over: Partial<Approval> = {}): Approval => ({
  id: 'apr_1',
  runId: 'run_1',
  threadId: 'th_1',
  botId: 'bot_1',
  requestId: 'r1',
  kind: 'shell',
  intention: 'Run the tests',
  target: 'pnpm test',
  detail: '',
  detailJson: null,
  state: 'pending',
  initiator: 'person',
  decidedBy: null,
  rememberRule: null,
  decidedAt: null,
  createdAt: '2026-09-30T09:00:00.000Z',
  ...over,
});

describe('Settings › Phone approvals', () => {
  it('explains itself and offers Pair a phone', () => {
    const html = render(<PhoneTab />, base);
    expect(html).toContain('lobstack.ai carries it and can’t read it');
    expect(html).not.toMatch(/sealed|window/i);
    expect(html).toContain('Phone approvals');
    // This computer is in the device list above it now (Settings › Devices).
    expect(html).toContain('id="sx-phone"');
    expect(html).not.toContain('won’t buzz yet');
    expect(html).toContain('Payments show on the phone, but you approve them here.');
    expect(html).toContain('Scheduled runs never ask your phone.');
    expect(html).toContain('Pair a phone</button>');
    expect(html).toContain('aria-label="How long a card waits on the phone or in Telegram"');
    expect(html).not.toContain('Paired phones');
  });

  it('asks for Log In with Lobstack first', () => {
    const html = render(<PhoneTab />, { ...base, available: false, reason: 'Log In with Lobstack first, in Settings › AI Account.' });
    expect(html).toContain('Log In with Lobstack first');
    expect(html).not.toContain('Pair a phone</button>');
  });

  it('says before pairing that the phone won’t buzz when lobstack.ai has no push keys, and what still works', () => {
    const html = render(<PhoneTab />, { ...base, notifications: 'unavailable' });
    expect(html).toContain('Your phone won’t buzz yet: notifications aren’t switched on for lobstack.ai.');
    expect(html).toContain('Open lobstack.ai/approve on your phone to see what’s waiting.');
    expect(html).toContain('Pair a phone</button>');
    expect(render(<PhoneTab />, { ...base, notifications: 'unknown' })).not.toContain('won’t buzz yet');
  });

  it('says a paired phone won’t buzz while notifications are off at lobstack.ai', () => {
    const html = render(<PhoneTab />, {
      ...base,
      notifications: 'unavailable',
      phones: [{ phoneId: 'ph_1', label: 'iPhone', pairedAt: '2026-09-30T09:00:00.000Z', push: 'none' }],
    });
    expect(html).toContain('Won’t buzz: notifications are off at lobstack.ai');
  });

  it('draws the QR code with the code to type beside it and a fifteen-minute countdown', () => {
    const waiting = render(<PhoneTab />, {
      ...base,
      pairing: {
        step: 'waiting',
        pairingId: 'pr_x',
        url: 'https://www.lobstack.ai/approve/pair#p=pr_x',
        expiresAt: new Date(Date.now() + 14 * 60_000 + 32_000).toISOString(),
        shortCode: 'K7F2-QD9M',
      },
    });
    expect(waiting).toContain('<svg class="phone__qr"');
    expect(waiting).toContain('Or type this code');
    expect(waiting).toContain('K7F2-QD9M');
    expect(waiting).toContain('or type the code at lobstack.ai/approve');
    expect(waiting).toMatch(/Works for 14:3\d\./);
    // An older lobstack.ai gives no code: the QR code alone, no empty box.
    const old = render(<PhoneTab />, {
      ...base,
      pairing: { step: 'waiting', pairingId: 'pr_x', url: 'https://www.lobstack.ai/approve/pair#p=pr_x', expiresAt: new Date(Date.now() + 272_000).toISOString() },
    });
    expect(old).not.toContain('Or type this code');
    expect(old).toContain('Scan the QR code with your phone’s camera.');
    const confirm = render(<PhoneTab />, {
      ...base,
      pairing: { step: 'confirm', pairingId: 'pr_x', label: 'iPhone · Safari', code: 'K7F-3QX', expiresAt: new Date().toISOString() },
    });
    expect(confirm).toContain('Pair iPhone · Safari? Code');
    expect(confirm).toContain('K7F-3QX');
    expect(confirm).toContain('Pair</button>');
  });

  it('lists phones with Remove and whether they can buzz', () => {
    const html = render(<PhoneTab />, {
      ...base,
      phones: [
        { phoneId: 'ph_1', label: 'iPhone · Safari', pairedAt: '2026-09-30T09:00:00.000Z', push: 'on' },
        { phoneId: 'ph_2', label: 'Pixel', pairedAt: '2026-09-30T09:00:00.000Z', push: 'off' },
      ],
    });
    expect(html).toContain('Paired phones');
    expect(html).toContain('Notifications on');
    expect(html).toContain('Notifications off');
    expect(html.match(/Remove<\/button>/g)?.length).toBe(2);
  });
});

describe('Settings › Devices › Telegram: one row that points at Apps & Skills', () => {
  const tg = { bot: null, chat: null, pairing: null, problem: null };

  it('says whether a chat answers, never asks for a token, and links to Apps & Skills', () => {
    const html = render(<PhoneTab />, { ...base, telegram: tg });
    expect(html).toContain('Set up in Apps &amp; Skills');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('BotFather');
    const paired = render(<PhoneTab />, { ...base, telegram: { ...tg, bot: '@lob_bot', chat: { name: 'Ops', person: '@dan', pairedAt: '2026-10-13T09:00:00.000Z' } } });
    expect(paired).toContain('Answers in Ops, by @dan');
    const wrong = render(<PhoneTab />, { ...base, telegram: { ...tg, problem: 'Telegram refused the bot token.' } });
    expect(wrong).toContain('Telegram refused the bot token.');
    // A daemon without Telegram approvals: no row at all.
    expect(render(<PhoneTab />, base)).not.toContain('Set up in Apps');
  });
});

describe('Telegram approvals setup (shown in Apps & Skills)', () => {
  const tg = { bot: null, chat: null, pairing: null, problem: null };

  it('asks for a bot token, even before Log In with Lobstack', () => {
    const html = render(<TelegramApprovals telegram={tg} />, { ...base, available: false, reason: 'Log In with Lobstack first.', telegram: tg });
    expect(html).toContain('Telegram</h3>');
    expect(html).toContain('type="password"');
    expect(html).toContain('From @BotFather: send /newbot');
    expect(html).toContain('Connect Telegram</button>');
    expect(html).toContain('Only the person who pairs the chat can answer.');
    expect(html).toContain('Payments show in Telegram, but you approve them here.');
    expect(html).not.toMatch(/sealed|window/i);
  });

  it('shows the code to send the bot, with the link that carries it', () => {
    const html = render(<TelegramApprovals telegram={{ ...tg, bot: '@lob_bot', pairing: { code: 'K7F2QD9M', link: 'https://t.me/lob_bot?start=K7F2QD9M', expiresAt: new Date(Date.now() + 9 * 60_000 + 30_000).toISOString() } }} />, {
      ...base,
      telegram: { ...tg, bot: '@lob_bot', pairing: { code: 'K7F2QD9M', link: 'https://t.me/lob_bot?start=K7F2QD9M', expiresAt: new Date(Date.now() + 9 * 60_000 + 30_000).toISOString() } },
    });
    expect(html).toContain('Send this code to @lob_bot');
    expect(html).toContain('K7F2QD9M');
    expect(html).toContain('href="https://t.me/lob_bot?start=K7F2QD9M"');
    expect(html).toContain('/start K7F2QD9M');
    expect(html).toMatch(/Works for 9:[23]\d\./);
    expect(html).not.toContain('type="password"');
  });

  it('shows the paired chat and who answers, never the token', () => {
    const html = render(<TelegramApprovals telegram={{ ...tg, bot: '@lob_bot', chat: { name: 'Ops', person: '@dan', pairedAt: '2026-10-13T09:00:00.000Z' } }} />, {
      ...base,
      telegram: { ...tg, bot: '@lob_bot', chat: { name: 'Ops', person: '@dan', pairedAt: '2026-10-13T09:00:00.000Z' } },
    });
    expect(html).toContain('@lob_bot · Ops');
    expect(html).toContain('answered by @dan');
    expect(html).toContain('Turn off</button>');
    expect(html).not.toContain('type="password"');
  });

  it('says what went wrong in plain words', () => {
    const html = render(<TelegramApprovals telegram={{ ...tg, problem: 'Telegram refused the bot token. Check it with @BotFather.' }} />, base);
    expect(html).toContain('Telegram refused the bot token.');
  });
});

describe('a card and the phone', () => {
  it('says a waiting card is also on the phone', () => {
    expect(render(<ApprovalCard approval={approval()} />, { ...base, out: { apr_1: ['iPhone · Safari'] } })).toContain('Also on iPhone · Safari');
    expect(render(<ApprovalCard approval={approval()} />, base)).not.toContain('Also on');
  });

  it('says where an answer came from', () => {
    const html = render(
      <ApprovalCard approval={approval({ state: 'granted', decidedBy: 'person', decidedVia: 'phone', decidedViaLabel: 'iPhone · Safari' })} />,
      null,
    );
    expect(html).toContain('Approved from iPhone · Safari');
    const tg = render(<ApprovalCard approval={approval({ state: 'denied', decidedBy: 'person', decidedVia: 'telegram', decidedViaLabel: 'Telegram' })} />, null);
    expect(tg).toContain('Denied from Telegram');
  });

  it('says a waiting card is also in Telegram', () => {
    expect(render(<ApprovalCard approval={approval()} />, { ...base, out: { apr_1: ['iPhone', 'Telegram'] } })).toContain('Also on iPhone and Telegram');
  });
});
