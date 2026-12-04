import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { DevicesList } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { DevicesGroup, DevicesSection, deviceLine } from './Devices.js';
import { LobstackSignInView, accountLineIdentity } from '../../components/LobstackSignIn.js';

/*
 * Settings › Devices (Phase 0). The daemon asks lobstack.ai (server
 * account.ts); these prove the window lists what it is given, asks before a
 * Log Out, and says plainly when Lobstack cannot be reached.
 */

async function booted() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, actions, transport };
}

async function render(node: ReactNode): Promise<string> {
  const runtime = await booted();
  return renderToStaticMarkup(<RuntimeProvider runtime={runtime}>{node}</RuntimeProvider>);
}

const noop = (): void => undefined;

describe('Settings › Devices', () => {
  it('lists the fixtures’ devices: this computer first, with a kind icon, the platform and when each was last seen', async () => {
    const { actions } = await booted();
    const list = await actions.listDevices();
    expect(list.status).toBe('ready');
    const html = await render(<DevicesSection initial={list} />);
    expect(html).toContain('id="sx-title">Devices</h2>');
    expect(html).toContain('Brandon’s MacBook Pro');
    expect(html).toContain('macOS · This computer');
    expect(html).toContain('Brandon’s iPhone');
    expect(html).toContain('iOS · Last seen 3 hrs ago');
    expect(html).toContain('Studio PC');
    expect(html).toContain('Windows · Last seen 4 days ago');
    expect(html.indexOf('MacBook')).toBeLessThan(html.indexOf('iPhone'));
    expect(html.match(/class="sx-row__lead"><svg/g)).toHaveLength(3);
    expect(html.match(/>Rename</g)).toHaveLength(3);
    expect(html.match(/>Log Out</g)).toHaveLength(3);
  });

  it('asks before logging a device out, in the brand’s words', async () => {
    const { actions } = await booted();
    const list = await actions.listDevices();
    const html = await render(<DevicesGroup list={list} onRetry={noop} onChanged={noop} confirming="dev_iphone" />);
    expect(html).toContain('Log out <strong>Brandon’s iPhone</strong>? It will need to log in again.');
    expect(html).toMatch(/>Log Out<\/button>/);
    expect(html).toContain('Cancel');
  });

  it('offline: says Lobstack can’t be reached and offers Retry, nothing else', async () => {
    const html = await render(<DevicesGroup list={{ status: 'offline', devices: [] }} onRetry={noop} onChanged={noop} />);
    expect(html).toContain('Can’t reach Lobstack right now');
    expect(html).toContain('Retry');
    expect(html).not.toContain('Rename');
  });

  it('against a site without devices yet, says so rather than “offline”', async () => {
    const html = await render(<DevicesGroup list={{ status: 'unavailable', devices: [] }} onRetry={noop} onChanged={noop} />);
    expect(html).toContain('Your devices aren’t available yet');
    expect(html).not.toContain('Can’t reach');
  });

  it('signed out: the Log In row, not a list', async () => {
    const html = await render(<DevicesGroup list={{ status: 'signed-out', devices: [] }} onRetry={noop} onChanged={noop} />);
    expect(html).toContain('Log In');
    expect(html).not.toContain('This computer');
  });

  it('logging this computer out from the list is Log Out', async () => {
    const { actions, store } = await booted();
    const r = await actions.revokeDevice('dev_mac');
    expect(r).toEqual({ ok: true, signedOut: true });
    expect(store.getSnapshot().provider?.lobstack.hasKey).toBe(false);
    expect((await actions.listDevices()) satisfies DevicesList).toEqual({ status: 'signed-out', devices: [] });
  });

  it('a line per device', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(deviceLine({ id: 'a', kind: 'phone', platform: 'android', name: 'P', appVersion: null, lastSeenAt: '2026-12-02T11:59:50Z', current: false }, now)).toBe(
      'Android · Last seen just now',
    );
    expect(deviceLine({ id: 'a', kind: 'browser', platform: 'web', name: 'P', appVersion: null, lastSeenAt: null, current: false }, now)).toBe('Web');
  });
});

describe('the account row', () => {
  it('shows the email and plan once lobstack.ai has said who it is', () => {
    expect(accountLineIdentity({ email: 'b@northwind.dev', plan: 'team' })).toBe('b@northwind.dev · Team plan');
    const html = renderToStaticMarkup(
      <LobstackSignInView
        phase={{ kind: 'idle' }}
        account={{ kind: 'signed-in', orgName: 'Northwind', keyHint: '••••b2', detail: '' }}
        variant="row"
        identity={{ userId: 'u', email: 'b@northwind.dev', name: 'B', avatarUrl: null, org: { id: 'o', name: 'Northwind' }, plan: 'free', deviceId: 'd' }}
        onStart={noop}
        onOpen={noop}
        onCopy={noop}
        onCancel={noop}
        onRetry={noop}
        onUseGateway={noop}
        onSignOut={noop}
        onSignOutCancel={noop}
        onSignOutConfirm={noop}
      />,
    );
    expect(html).toContain('b@northwind.dev · Free plan');
  });
});
