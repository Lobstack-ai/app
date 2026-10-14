import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { LabsTab } from './Labs.js';
import { ComputerBar } from '../components/ComputerBar.js';
import { BrowserTab } from '../components/canvas/BrowserTab.js';

async function wrap(el: JSX.Element): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
}

describe('Labs and computer use in the app', () => {
  it('Labs says what the daemon enforces, and the switch starts off', async () => {
    const html = await wrap(<LabsTab />);
    expect(html).toContain('Desktop control (Labs)');
    // The first switch is desktop control; the fixture workspace has payments on, not it.
    const switches = [...html.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0]);
    expect(switches[0]).not.toMatch(/checked/);
    expect(html).toContain('inside the apps you list below');
    expect(html).toContain('after you say yes for that');
    expect(html).toContain('Stop Computer Use Now');
  });

  it('Agent Payments is a second Labs switch, and says when a change takes effect', async () => {
    const html = await wrap(<LabsTab />);
    expect(html).toContain('Agent Payments');
    expect(html).toContain('Agent payments (Labs)');
    expect(html).toContain('Test money only.');
    expect(html).toContain('applies to new conversations');
  });

  it('Bots that learn is one switch, on, that says nothing changes until you keep it', async () => {
    const html = await wrap(<LabsTab />);
    expect(html).toMatch(/<input type="checkbox" checked=""[^>]*\/><span class="check__label">Agents that learn<\/span>/);
    expect(html).not.toContain('Suggest improvements');
    expect(html).not.toContain('Let agents earn autonomy');
    expect(html).toContain('Nothing changes until you press Keep');
    expect(html).toContain('undone for 7 days');
  });

  it('no bar while no bot has the computer', async () => {
    expect(await wrap(<ComputerBar />)).toBe('');
  });

  it('the live browser waits for its first picture, with no Take Over before there is a page', async () => {
    const html = await wrap(<BrowserTab botId="bot_ledger" />);
    expect(html).toContain('Ledger’s browser');
    expect(html).toContain('Waiting for the first picture');
    expect(html).not.toContain('Take Over');
  });

  it('the fixture daemon reports desktop control and its record', async () => {
    const t = new FixtureTransport();
    expect(await t.request('computer.status', {})).toMatchObject({ supported: true, halted: false });
    expect((await t.request('computer.audit', {})).map((a) => a.outcome)).toContain('refused');
  });
});
