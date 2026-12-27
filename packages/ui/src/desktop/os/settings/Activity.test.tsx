import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentRecordsView } from '@harness/core';
import { Actions, RuntimeProvider } from '../../../state/app.js';
import { Store } from '../../../state/store.js';
import { FixtureTransport } from '../../../client/fixtures.js';
import { ACTIVITY_HINT, activityNote, ActivityRow } from './Activity.js';

const OFF: AgentRecordsView = { on: false, signedIn: true, waiting: 0, lastSentAt: null, problem: null };

describe('Settings › Privacy and Security › agent activity', () => {
  it('starts off, says what would go, and the switch turns it on', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const view = await actions.ask('agentRecords.get', {});
    expect(view).toMatchObject({ on: false });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ActivityRow view={view!} onChange={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain(ACTIVITY_HINT);
    expect(html).toContain('Off, so nothing about what your agents do is sent');
    expect(await actions.ask('agentRecords.set', { on: true })).toMatchObject({ on: true });
  });

  it('says plainly when it cannot send, and that turning it off does not erase the Console', () => {
    const on = { ...OFF, on: true };
    expect(activityNote({ ...on, signedIn: false })).toContain('Log in to Lobstack');
    expect(activityNote({ ...on, waiting: 1, problem: 'offline' })).toBe('Can’t reach Lobstack right now. 1 action is kept here and will be sent when it’s back');
    expect(activityNote({ ...on, waiting: 3, problem: 'refused' })).toBe('Lobstack isn’t taking these right now. 3 actions are kept here and will be sent when it does');
    expect(activityNote(on)).toContain('already sent stays in your Console');
  });
});
