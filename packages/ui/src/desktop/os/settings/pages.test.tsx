import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PerfCounters, type DevicesList, type ModelsView, type PerfSnapshot } from '@harness/core';
import { FixtureTransport } from '../../../client/fixtures.js';
import { settingsOpenFor } from '../../../lib/settingsSections.js';
import { Actions, RuntimeProvider } from '../../../state/app.js';
import { Store } from '../../../state/store.js';
import { placeFor, VIEW } from '../SettingsApp.js';
import { modelOf, paysWith } from '../../models.js';
import { Devices } from './Devices.js';
import { Program } from './Models.js';
import { PAGES, type PageId } from './pages.js';
import { Speed } from './Update.js';

async function booted() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, actions, transport };
}
const draw = (runtime: Awaited<ReturnType<typeof booted>>, node: ReactNode): string => renderToStaticMarkup(<RuntimeProvider runtime={runtime}>{node}</RuntimeProvider>);
const bare = (node: ReactNode): string => {
  const store = new Store();
  const transport = new FixtureTransport();
  return draw({ store, transport, actions: new Actions(store, transport) }, node);
};

describe('every page of Settings', () => {
  it('draws, in plain words, with nothing of the older app’s in it', async () => {
    const r = await booted();
    r.store.set({ simple: true });
    for (const id of Object.keys(PAGES) as PageId[]) {
      const Page = VIEW[id];
      const html = draw(r, <Page />);
      expect(/class="(?:[^"]* )?(?:sx-row|settings__\w+|pill|linkish|os-old)[ "]/.exec(html)?.[0], id).toBeUndefined();
      if (id === 'advanced') continue;
      // The design itself says “Lobstack Gateway” where plans are picked.
      expect(html.replace(/<[^>]+>/g, ' ').match(/\bNex\b|90th percentile|[Cc]ache (read|write)|BotFather|[Ss]ign in|Memory budget/)?.[0], id).toBeUndefined();
    }
  });

  it('has the place inside a page that an older link names', async () => {
    const r = await booted();
    for (const tab of ['labs', 'runs', 'data', 'routing', 'desktop'] as const) {
      const open = settingsOpenFor(tab);
      const Page = VIEW[placeFor(open)];
      expect(draw(r, <Page />), tab).toContain(`id="sx-${open.anchor}"`);
    }
    expect(placeFor(settingsOpenFor('phone'))).toBe('devices');
  });
});

describe('Models and Plans', () => {
  it('offers an agent on a program that is ready, and opens the one that is there', async () => {
    const r = await booted();
    const row = { id: 'acp:opencode', kind: 'agent' as const, name: 'OpenCode', line: 'Uses the provider you set up in OpenCode', mark: { kind: 'initials' as const, text: 'OC' }, status: null, isDefault: false };
    expect(draw(r, <Program row={row} />)).toContain('Make an Agent');
    expect(draw(r, <Program row={{ ...row, status: 'needs_sign_in' }} />)).not.toContain('Make an Agent');
    expect(draw(r, <Program row={{ ...row, status: 'not_installed', installUrl: 'https://opencode.ai' }} />)).not.toContain('Make an Agent');
    const bot = await r.actions.createBot({ name: 'Coder', role: '', systemPrompt: '' }, { open: false });
    await r.actions.updateBot(bot!.id, { runtime: 'acp:opencode' });
    expect(draw(r, <Program row={row} />)).toContain('Open Coder');
  });

  it('names a program an agent thinks with, instead of saying it isn’t connected', () => {
    const v = { models: [], makers: [], agents: {}, default: '' } as unknown as ModelsView;
    const m = modelOf(v, 'acp:opencode');
    expect([m.name, m.maker, paysWith(m)]).toEqual(['OpenCode', 'opencode', 'Your own account with it']);
  });
});

describe('Devices', () => {
  it('lists what is on the account, and what each may approve', async () => {
    const r = await booted();
    const html = draw(r, <Devices initial={await r.actions.listDevices()} />);
    expect(html).toContain('This Computer');
    expect(html).toContain('Dan’s iPhone');
    expect(html).toContain('iOS · seen 3 hrs ago');
    expect(html).toContain('Windows · seen 4 days ago');
    expect(html.match(/>Log Out</g)).toHaveLength(2);
  });

  it('says why there is no list, and never “offline” when it is something else', () => {
    const say = (status: DevicesList['status']): string => bare(<Devices initial={{ status, devices: [] }} />);
    expect(say('offline')).toContain('Can’t reach Lobstack right now');
    expect(say('offline')).not.toContain('>Rename<');
    expect(say('unavailable')).toContain('can’t be listed yet');
    expect(say('unavailable')).not.toContain('Can’t reach');
    expect(say('signed-out')).toContain('Log In');
  });

  it('logging this computer out logs out', async () => {
    const r = await booted();
    expect(await r.actions.revokeDevice('dev_mac')).toEqual({ ok: true, signedOut: true });
    expect(r.store.getSnapshot().provider?.lobstack.hasKey).toBe(false);
    expect(await r.actions.listDevices()).toEqual({ status: 'signed-out', devices: [] });
  });
});

const MB = 1024 * 1024;

function snapshot(build: (p: PerfCounters) => void): PerfSnapshot {
  const p = new PerfCounters();
  build(p);
  return p.snapshot();
}

const html = (s: PerfSnapshot): string => bare(<Speed initial={s} />);

describe('Speed and memory', () => {
  it('says how long opening took and how much memory is in use, in words', () => {
    const out = html(
      snapshot((p) => {
        p.mark('shell.launch', 1_000);
        p.mark('daemon.processStart', 1_200);
        p.mark('daemon.listening', 1_700);
        p.mark('ui.interactive', 3_400);
        p.sampleMemory({ rssBytes: 142 * MB, heapUsedBytes: 40 * MB, heapTotalBytes: 60 * MB, externalBytes: MB });
      }),
    );
    expect(out).toContain('Opened in 2.4 seconds');
    expect(out).toContain('500 ms of that was the background service starting.');
    expect(out).toContain('Using 142 MB of memory');
    expect(out).not.toMatch(/rss|heap|daemon|RPC/i);
  });

  it('with no window time yet, says what it does know', () => {
    const out = html(
      snapshot((p) => {
        p.mark('daemon.processStart', 1_000);
        p.mark('daemon.listening', 1_360);
      }),
    );
    expect(out).toContain('The background service started in 360 ms');
    expect(out).not.toContain('memory');
  });

  it('shows nothing when there is nothing measured', () => {
    expect(html(snapshot(() => undefined))).toBe('');
  });
});
