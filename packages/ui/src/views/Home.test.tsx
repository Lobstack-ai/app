import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HomeOverview } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { HomePage } from './Home.js';

async function render(first: HomeOverview['firstRun'], edit?: (o: HomeOverview) => void): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const data = await transport.request('home.overview', {});
  data.firstRun = first;
  edit?.(data);
  store.set({ view: { kind: 'home' } });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <HomePage data={data} />
    </RuntimeProvider>,
  );
}

describe('Home', () => {
  /*
   * The getting-started card is the guided first run. It is not over when the
   * bot has said hello -- only when a run used a tool or made a file -- so the
   * card is keyed to the daemon's count of real tasks, never to "a message
   * exists".
   */
  it('shows getting started until a real task and a document exist', async () => {
    expect(await render({ realTasks: 0, documents: 0 })).toContain('Get your first real piece of work done');
    expect(await render({ realTasks: 1, documents: 0 })).toContain('Get your first real piece of work done');
    expect(await render({ realTasks: 1, documents: 1 })).not.toContain('Get your first real piece of work done');
  });

  /*
   * Job first: the card asks what you want help with before it asks for any
   * setup, and says "AI account", never "engine".
   */
  it('asks what you want help with, in plain words, before any tools', async () => {
    const html = await render({ realTasks: 0, documents: 0 });
    expect(html).toContain('Choose what you want help with');
    expect(html).toContain('Follow up after sales calls');
    expect(html).toContain('More jobs');
    expect(html).not.toContain('Give an agent something to work with');
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\bengine\b/i);
  });

  it('offers a task to try that opens ready to send, not sent', async () => {
    const html = await render({ realTasks: 0, documents: 0 });
    expect(html).toContain('Try: write a one-page brief');
  });

  it('puts what needs you first, and lists live runs and recent documents', async () => {
    const html = await render({ realTasks: 3, documents: 4 });
    const needs = html.indexOf('Needs you');
    const working = html.indexOf('Working now');
    const away = html.indexOf('Since you were away');
    expect(needs).toBeGreaterThan(-1);
    expect(needs).toBeLessThan(working);
    expect(working).toBeLessThan(away);
    expect(html).toContain('Recent documents');
    // The digest a routine rewrites every morning is one row, with versions.
    expect(html).toContain('3 versions');
    expect(html.match(/Morning inbox digest/g)?.length).toBe(1);
  });

  it('says so plainly when nothing is running', async () => {
    const html = await render({ realTasks: 3, documents: 4 }, (o) => {
      o.working = [];
    });
    expect(html).toContain('No agent is working right now.');
  });
});
