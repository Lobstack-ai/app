import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Message } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { RouteChip } from './RouteChip.js';

const base: Message = {
  id: 'm',
  threadId: 't',
  authorKind: 'human',
  authorId: 'user',
  bodyMd: 'Make a deck about Q3',
  handoffFromBotId: null,
  askedBotId: null,
  refusal: null,
  parentId: null,
  triggerDepth: 0,
  createdAt: new Date().toISOString(),
};

async function wrap(el: JSX.Element): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
}

describe('the intent chip', () => {
  it('says what the router chose, and is a button that changes it', async () => {
    const html = await wrap(<RouteChip message={{ ...base, route: { intent: 'create', kind: 'deck', confidence: 0.92, source: 'rule', reason: 'You asked for a deck' } }} />);
    expect(html).toContain('Making a deck');
    expect(html).toMatch(/aria-haspopup="menu"/);
    expect(html).not.toContain('is-quiet');
  });

  it('is quiet on a plain chat, there to hand it off after all', async () => {
    const html = await wrap(<RouteChip message={base} />);
    expect(html).toContain('is-quiet');
    expect(html).toContain('Chat');
  });

  it('stays quiet on a chat that was only recorded for its channel pick', async () => {
    const html = await wrap(
      <RouteChip
        message={{ ...base, route: { intent: 'chat', confidence: 1, source: 'default', reason: 'A conversation', botId: 'b', picked: { botId: 'b', source: 'rules', why: 'Mentions leads' } } }}
      />,
    );
    expect(html).toContain('is-quiet');
  });
});
