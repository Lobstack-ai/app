import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { asksUnder, type FirstAnswerView } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Reports } from '../desktop/os/settings/Update.js';
import { FirstAnswerAsk, asksHere } from './FirstAnswerAsk.js';

/*
 * The one question under the first answer (founder, 2026-11-03: "Ask once,
 * right after."): shown once, after a live first answer only; Yes sends once,
 * No never; ignoring it sends nothing; Settings shows the same answer.
 */

const live: FirstAnswerView = {
  installedAt: '2026-11-02T10:00:00.000Z',
  firstAnswerAt: '2026-11-02T10:03:12.000Z',
  seconds: 192,
  backfilled: false,
  firstAnswerMessageId: 'msg_first',
  share: { available: true, on: false, asked: false, sentAt: null },
};

/** The fixtures, with `firstAnswer.*` answered like the daemon and every call counted. */
class Daemonish extends FixtureTransport {
  view: FirstAnswerView = live;
  shares: boolean[] = [];
  override request(method: string, params: unknown): Promise<never> {
    if (method === 'firstAnswer.get') return Promise.resolve(this.view) as never;
    if (method === 'firstAnswer.share') {
      const on = (params as { on: boolean }).on;
      this.shares.push(on);
      this.view = { ...this.view, share: { ...this.view.share, on, asked: true, sentAt: on ? '2026-11-02T10:04:00.000Z' : null } };
      return Promise.resolve(this.view) as never;
    }
    return (super.request as (m: string, p: unknown) => Promise<never>)(method, params);
  }
}

function render(view: FirstAnswerView): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <FirstAnswerAsk view={view} />
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

describe('the question under the first answer', () => {
  it('asks under that reply, and no other', () => {
    expect(asksUnder(live, 'msg_first')).toBe(true);
    expect(asksUnder(live, 'msg_other')).toBe(false);
    expect(asksUnder(null, 'msg_first')).toBe(false);
  });

  it('or under the lead’s reply when the first answer was a teammate’s part of it', () => {
    expect(asksHere(live, { id: 'msg_lead' }, { id: 'msg_first', partOf: 'msg_lead' })).toBe(true);
    expect(asksHere(live, { id: 'msg_lead' }, { id: 'msg_first', partOf: 'msg_else' })).toBe(false);
  });

  it('never for a figure worked out from an older install, or with nowhere to send it, or before there is one', () => {
    expect(asksUnder({ ...live, backfilled: true }, 'msg_first')).toBe(false);
    expect(asksUnder({ ...live, share: { ...live.share, available: false } }, 'msg_first')).toBe(false);
    expect(asksUnder({ ...live, seconds: null, firstAnswerAt: null }, 'msg_first')).toBe(false);
  });

  it('says it in one plain line, with Yes, No and what is sent', () => {
    const html = render(live);
    expect(html).toContain('That took 3 min 12 s from install. Share this number with Lobstack anonymously?');
    expect(html).toContain('What’s sent');
    expect(html).toMatch(/class="btn btn--primary btn--sm"[^>]*>Yes</);
    expect(html).toMatch(/class="btn btn--quiet btn--sm"[^>]*>No</);
    // Gold is only for approving an agent's work (calm.test.ts): not this.
    expect(html).not.toMatch(/btn--y[e]s/);
  });

  it('Yes sends once, and the question is gone; Settings shows it on', async () => {
    const store = new Store();
    const transport = new Daemonish();
    const actions = new Actions(store, transport);
    await actions.refreshFirstAnswer();
    expect(asksUnder(store.getSnapshot().firstAnswer, 'msg_first')).toBe(true);
    await actions.answerFirstAnswer(true);
    expect(transport.shares).toEqual([true]);
    const after = store.getSnapshot().firstAnswer!;
    expect(asksUnder(after, 'msg_first')).toBe(false);
    const settings = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Reports />
      </RuntimeProvider>,
    );
    expect(settings).toContain('Sent once, on');
    expect(settings, 'nothing left to turn off').not.toContain('role="switch"');
    transport.close();
  });

  it('No never sends, and the question is gone for good; Settings shows it off', async () => {
    const store = new Store();
    const transport = new Daemonish();
    const actions = new Actions(store, transport);
    await actions.refreshFirstAnswer();
    await actions.answerFirstAnswer(false);
    const after = store.getSnapshot().firstAnswer!;
    expect(after.share).toMatchObject({ on: false, asked: true, sentAt: null });
    expect(asksUnder(after, 'msg_first')).toBe(false);
    await actions.refreshFirstAnswer();
    expect(asksUnder(store.getSnapshot().firstAnswer, 'msg_first'), 'never re-asked').toBe(false);
    const settings = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Reports />
      </RuntimeProvider>,
    );
    expect(settings).toMatch(/role="switch" aria-checked="false"/);
    expect(settings).toContain('You said no');
    transport.close();
  });

  it('ignored, it stays and nothing is sent', async () => {
    const store = new Store();
    const transport = new Daemonish();
    const actions = new Actions(store, transport);
    await actions.refreshFirstAnswer();
    await actions.refreshFirstAnswer();
    expect(transport.shares).toEqual([]);
    expect(asksUnder(store.getSnapshot().firstAnswer, 'msg_first')).toBe(true);
    transport.close();
  });

  it('a finished run re-reads only while the question is still open', async () => {
    const store = new Store();
    const transport = new Daemonish();
    const actions = new Actions(store, transport);
    expect(actions.firstAnswerOpen(), 'not read yet').toBe(true);
    transport.view = { ...live, seconds: null, firstAnswerAt: null, firstAnswerMessageId: null };
    await actions.refreshFirstAnswer();
    expect(actions.firstAnswerOpen(), 'no answer yet').toBe(true);
    transport.view = live;
    await actions.refreshFirstAnswer();
    expect(actions.firstAnswerOpen(), 'answer in, question on screen').toBe(false);
    transport.close();
  });
});
