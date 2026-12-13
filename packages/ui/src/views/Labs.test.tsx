import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { DesktopControlGroup } from './Labs.js';
import { EarlyFeaturesGroup } from './settings/Advanced.js';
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
  it('Early features: desktop control, agents that learn and agent payments, each one switch', async () => {
    const html = await wrap(<EarlyFeaturesGroup />);
    expect(html).toContain('id="sx-early"');
    expect(html).toContain('Early features');
    const switches = [...html.matchAll(/<button[^>]*role="switch"[^>]*>/g)].map((m) => m[0]);
    expect(switches).toHaveLength(3);
    // Desktop control starts off; the fixture workspace has learning on.
    expect(switches[0]).toContain('aria-checked="false"');
    expect(switches[1]).toContain('aria-checked="true"');
    expect(html).toContain('Desktop control');
    expect(html).toContain('Agents that learn');
    expect(html).toContain('Agent payments');
    expect(html).toContain('applies to new conversations');
    expect(html).toContain('Money, deleting and new recipients always ask');
    expect(html).not.toContain('Suggest improvements');
  });

  it('desktop control lives under What agents can do: the apps, the kill switch and the record', async () => {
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
