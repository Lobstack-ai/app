import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TRIGGER_CATALOG_INFO, type Routine, type Trigger } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store, type AppState } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { SourceSettings, Automations as Triggers, fromTrigger } from './Triggers.js';

/**
 * What this screen SAYS, which is the part that decides whether it reads as
 * working.
 *
 * Two behaviours are correct and look like faults, and the only thing standing
 * between them and a bug report is a sentence: a trigger runs with nobody
 * watching (so no commands, no clicks, no payments), and a schedule is a
 * routine (so it is listed here, but made and edited as one).
 */

function render(triggers: Trigger[] = [], extra: Partial<AppState> = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    view: { kind: 'triggers' },
    triggers,
    triggerCatalog: TRIGGER_CATALOG_INFO,
    bots: [],
    ...extra,
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Triggers />
    </RuntimeProvider>,
  );
}

const trigger = (over: Partial<Trigger> = {}): Trigger => ({
  id: 'trg_1',
  botId: 'bot_1',
  name: 'CI red',
  kind: 'ci_failed',
  source: 'github',
  instructionMd: 'find out why',
  toolAllowlist: [],
  sourceThreadId: null,
  repoFilter: 'acme/api',
  actorLogin: null,
  secretRef: 'trigger:x',
  enabled: true,
  lastEventAt: null,
  lastRunAt: null,
  lastRefusalAt: null,
  lastRefusal: null,
  runsToday: 0,
  runsTodayDate: null,
  createdAt: new Date().toISOString(),
  config: {},
  filter: { match: 'all', conditions: [] },
  postChannelId: null,
  maxPerMinute: 6,
  maxPerDay: 100,
  createdBy: 'person',
  inboxId: null,
  lastCheckAt: null,
  nextCheckAt: null,
  ...over,
});

describe('the page', () => {
  it('says a trigger runs with nobody watching, and what that rules out', () => {
    const html = render();
    expect(html).toContain('runs with nobody watching');
    expect(html).toContain('no commands');
    expect(html).toContain('no payments');
  });

  it('lists schedules and events in one list, with a When column', () => {
    const routine = {
      id: 'rtn_1',
      botId: 'bot_1',
      name: 'Morning sweep',
      instructionMd: 'sweep',
      toolAllowlist: [],
      sourceThreadId: null,
      scheduleCron: '30 6 * * 1-5',
      enabled: true,
      lastRunAt: null,
      nextRunAt: new Date(Date.now() + 3_600_000).toISOString(),
      createdAt: new Date().toISOString(),
    } satisfies Routine;
    const html = render([trigger()], { routines: [routine] });
    expect(html).toContain('Morning sweep');
    expect(html).toContain('>When<');
    expect(html).toContain('Weekdays at 06:30');
    // One list: both rows in it, and no separate "On a schedule" section repeating the schedules.
    expect(html.match(/class="trg-list"/g)).toHaveLength(1);
    expect(html).not.toContain('On a schedule');
    // One way to add one.
    expect(html.match(/New automation/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it('tells the person a bot can set one up, and that nothing is saved without approval', () => {
    expect(render()).toContain('nothing is saved until you approve');
  });
});

describe('a trigger row', () => {
  it('says what fires it, in words, for a source that is not GitHub', () => {
    const html = render([
      trigger({
        id: 'trg_2',
        name: 'Invoices',
        kind: 'custom',
        source: 'folder',
        config: { path: '/Users/sam/Invoices', glob: '**/*.pdf', change: 'added' },
      }),
    ]);
    expect(html).toContain('A file matching **/*.pdf is added in /Users/sam/Invoices');
    expect(html).toContain('Test');
  });

  it('marks a trigger a bot set up', () => {
    const html = render([trigger({ createdBy: 'bot', enabled: false, kind: 'custom', source: 'app', config: { event: 'run_failed' } })]);
    expect(html).toContain('set up by an agent');
    expect(html).toContain('aria-checked="false"');
  });

  it('says what it earned when it did earn something', () => {
    const html = render([trigger({ toolAllowlist: ['github/get_issue', 'github/list_runs'] })]);
    expect(html).toContain('2 tool(s)');
  });

  it('explains a refusal instead of showing a code', () => {
    const html = render([trigger({ lastRefusal: 'unmatched', lastRefusalAt: new Date().toISOString() })]);
    expect(html).toContain('Not the kind this one listens for');
    expect(html).not.toContain('>unmatched<');
  });

  it('says the filter in words', () => {
    const html = render([
      trigger({
        kind: 'custom',
        source: 'webhook',
        config: { signature: 'stripe' },
        filter: { match: 'all', conditions: [{ field: 'json.type', op: 'equals', value: 'charge.refunded' }] },
      }),
    ]);
    expect(html).toContain('signed by Stripe');
    expect(html).toContain('only when json.type is “charge.refunded”');
  });

  it('never renders a secret, because no read can carry one', () => {
    const html = render([trigger()]);
    expect(html).not.toContain('secretRef');
    expect(html).not.toContain('trigger:x');
  });

  it('survives a row from an older daemon that has no filter or config', () => {
    const old = trigger();
    delete (old as Partial<Trigger>).filter;
    delete (old as Partial<Trigger>).config;
    expect(() => render([old])).not.toThrow();
  });
});

describe('a webhook address a bot made', () => {
  it('is shown to the person, once, with Copy -- and says the bot was not told it', () => {
    const html = render([], {
      issuedUrls: [{ triggerId: 'trg_9', name: 'New order', url: 'https://www.lobstack.ai/api/hooks/inb_1.tok' }],
    });
    expect(html).toContain('An agent set up “New order”');
    expect(html).toContain('https://www.lobstack.ai/api/hooks/inb_1.tok');
    expect(html).toContain('The agent was not told this address');
    expect(html).toContain('Copy');
  });
});

describe('simple mode', () => {
  const settings = (simple: boolean): string => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', simple, connectors: [], bots: [] });
    const draft = fromTrigger(trigger({ source: 'connector', kind: 'connector' as Trigger['kind'], config: { connectorId: 'c1', tool: 'list_issues' } }));
    return renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <SourceSettings draft={draft} set={() => {}} tables={[]} signedIn />
      </RuntimeProvider>,
    );
  };

  it('hides the raw JSON arguments of an app check', () => {
    expect(settings(false)).toContain('Arguments (JSON)');
    expect(settings(true)).not.toContain('Arguments (JSON)');
  });

  it('still lists a webhook made in Advanced', () => {
    const html = render([trigger({ id: 'trg_w', name: 'Shop orders', source: 'webhook', kind: 'webhook' as Trigger['kind'] })], { simple: true });
    expect(html).toContain('Shop orders');
  });
});
