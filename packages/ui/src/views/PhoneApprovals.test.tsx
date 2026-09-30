import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { Approval, PhoneRelayView } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard } from '../components/ApprovalCard.js';
import { PhoneTab } from './PhoneApprovals.js';

/*
 * Settings › Phone approvals, and what a card says about a phone. The daemon
 * does the pairing and the sealing (server/src/relay); these prove the window
 * says it plainly.
 */

const base: PhoneRelayView = { available: true, reason: null, phones: [], window: '1h', pairing: null, out: {} };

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
    expect(html).toContain('Payments show on the phone, but you approve them here.');
    expect(html).toContain('Scheduled runs never ask your phone.');
    expect(html).toContain('Pair a phone</button>');
    expect(html).toContain('Until the run ends');
    expect(html).not.toContain('Paired phones');
  });

  it('asks for Sign in with Lobstack first', () => {
    const html = render(<PhoneTab />, { ...base, available: false, reason: 'Sign in with Lobstack first, in Settings › AI engine.' });
    expect(html).toContain('Sign in with Lobstack first');
    expect(html).not.toContain('Pair a phone</button>');
  });

  it('draws the QR code with its countdown, then the code to compare', () => {
    const waiting = render(<PhoneTab />, {
      ...base,
      pairing: { step: 'waiting', pairingId: 'pr_x', url: 'https://www.lobstack.ai/approve/pair#p=pr_x', expiresAt: new Date(Date.now() + 272_000).toISOString() },
    });
    expect(waiting).toContain('<svg class="phone__qr"');
    expect(waiting).toMatch(/This code works for 4:3\d\./);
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
  });
});
