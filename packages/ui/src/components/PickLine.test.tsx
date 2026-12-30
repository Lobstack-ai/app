import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHANNEL_TEAM_DEFAULTS, type Bot, type Message, type RouteDecision } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { PickLine } from './PickLine.js';

/* "Ledger is taking this · Switch" under a person's message in a channel (agent channels, step 1). */

const ISO = '2026-10-29T09:00:00.000Z';

const bot = (id: string, name: string): Bot =>
  ({ id, workspaceId: 'ws', name, role: '', systemPrompt: '', archived: false, createdAt: ISO, updatedAt: ISO }) as unknown as Bot;

function render(route: RouteDecision): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [bot('bot_ledger', 'Ledger'), bot('bot_pipeline', 'Pipeline')],
    channels: [{ id: 'ch_1', workspaceId: 'ws', kind: 'channel', name: 'sales', ...CHANNEL_TEAM_DEFAULTS, memberBotIds: ['bot_ledger', 'bot_pipeline'], archived: false, createdAt: ISO }],
  });
  const message: Message = {
    id: 'msg_h',
    threadId: 'th_1',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Who is late paying?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: ISO,
    route,
  };
  store.openThreadView({
    thread: { id: 'th_1', channelId: 'ch_1', title: 'Late', runtimeSessionId: null, botId: 'bot_ledger', status: 'open', createdAt: ISO, lastActiveAt: ISO, skillHintDismissedAt: null },
    messages: [message],
    runs: [],
    steps: [],
    toolCalls: [],
    approvals: [],
    artifacts: [],
    attachments: [],
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <PickLine message={message} />
    </RuntimeProvider>,
  );
}

const picked = { botId: 'bot_ledger', source: 'rules' as const, why: 'Seemed the best fit' };

describe('the pick line', () => {
  it('is a div (its Switch menu is block content), with Switch on the latest message', () => {
    const html = render({ intent: 'chat', confidence: 1, source: 'default', reason: 'x', botId: 'bot_ledger', picked });
    expect(html.startsWith('<div class="msg__pick"')).toBe(true);
    expect(html).toContain('is taking this');
    expect(html).toContain('Switch');
  });

  it('has no Switch on a message handed off as a job', () => {
    const html = render({ intent: 'delegate', confidence: 1, source: 'model', reason: 'x', botId: 'bot_ledger', picked });
    expect(html).toContain('is taking this');
    expect(html).not.toContain('Switch');
  });
});
