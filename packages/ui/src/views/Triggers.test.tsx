import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TRIGGER_CATALOG_INFO, type Trigger } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Triggers } from './Triggers.js';

/**
 * What this screen SAYS, which is the part that decides whether it reads as
 * working.
 *
 * Two behaviours here are correct and look like faults, and the only thing
 * standing between them and a bug report is a sentence:
 *
 *   - a trigger made from scratch can read and report and nothing else, because
 *     an event run is unattended and `applyApprovalPolicy` auto-denies every
 *     write and denies `shell` outright;
 *   - on a loopback daemon there is no URL GitHub could post to, so there is
 *     none to show.
 */

function render(triggers: Trigger[] = []): string {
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
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Triggers />
    </RuntimeProvider>,
  );
}

const trigger = (over: Partial<Trigger> = {}): Trigger =>
  ({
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
    ...over,
  }) as Trigger;

describe('the empty state', () => {
  it('says what a trigger is, against the thing it is not', () => {
    /* "A routine fires on a clock, a trigger fires when something happens" is the
       whole distinction, and the two sit next to each other in the rail. */
    const html = render();
    expect(html).toContain('routine fires on a clock');
  });

  it('says both of the things that are true on purpose', () => {
    const html = render();
    /* Unattended, therefore narrow. */
    expect(html).toContain('runs with nobody watching');
    /* An address, not a story -- the rule the whole design rests on. */
    expect(html).toContain('handed an address, not a story');
  });
});

describe('a trigger row', () => {
  it('says what an empty allowlist means, rather than leaving it to be discovered', () => {
    /*
     * THE SENTENCE THIS SCREEN NEEDS MOST. Without it the first three triggers
     * anybody makes appear broken: they read and report, every write is denied,
     * and nothing on screen says that is the design.
     */
    const html = render([trigger()]);
    expect(html).toContain('cannot run commands, write, or post a file');
    expect(html).toContain('save a trigger from a thread');
  });

  it('says what it earned when it did earn something', () => {
    const html = render([trigger({ toolAllowlist: ['github/get_issue', 'github/list_runs'] })]);
    expect(html).toContain('2 tool(s)');
    expect(html).not.toContain('cannot run commands');
  });

  it('explains a refusal instead of showing a code', () => {
    /*
     * A cap that engages silently looks exactly like a broken product, and there
     * is no thread to say it in -- the whole point is that no run started.
     */
    const html = render([
      trigger({ lastRefusal: 'unmatched', lastRefusalAt: new Date().toISOString() }),
    ]);
    expect(html).toContain('Not this trigger');
    expect(html).not.toContain('>unmatched<');
  });

  it('never renders a secret, because no read can carry one', () => {
    /* `Trigger` has no field for it by design. This asserts the type's promise is
       kept on screen as well as in the protocol. */
    const html = render([trigger()]);
    expect(html).not.toContain('secretRef');
    expect(html).not.toContain('trigger:x');
  });
});
