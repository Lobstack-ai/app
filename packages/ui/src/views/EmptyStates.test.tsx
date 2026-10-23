import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ConnectorCatalogEntry } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Connectors } from './Connectors.js';
import { Skills } from './Skills.js';

function render(node: JSX.Element, catalog: ConnectorCatalogEntry[] = []): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [], connectors: [], skills: [], catalog, view: { kind: 'connectors' } });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ');

/*
 * An empty screen is the first lesson in what it is for: one sentence of what
 * the thing is, then one thing to do -- in plain words.
 */
describe('empty states that teach', () => {
  it('Connectors says what a connector is and offers one way on', () => {
    const html = render(<Connectors />);
    expect(html).toContain('Nothing connected yet.');
    expect(html).toContain('A connector lets your agents work in one of your apps');
    expect(html).toContain('See what you can connect');
    expect(text(html)).not.toMatch(/\bMCP\b/);
  });

  it('calls the bring-your-own server a custom tool, and keeps MCP to the detail', async () => {
    const catalog = await new FixtureTransport().request('connector.catalog', {});
    const html = render(<Connectors />, catalog);
    expect(html).toContain('Add a custom tool');
    expect(html).toContain('Custom tool (command on this computer)');
    expect(html).not.toContain('Any MCP server');
  });

  it('Skills leads with what a skill is and the ready-made ones, before pasting a file', () => {
    const html = render(<Skills />);
    expect(html).toContain('No skills yet.');
    expect(html).toContain('A skill is a written method');
    expect(html.indexOf('Browse ready-made skills')).toBeLessThan(html.indexOf('Or paste your own'));
    expect(text(html)).not.toMatch(/\bengine\b/i);
  });
});
