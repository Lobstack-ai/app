import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HomeOverview } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { HomePage, groupRepeats } from './Home.js';

async function render(first: HomeOverview['firstRun'], edit?: (o: HomeOverview) => void, noAgents = false): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const data = await transport.request('home.overview', {});
  data.firstRun = first;
  edit?.(data);
  store.set({ view: { kind: 'home' }, ...(noAgents ? { bots: [] } : {}) });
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
    const html = await render({ realTasks: 0, documents: 0 }, undefined, true);
    expect(html).toContain('Choose what you want help with');
    expect(html).toContain('Follow up after sales calls');
    expect(html).toContain('More jobs');
    expect(html).not.toContain('Give an agent something to work with');
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\bengine\b/i);
  });

  it('counts its steps from the steps it shows, and ticks "choose a job" once an agent exists', async () => {
    const html = await render({ realTasks: 0, documents: 0 });
    expect(html).toMatch(/2 of 4 done/);
    expect(html).toContain('agents are ready to work.');
    // With no agents yet, the jobs are offered once: in the card, not again under Needs you.
    const empty = await render({ realTasks: 0, documents: 0 }, undefined, true);
    expect(empty.split('Choose what you want help with').length - 1).toBe(1);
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

  /*
   * UX 1: before the approvals have been read, Needs you is its loading
   * shape -- never "Nothing needs you" followed by a list that pushes the
   * page down -- and the body waits for the overview as a whole.
   */
  it('draws the loading shape, not the all-clear, until approvals are read', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const data = await transport.request('home.overview', {});
    store.set({ view: { kind: 'home' }, approvalsLoaded: false });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <HomePage data={data} />
      </RuntimeProvider>,
    );
    expect(html).toContain('data-home-loading');
    expect(html).toContain('Loading what needs you');
    expect(html).not.toContain('Nothing needs you');
    expect(html).not.toContain('Review');
  });

  it('waits for the overview before drawing the body', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    store.set({ view: { kind: 'home' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <HomePage data={null} />
      </RuntimeProvider>,
    );
    expect(html).toContain('data-home-loading');
    // Every section's heading is there, so the shape is the page's shape.
    for (const t of ['Needs you', 'Working now', 'Since you were away', 'Recent documents']) expect(html).toContain(t);
  });

  it('reads approvals and suggestions at boot, so Home draws whole', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    expect(store.getSnapshot().approvalsLoaded).toBe(false);
    expect(store.getSnapshot().improvementCounts).toBeNull();
    await actions.boot();
    expect(store.getSnapshot().approvalsLoaded).toBe(true);
    expect(store.getSnapshot().improvementCounts).not.toBeNull();
    const html = await render({ realTasks: 3, documents: 4 });
    expect(html).not.toContain('data-home-loading');
  });

  /*
   * UX 2: the summary line never says "No agent is working" before the
   * overview has said so; it is a grey bar until then.
   */
  it('does not claim nobody is working before the overview has answered', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    store.set({ view: { kind: 'home' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <HomePage data={null} />
      </RuntimeProvider>,
    );
    expect(html).not.toContain('No agent is working');
    expect(html).not.toContain('waiting on you');
    expect(html).toContain('Loading what your agents are doing');
  });

  it('says what is happening once the overview is in', async () => {
    const html = await render({ realTasks: 3, documents: 4 }, (o) => {
      o.working = [];
    });
    expect(html).toContain('No agent is working');
    expect(html).not.toContain('Loading what your agents are doing');
  });
});

describe('Home’s numbers are true (UX 12)', () => {
  async function boot() {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const data = await transport.request('home.overview', {});
    data.firstRun = { realTasks: 3, documents: 4 };
    store.set({ view: { kind: 'home' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <HomePage data={data} />
      </RuntimeProvider>,
    );
    return { store, data, html, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
  }

  it('the headline counts agents and tasks apart, from the fixture’s own runs', async () => {
    const { data, text } = await boot();
    const live = data.working.filter((r) => r.run.status === 'running' || r.run.status === 'queued');
    const agents = new Set(live.map((r) => r.run.botId)).size;
    expect(agents).toBeLessThanOrEqual(live.length);
    const words = agents === 0 ? 'No agent is working' : `${agents} agent${agents === 1 ? '' : 's'} working on ${live.length} task${live.length === 1 ? '' : 's'}`;
    expect(text).toContain(words);
    expect(text).not.toMatch(/\d+ agents are working/);
  });

  it('"Needs you" counts exactly what Approvals lists', async () => {
    const { store, html } = await boot();
    const n = store.getSnapshot().pendingApprovals.length;
    expect(n).toBeGreaterThan(0);
    expect(html).toMatch(new RegExp(`Needs you<span class="hsect__count hsect__count--hot">${n}</span>`));
    expect(html).toContain(`${n} waiting on you`);
  });

  it('a refused sign-in is its own row under "To fix", and named as a sign-in', async () => {
    const { html, text } = await boot();
    expect(text).toMatch(/To fix \d+/);
    expect(text).toMatch(/can’t sign in to [A-Z]/);
    expect(html.indexOf('To fix')).toBeLessThan(html.indexOf('Fix sign-in'));
    expect(text).toContain('can’t work');
  });
});

describe('Working now is work in progress only (UX 13)', () => {
  async function working() {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const data = await transport.request('home.overview', {});
    data.firstRun = { realTasks: 3, documents: 4 };
    store.set({ view: { kind: 'home' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <HomePage data={data} />
      </RuntimeProvider>,
    );
    const at = html.indexOf('aria-label="Working now"');
    const section = html.slice(at, html.indexOf('</section>', at));
    return { data, section };
  }

  it('leaves out tasks waiting on you; they are in Needs you', async () => {
    const { data, section } = await working();
    expect(data.working.some((r) => r.run.status === 'awaiting_approval')).toBe(true);
    expect(section).not.toContain('hstatus--awaiting_approval');
    expect(section).not.toContain('>Needs you<');
  });

  it('groups by agent and shows five, then "Show all"', async () => {
    const { data, section } = await working();
    const live = data.working.filter((r) => r.run.status === 'running' || r.run.status === 'queued');
    const agents = new Set(live.map((r) => r.run.botId)).size;
    expect(section.match(/class="hgroup"/g)?.length).toBeLessThanOrEqual(agents);
    expect(section.match(/hrow--in-group/g)?.length).toBe(Math.min(5, live.length));
    expect(section).toContain(`<span class="hsect__count">${live.length}</span>`);
    if (live.length > 5) expect(section).toContain(`Show all ${live.length}`);
  });
});

describe('repeat runs on Home (UX sweep A-19)', () => {
  const r = (id: string, title: string, status: string, botId = 'b1') =>
    ({ run: { id, status, botId, prompt: title, costUsd: 0 }, threadTitle: title }) as never;

  it('folds the same task into one row, newest first', () => {
    const groups = groupRepeats([r('1', 'Month-end check', 'done'), r('2', 'Supplier invoices', 'done'), r('3', 'Month-end check', 'done', 'b2')]);
    expect(groups.map((g) => g.map((x: { run: { id: string } }) => x.run.id))).toEqual([['1', '3'], ['2']]);
  });

  it('never hides a failure inside a group of successes', () => {
    const groups = groupRepeats([r('1', 'Month-end check', 'done'), r('2', 'Month-end check', 'failed')]);
    expect(groups).toHaveLength(2);
  });

  it('leaves untitled runs alone', () => {
    expect(groupRepeats([r('1', '', 'done'), r('2', '', 'done')])).toHaveLength(2);
  });
});
