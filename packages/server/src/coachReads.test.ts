/**
 * Coach, the Store's own, reading what the person said no to: asked on a card
 * once, or allowed ahead for the agents they picked. The real orchestrator,
 * approvals and files, with a model that says what the test gives it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEventHandler } from '@harness/core';
import { readAstacCard } from '@harness/core';
import { astac, createMockRuntime } from '@harness/runtime';
import { makeKit, settle, type Kit } from './__fixtures__/triggerKit.js';
import { ASTAC_PACKAGES } from './astacPackages.js';
import { astacDir, buildAstacTools } from './astacTools.js';
import { astacAboutHandlers } from './rpcAstacAbout.js';
import type { RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';

const MORNING = (skip = ''): string => `agent Morning {
  uses files, notify
  fn main() {
    for f in files.list("in") {${skip}
      ask "Delete {f}, card 4111 1111 1111 1111?" { files.delete!("in/{f}") }
    }
  }
}
test "t" { expect 1 == 1 }`;
const BETTER = MORNING('\n      if f.ends_with(".log") { continue }');
const LEARNED = 'You said no whenever the file was a log. It should leave those alone.';

let questions: string[] = [];
function scripted(): AgentRuntime {
  const base = createMockRuntime({ speed: 0 });
  return {
    ...base,
    startSession: async () => {
      const on = new Set<RuntimeEventHandler>();
      const tell = (e: unknown): void => on.forEach((h) => h(e as never));
      return {
        sessionId: `s-${questions.length}`,
        on: (h: RuntimeEventHandler) => (on.add(h), () => on.delete(h)),
        send: async (text: string) => {
          questions.push(text);
          tell({ type: 'text_delta', text: text.startsWith('A person said no') ? LEARNED : `\`\`\`astac\n${BETTER}\n\`\`\`` });
          tell({ type: 'idle' });
        },
        close: async () => undefined,
        abort: async () => undefined,
      } as never;
    },
  } as AgentRuntime;
}

const clock = { now: new Date('2026-12-01T15:00:00Z') };
let kit: Kit;
let dir: string;
type Card = { intention: string; target: string; detail: string };

async function run(name: string, decide: (a: Card) => boolean): Promise<string> {
  const bot = kit.store.bots.findByName(name)!;
  const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, name).id, botId: bot.id, title: 't' });
  const { runId } = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'go' });
  for (let i = 0; i < 4_000 && !['done', 'failed', 'error', 'aborted'].includes(kit.store.runs.require(runId).status); i += 1) {
    for (const a of kit.store.approvals.listPending()) await kit.orchestrator.decideApproval(a.id, decide(a) ? 'approve_once' : 'deny');
    await settle(10);
  }
  clock.now = new Date(clock.now.getTime() + 86_400_000);
  return kit.store.messages.listByThread(thread.id).filter((m) => m.authorKind === 'bot').map((m) => m.bodyMd).join(' | ');
}
const install = async (program: string): Promise<void> => {
  const you = { name: 'You', connectorIds: [] } as never;
  const tool = buildAstacTools({ store: kit.store, bus: kit.bus, bot: you, dir, connectors: { appTools: async () => [] }, now: () => clock.now } as never).find((t) => t.name === 'install_astac_program')!;
  const detail = String(await tool.detailFor!({ program, why: 'x' }));
  await tool.handler({ program, why: 'x' }, { detail } as never);
};
const coach = async (yes: (a: Card) => boolean): Promise<{ cards: Card[]; words: string }> => {
  const cards: Card[] = [];
  const words = await run('Coach', (a) => (cards.push({ intention: a.intention, target: a.target, detail: a.detail }), yes(a)));
  return { cards, words };
};
const deps = (): RpcDeps => ({ store: kit.store, orchestrator: kit.orchestrator, caller: { kind: 'owner' } }) as unknown as RpcDeps;
const id = (name: string): string => kit.store.bots.findByName(name)!.id;

beforeEach(async () => {
  questions = [];
  clock.now = new Date('2026-12-01T15:00:00Z');
  const host: RuntimeHost = new RuntimeHost(scripted(), [{ prefix: 'astac:', runtime: astac.createAstacRuntime({ base: () => host, now: () => clock.now }) }]);
  kit = await makeKit({ runtime: host });
  dir = astacDir(kit.dir);
  await install(MORNING());
  for (let i = 0; i < 5; i += 1) {
    for (const f of [`a${i}.tmp`, `day${i}.log`]) {
      const at = join(astac.filesDir(dir, 'Morning'), 'in', f);
      mkdirSync(join(at, '..'), { recursive: true });
      writeFileSync(at, 'x');
    }
    await run('Morning', (a) => a.intention.includes('.tmp'));
  }
  await install(ASTAC_PACKAGES['coach']!.program);
}, 60_000);
afterEach(() => kit.close());

const asked = (): string | undefined => questions.find((q) => q.startsWith('A person said no'));

describe('Coach and what you said no to', () => {
  it('asks once, reads exactly what the card counted, and says what it learned on the install card', async () => {
    const { cards } = await coach(() => true);
    expect(cards.map((c) => c.target)).toEqual(['read_declined:Morning', 'install_astac_program:Morning']);
    expect(cards[0]!.intention).toBe('Read the 6 requests you said no to from Morning');
    expect(cards[0]!.detail).toContain('Only those 6, only this time.');
    const q = asked()!;
    expect(q.match(/^- 2026-12/gm)).toHaveLength(6);
    // Never what was approved, never the newest runs, never a card number.
    expect(q).not.toContain('.tmp');
    expect(q).not.toMatch(/day[34]\.log/);
    expect(q).not.toContain('4111');
    expect(q).toContain('Delete day0.log, card [number hidden]?');
    const card = readAstacCard(cards[1]!.detail);
    expect(card.learned).toEqual({ words: LEARNED, from: '6 requests' });
    expect(card.about.join(' ')).not.toContain(LEARNED);
    expect(astac.programOf(astac.loadState(dir), 'Morning')).toContain('.log');
    // It was for this run: nothing of it is kept.
    expect(astac.countPast(dir)).toEqual({ Morning: 5 });
    expect(readFileSync(join(dir, 'declined.json'), 'utf8')).not.toContain('day0');
    const about = await astacAboutHandlers['astac.about']({ botId: id('Coach') }, deps());
    expect(about.declined).toMatchObject({ on: false, from: [], days: 30, read: [{ who: 'Morning', count: 6, version: 2 }] });
  }, 60_000);

  it('a no to looking is not a no to improving', async () => {
    const { cards } = await coach((a) => !a.target.startsWith('read_declined'));
    expect(cards.map((c) => c.target)).toEqual(['read_declined:Morning', 'install_astac_program:Morning']);
    expect(asked()).toBeUndefined();
    expect(readAstacCard(cards[1]!.detail).learned).toBeNull();
    expect(existsSync(join(dir, 'declined.json'))).toBe(false);
  }, 60_000);

  it('allowed ahead for the agents they picked, it isn’t asked, and only for those', async () => {
    const set = astacAboutHandlers['astac.declined'];
    expect((await set({ botId: id('Coach'), on: true, from: ['Morning', 'Nobody'] }, deps())).declined).toMatchObject({ on: true, from: ['Morning'], agents: [{ name: 'Morning', label: 'Morning' }] });
    const { cards } = await coach(() => false);
    expect(cards.map((c) => c.target)).toEqual(['install_astac_program:Morning']);
    expect(asked()).toBeDefined();
  }, 60_000);

  it('allowed for others only, it asks', async () => {
    await astacAboutHandlers['astac.declined']({ botId: id('Coach'), on: true }, deps());
    const { cards } = await coach(() => false);
    expect(cards[0]!.target).toBe('read_declined:Morning');
    expect(asked()).toBeUndefined();
  }, 60_000);

  it('only the owner decides, and only for an agent that reads', async () => {
    const h = astacAboutHandlers['astac.declined'];
    expect(() => h({ botId: id('Morning'), on: true }, deps())).toThrow(/doesn’t read/);
    expect(() => h({ botId: id('Coach'), days: 5 }, deps())).toThrow(/choices/);
    expect(() => h({ botId: id('Coach'), on: true }, { ...deps(), caller: { kind: 'member' } } as never)).toThrow(/Only the person/);
    // Gone with the agent it was about.
    h({ botId: id('Coach'), on: true, from: ['Morning'] }, deps());
    kit.store.bots.update(id('Morning'), { archived: true } as never);
    kit.orchestrator.sweepPastRuns(clock.now);
    expect((await astacAboutHandlers['astac.about']({ botId: id('Coach') }, deps())).declined!.from).toEqual([]);
  }, 60_000);
});

describe('a team on the install card', () => {
  it('comes apart into who can do what, and how it was tested', async () => {
    const team = `agent Reader {
  uses files
  fn main() -> Int { files.list("in").len() }
}
agent Desk {
  uses files, notify, mail
  team Reader
  fn main() {
    let n = Reader.run()
    ask "Send {n}?" { mail.send!("ana@oak.example", "Files", "{n}") }
  }
}
test "counts the files" {
  trial.file("in/a.txt", "x")
  Desk.run()
  expect not trial.did("mail.send")
}`;
    const tool = buildAstacTools({ store: kit.store, bus: kit.bus, bot: { name: 'Smith', connectorIds: [] } as never, dir, connectors: { appTools: async () => [] }, now: () => clock.now } as never).find((t) => t.name === 'install_astac_program')!;
    const text = String(await tool.detailFor!({ program: team, why: 'x' }));
    const card = readAstacCard(text);
    expect(card.about[0]).toBe('Install Desk, a team of 2, built by Smith?');
    expect(card.team).toEqual([
      { name: 'Desk', can: 'hand work to Reader; read email', asks: 'send email' },
      { name: 'Reader', can: expect.stringContaining('files') as string, asks: '' },
    ]);
    expect(card.tested).toBe('1 test, and it passes. It tries the whole team together: "counts the files".');
    expect(card.about.join('\n')).toContain('It asks you first, every time, to: send email.');
  });
});

describe('what is taken out', () => {
  it('passwords, cards and accounts go, and days and amounts stay', () => {
    for (const [from, to] of [
      ['Pay $1,250.00 on 2026-12-30 09:30?', 'Pay $1,250.00 on 2026-12-30 09:30?'],
      ['card 4111-1111-1111-1111 ok', 'card [number hidden] ok'],
      ['to GB82 WEST 1234 5698 7654 32 today', 'to [number hidden] today'],
      ['account 0123456789', 'account [number hidden]'],
      ['The password is hunter2, thanks', 'The password is [hidden] thanks'],
      ['PIN: 4821', 'PIN: [hidden]'],
      ['Invoice 10442 for Sam', 'Invoice 10442 for Sam'],
    ])
      expect(astac.withoutNumbers(from!)).toBe(to);
  });
});
