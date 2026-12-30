import { describe, expect, it } from 'vitest';
import type { LocalToolSpec, PermissionAsk, RuntimeEvent, StartSessionSpec } from '@harness/core';

import { OutsideLinkHub, createOutsideAppRuntime, type LinkServer, type OutsideLink } from './outsideMcp.js';

/**
 * The outside-app engine on its own: a fake connection stands in for the door,
 * and the session's turn serves it through the same gate every engine uses.
 */

function tools(ran: string[]): LocalToolSpec[] {
  return [
    {
      name: 'remember',
      description: 'Save a note.',
      parameters: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
      readOnly: false,
      kind: 'custom_tool',
      intentionFor: (a) => `Remember: ${(a as { note: string }).note}`,
      handler: async (a) => {
        ran.push(`remember ${(a as { note: string }).note}`);
        return { saved: true };
      },
    },
    {
      name: 'recall',
      description: 'Read notes.',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      handler: async () => {
        ran.push('recall');
        return { notes: ['a'] };
      },
    },
  ];
}

class FakeLink implements OutsideLink {
  readonly client = 'Claude Code';
  server: LinkServer | null = null;
  endedWith: string | null = null;
  private done!: () => void;
  readonly ended = new Promise<void>((r) => (this.done = r));
  private gone = false;
  private attached: Array<(s: LinkServer) => void> = [];
  last = Date.now();
  busy = 0;
  attach(s: LinkServer): void {
    this.server = s;
    for (const w of this.attached.splice(0)) w(s);
  }
  detach(s: LinkServer): void {
    if (this.server === s) this.server = null;
  }
  isEnded(): boolean {
    return this.gone;
  }
  lastActivity(): number {
    return this.last;
  }
  inFlight(): number {
    return this.busy;
  }
  end(reason: string): void {
    this.endedWith = reason;
    this.close();
  }
  close(): void {
    this.gone = true;
    this.done();
  }
  serverNow(): Promise<LinkServer> {
    return this.server ? Promise.resolve(this.server) : new Promise((r) => this.attached.push(r));
  }
  async call(name: string, args: unknown): Promise<{ content: Array<{ text: string }>; isError?: boolean }> {
    this.busy += 1;
    try {
      return await (await this.serverNow()).call(name, args);
    } finally {
      this.busy -= 1;
      this.last = Date.now();
    }
  }
}

function spec(ran: string[], runId = 'run_1'): StartSessionSpec {
  return {
    threadId: 'th_1',
    botId: 'bot_1',
    systemPrompt: '',
    model: 'outside-app:mcp',
    mcpServers: [],
    localTools: tools(ran),
    workingDirectory: '/tmp',
    runId: () => runId,
  } as unknown as StartSessionSpec;
}

async function open(opts: { idleMs?: number } = {}) {
  const hub = new OutsideLinkHub();
  const rt = createOutsideAppRuntime({ hub, idleMs: opts.idleMs ?? 60_000, claimTimeoutMs: 1_000 });
  const ran: string[] = [];
  const session = await rt.startSession(spec(ran));
  const events: RuntimeEvent[] = [];
  const asks: PermissionAsk[] = [];
  session.on((e) => {
    events.push(e);
    if (e.type === 'permission') asks.push(e.ask);
  });
  const link = new FakeLink();
  hub.offer('run_1', link);
  const turn = session.send('ignored');
  return { rt, session, events, asks, ran, link, turn };
}

const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(ok()).toBe(true);
};

describe('the outside-app engine', () => {
  it('a read runs at once, and its result is labelled as ours', async () => {
    const { link, ran, events, asks, turn, rt } = await open();
    const out = await link.call('recall', {});
    expect(ran).toEqual(['recall']);
    expect(asks).toEqual([]);
    expect(out.content[0]!.text).toContain('source="harness/recall"');
    expect(events.map((e) => e.type)).toEqual(['tool_start', 'tool_end']);
    link.close();
    await turn;
    await rt.stop();
  });

  it('a change is a permission event naming the outside app, and does not run without a yes', async () => {
    const { link, ran, asks, session, turn, rt } = await open();
    const pending = link.call('remember', { note: 'ship it' });
    await until(() => asks.length === 1);
    expect(asks[0]).toEqual(expect.objectContaining({ kind: 'custom_tool', intention: 'Claude Code: Remember: ship it', readOnly: false }));
    await new Promise((r) => setTimeout(r, 30));
    expect(ran).toEqual([]);
    session.decide(asks[0]!.requestId, { decision: 'approve_once' });
    const out = await pending;
    expect(ran).toEqual(['remember ship it']);
    expect(out.isError).toBeUndefined();
    link.close();
    await turn;
    await rt.stop();
  });

  it('a no never runs it, and says so', async () => {
    const { link, ran, asks, session, turn, rt } = await open();
    const pending = link.call('remember', { note: 'nope' });
    await until(() => asks.length === 1);
    session.decide(asks[0]!.requestId, { decision: 'deny', feedback: 'not now' });
    const out = await pending;
    expect(out).toEqual({ content: [{ type: 'text', text: 'Denied: not now' }], isError: true });
    expect(ran).toEqual([]);
    link.close();
    await turn;
    await rt.stop();
  });

  it('arguments that do not fit are refused before any card', async () => {
    const { link, ran, asks, turn, rt } = await open();
    const out = await link.call('remember', { note: 42 });
    expect(out.isError).toBe(true);
    expect(asks).toEqual([]);
    expect(ran).toEqual([]);
    link.close();
    await turn;
    await rt.stop();
  });

  it('the turn ends with a summary when the app goes, and Stop refuses what is waiting and closes it', async () => {
    const a = await open();
    await a.link.call('recall', {});
    a.link.close();
    await a.turn;
    expect(a.events.filter((e) => e.type === 'message').map((e) => (e as { text: string }).text)).toEqual([
      '**Claude Code** worked here from outside Lobstack: 1 tool call. Claude Code disconnected.',
    ]);
    await a.rt.stop();

    const b = await open();
    const pending = b.link.call('remember', { note: 'x' });
    await until(() => b.asks.length === 1);
    await b.session.interrupt();
    expect((await pending).isError).toBe(true);
    await b.turn;
    expect(b.ran).toEqual([]);
    expect(b.link.endedWith).toContain('Stopped in Lobstack');
    await b.rt.stop();
  });

  it('a quiet spell ends the turn; a second turn in the same run has nothing to serve', async () => {
    const { link, turn, session, events, rt } = await open({ idleMs: 30 });
    await turn;
    expect(link.isEnded()).toBe(false);
    expect(events.at(-2)).toEqual(expect.objectContaining({ type: 'message', text: expect.stringContaining('Nothing was asked') }));
    const before = events.length;
    link.close();
    await session.send('again');
    expect(events.length).toBe(before);
    await rt.stop();
  });

  it('without a connection offered for the run, the turn ends at once', async () => {
    const hub = new OutsideLinkHub();
    const rt = createOutsideAppRuntime({ hub, claimTimeoutMs: 20 });
    const session = await rt.startSession(spec([], 'run_nobody'));
    const events: RuntimeEvent[] = [];
    session.on((e) => events.push(e));
    await session.send('x');
    expect(events).toEqual([{ type: 'message', text: 'The outside app was gone before Lobstack could serve it.' }]);
    expect(await rt.models()).toEqual([]);
    await rt.stop();
  });
});
