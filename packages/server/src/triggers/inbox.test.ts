import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { Id } from '@harness/core';
import { makeKit, settle, startFakeInbox, type FakeInbox, type Kit } from '../__fixtures__/triggerKit.js';
import { InboxClient, InboxPoller, type Stored } from './inbox.js';
import { createTrigger, removeTrigger, rotateUrl } from './service.js';

/**
 * Webhooks through lobstack.ai, against a fake of the site that implements the
 * contract in docs/specs/trigger-inbox.md: create an inbox, POST to its public
 * address, long-poll, acknowledge.
 *
 * The properties that matter: the app only asks when there is something to
 * ask for; an event is stored before it is acknowledged, so nothing is lost
 * and nothing runs twice; an event for an inbox this install does not know is
 * left for whoever does; and what arrives reaches the bot marked untrusted.
 */

let kit: Kit;
let site: FakeInbox;
let signedIn = true;

afterEach(async () => {
  await kit?.close();
  await site?.close();
  signedIn = true;
});

async function setup(): Promise<{ poller: InboxPoller; client: () => InboxClient | null }> {
  site = await startFakeInbox();
  const client = (): InboxClient | null => (signedIn ? new InboxClient({ origin: site.origin, apiKey: site.apiKey }) : null);
  kit = await makeKit({ inbox: client, start: new Date().toISOString() });
  const poller = new InboxPoller({
    client,
    wanted: () => kit.store.triggers.list().some((t) => t.enabled && t.inboxId),
    store: (event): Stored => {
      if (!kit.store.triggers.byInbox(event.inbox_id)) return 'unknown';
      return kit.store.triggers.storeInboxEvent({
        id: event.id,
        inboxId: event.inbox_id,
        receivedAt: event.received_at,
        contentType: event.content_type,
        headers: event.headers,
        body: event.body,
      })
        ? 'stored'
        : 'duplicate';
    },
    handle: () => void kit.engine.handleInbox(),
    waitS: 0,
  });
  return { poller, client };
}

const bot = (): Id => kit.store.bots.findByName('Ops')!.id;
const runs = (): number => kit.events.filter((e) => e.event === 'message.created' && (e.data as { message: { authorKind: string } }).message.authorKind === 'system').length;

async function webhook(extra: Record<string, unknown> = {}) {
  return createTrigger(
    kit.service,
    {
      botId: bot(),
      name: 'Orders',
      source: 'webhook',
      config: { signature: 'none' },
      instructionMd: 'An order: {{json.data.id}} for {{json.data.customer}}.',
      ...extra,
    },
    'person',
  );
}

describe('making a webhook trigger', () => {
  it('makes an inbox on lobstack.ai and hands back its address once', async () => {
    await setup();
    const made = await webhook();
    expect(made.url).toMatch(new RegExp(`^${site.origin}/api/hooks/inb_[0-9a-f]+\\.`));
    expect(made.trigger.inboxId).toBe([...site.inboxes.keys()][0]);
    // The token is in the URL only: not on the row, not in any read.
    const token = made.url!.split('.').pop()!;
    expect(JSON.stringify(kit.store.triggers.list())).not.toContain(token);
  });

  it('refuses plainly when nobody is signed in', async () => {
    await setup();
    signedIn = false;
    await expect(webhook()).rejects.toThrow(/Sign in with Lobstack/);
  });

  it('a new address switches the old one off; removing the trigger revokes the inbox', async () => {
    await setup();
    const made = await webhook();
    const { url } = await rotateUrl(kit.service, made.trigger.id);
    expect(await site.send(made.url!, '{}')).toBe(404);
    expect(await site.send(url, '{}')).toBe(202);
    await removeTrigger(kit.service, made.trigger.id);
    expect(site.inboxes.get(made.trigger.inboxId!)!.revoked).toBe(true);
    expect(await site.send(url, '{}')).toBe(404);
  });
});

describe('the public address', () => {
  it('accepts a POST, refuses a wrong token like an unknown inbox, and answers GET with 405', async () => {
    await setup();
    const made = await webhook();
    expect(await site.send(made.url!, '{"a":1}')).toBe(202);
    expect(await site.send(made.url!.replace(/\.[^.]+$/, '.wrong'), '{"a":1}')).toBe(404);
    expect((await fetch(made.url!)).status).toBe(405);
  });
});

describe('collecting', () => {
  it('stores, acknowledges, and starts a run with the payload filled in and marked untrusted', async () => {
    const { poller } = await setup();
    const prompts: string[] = [];
    const original = kit.orchestrator.startRun.bind(kit.orchestrator);
    kit.orchestrator.startRun = async (input) => {
      prompts.push(input.promptForModel ?? '');
      return original(input);
    };
    const made = await webhook();
    await site.send(made.url!, JSON.stringify({ type: 'order.created', data: { id: 'ord_7', customer: 'Ada' } }));
    expect(await poller.once()).toBe(0);
    await kit.engine.handleInbox();
    await settle();
    expect(site.events.every((e) => e.acked)).toBe(true);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('<event_facts source="webhook:json.data.id" trust="untrusted">\nord_7\n</event_facts>');
    const log = kit.store.triggers.listEvents(made.trigger.id);
    expect(log.map((e) => e.outcome)).toEqual(['ran']);
    expect(log[0]!.summary).toBe('A webhook arrived: order.created');
    // Handled: the stored body is gone, only the fact it arrived remains.
    expect(kit.store.triggers.openInboxEvents()).toEqual([]);
  });

  it('acknowledges only after storing: an ack that fails costs a repeat, never a loss or a second run', async () => {
    const { poller } = await setup();
    const made = await webhook();
    await site.send(made.url!, JSON.stringify({ data: { id: 'ord_8' } }));
    // Poll succeeds, the ack fails.
    const original = InboxClient.prototype.ack;
    let failAck = true;
    InboxClient.prototype.ack = async function ack(this: InboxClient, ids: string[]) {
      if (failAck) {
        failAck = false;
        throw new Error('network went away');
      }
      return original.call(this, ids);
    };
    try {
      expect(await poller.once()).toBeGreaterThan(0);
      expect(site.events[0]!.acked).toBe(false);
      expect(kit.store.triggers.openInboxEvents()).toHaveLength(1);
      // Asked again: the same event comes back, is recognised, and is acked.
      await poller.once();
      expect(site.events[0]!.acked).toBe(true);
    } finally {
      InboxClient.prototype.ack = original;
    }
    await kit.engine.handleInbox();
    await settle();
    expect(runs()).toBe(1);
  });

  it('leaves an event for an inbox this install does not know unacknowledged', async () => {
    const { poller, client } = await setup();
    await webhook();
    const other = await client()!.createInbox('On my other laptop');
    await site.send(other.url, '{}');
    await poller.once();
    expect(site.events[0]!.acked).toBe(false);
  });

  it('asks nothing while no enabled trigger reads an inbox, or while signed out', async () => {
    const { poller } = await setup();
    expect(await poller.once()).toBeGreaterThan(0);
    expect(site.requests).toEqual([]);
    const made = await webhook();
    signedIn = false;
    await poller.once();
    expect(site.requests.filter((r) => r.path.startsWith('/api/v1/triggers/events'))).toEqual([]);
    signedIn = true;
    kit.store.triggers.update(made.trigger.id, { enabled: false });
    await poller.once();
    expect(site.requests.filter((r) => r.path.startsWith('/api/v1/triggers/events'))).toEqual([]);
  });

  it('backs off on errors, and waits ten minutes when the site has not switched webhooks on', async () => {
    const { poller } = await setup();
    await webhook();
    site.failNext(500, 2);
    const first = await poller.once();
    const second = await poller.once();
    expect(second).toBeGreaterThan(first);
    expect(poller.status().problem).toMatch(/lobstack.ai answered 500/);
    site.failNext(503);
    expect(await poller.once()).toBe(10 * 60_000);
    expect(poller.status().problem).toMatch(/not taking webhooks/);
    expect(await poller.once()).toBe(0);
    expect(poller.status().problem).toBeNull();
  });

  it('a long-poll that is waiting wakes as soon as something arrives', async () => {
    site = await startFakeInbox();
    const client = new InboxClient({ origin: site.origin, apiKey: site.apiKey });
    const inbox = await client.createInbox('x');
    const started = Date.now();
    const poll = client.poll(5, null);
    setTimeout(() => void site.send(inbox.url, '{"late":true}'), 150);
    const { events, cursor } = await poll;
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(events).toHaveLength(1);
    expect(events[0]!.body).toBe('{"late":true}');
    expect(cursor).toBeTruthy();
    kit = await makeKit();
  });
});

describe('signatures', () => {
  it('the Lobstack Console signature: a signed event runs, a wrongly signed one is logged and does not', async () => {
    const { poller } = await setup();
    const secret = 'whsec_console_test_secret';
    const made = await webhook({ config: { signature: 'lobstack' }, signingSecret: secret });
    const body = JSON.stringify({ event: 'usage.threshold', data: { id: 'u1' } });
    const ts = String(Math.floor(Date.now() / 1000));
    const good = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
    await site.send(made.url!, body, { 'x-lobstack-timestamp': ts, 'x-lobstack-signature': `v1=${good}`, 'x-lobstack-event': 'usage.threshold' });
    await site.send(made.url!, body, { 'x-lobstack-timestamp': ts, 'x-lobstack-signature': `v1=${'0'.repeat(64)}` });
    await poller.once();
    await kit.engine.handleInbox();
    await settle();
    const log = kit.store.triggers.listEvents(made.trigger.id);
    expect(log.map((e) => e.outcome).sort()).toEqual(['ran', 'signature']);
    expect(log.find((e) => e.outcome === 'signature')!.detail).toMatch(/did not match/);
    expect(runs()).toBe(1);
  });

  it('a signature check with no secret saved refuses every event and says so when made', async () => {
    await setup();
    const made = await webhook({ config: { signature: 'stripe' } });
    expect(made.problem).toMatch(/signing secret/);
  });
});

describe('GitHub through the inbox', () => {
  it('GitHub’s own HMAC is checked on this computer, and a matching event runs', async () => {
    const { poller } = await setup();
    const made = await createTrigger(
      kit.service,
      { botId: bot(), name: 'CI red', source: 'github', kind: 'ci_failed', repoFilter: 'acme/api', viaInbox: true },
      'person',
    );
    expect(made.url).toContain('/api/hooks/');
    expect(made.secret).toBeTruthy();
    const body = JSON.stringify({
      action: 'completed',
      check_run: { name: 'tests', conclusion: 'failure', head_sha: 'abcdef1', html_url: 'https://github.com/acme/api/actions/runs/1' },
      repository: { full_name: 'acme/api' },
    });
    const sig = `sha256=${createHmac('sha256', made.secret).update(body).digest('hex')}`;
    await site.send(made.url!, body, { 'x-github-event': 'check_run', 'x-github-delivery': 'd-1', 'x-hub-signature-256': sig });
    await site.send(made.url!, body, { 'x-github-event': 'check_run', 'x-github-delivery': 'd-2', 'x-hub-signature-256': 'sha256=00' });
    await poller.once();
    await kit.engine.handleInbox();
    await settle();
    const log = kit.store.triggers.listEvents(made.trigger.id);
    expect(log.map((e) => e.outcome)).toEqual(['ran']);
    expect(runs()).toBe(1);
  });
});
