import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { DesktopControlGroup } from './Labs.js';
import { Advanced } from '../desktop/os/settings/Advanced.js';
import { ComputerBar } from '../components/ComputerBar.js';
import { BrowserTab } from '../components/canvas/BrowserTab.js';

async function wrap(el: JSX.Element): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
}

describe('Early features and computer use in the app', () => {
  it('Early features: using apps, agents that learn and agent payments, each one switch', async () => {
    const html = await wrap(<Advanced />);
    const early = html.slice(html.indexOf('id="sx-early"'), html.indexOf('id="sx-model-routing"'));
    const on = [...early.matchAll(/role="switch"[^>]*aria-checked="(\w+)"/g)].map((m) => m[1]);
    // Using this computer starts off; the fixture workspace has learning on.
    expect(on.slice(0, 2)).toEqual(['false', 'true']);
    expect(on).toHaveLength(3);
    for (const words of ['Agents can use apps here', 'Agents that learn', 'Agent payments', 'For new conversations', 'Money, deleting and someone new always ask']) expect(early).toContain(words);
  });

  it('desktop control lives under Permissions: the apps, the kill switch and the record', async () => {
    const html = await wrap(<DesktopControlGroup />);
    expect(html).toContain('Apps agents may use');
    expect(html).toContain('Stop now');
    expect(html).toContain('Show the record');
    expect(html).toContain('Advanced › Early features');
  });

  it('no bar while no bot has the computer', async () => {
    expect(await wrap(<ComputerBar />)).toBe('');
  });

  it('the live browser waits for its first picture, with no Take over before there is a page', async () => {
    const html = await wrap(<BrowserTab botId="bot_ledger" />);
    expect(html).toContain('Ledger’s browser');
    expect(html).toContain('Waiting for the first picture');
    expect(html).not.toContain('Take over');
  });

  it('the fixture daemon reports desktop control and its record', async () => {
    const t = new FixtureTransport();
    expect(await t.request('computer.status', {})).toMatchObject({ supported: true, halted: false });
    expect((await t.request('computer.audit', {})).map((a) => a.outcome)).toContain('refused');
  });
});
