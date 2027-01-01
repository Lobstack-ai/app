import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAstacCard, type AgentRuntime, type Approval, type RuntimeEvent } from '@harness/core';
import { astac } from '@harness/runtime';
import { makeKit, type Kit } from './__fixtures__/triggerKit.js';
import { astacDir, installerFor } from './astacTools.js';
import { astacRulesHandlers as h, nameFrom } from './rpcAstacRules.js';
import type { RpcDeps } from './rpc.js';

/** From a person's sentence to a rule that holds, on the real language, store and installer. The model's words are given here. */

let kit: Kit;
let dir: string;
let deps: RpcDeps;
let replies: string[];
let asked: string[];

const model = {
  startSession: async () => {
    let on: (e: RuntimeEvent) => void = () => undefined;
    return { sessionId: 's', on: (f: typeof on) => ((on = f), () => undefined), decide() {}, interrupt: async () => {}, close: async () => {}, send: async (q: string) => { asked.push(q); const text = replies.shift(); if (text !== undefined) on({ type: 'message', text }); on({ type: 'idle' }); } };
  },
} as unknown as AgentRuntime;

const SIX = 'rule "whatever it called it" {\n  on mail.send(to)\n  refuse when not all_at(to, "northwind.co") and clock.time() >= "18:00"\n}';
const SAY = 'Nobody emails outside the company after 6 pm.';
const NAME = 'Nobody emails outside the company after 6 pm';
const POST = `agent Post {\n uses mail\n fn main() { ask "Send?" { mail.send!("ana@oak.com", "Hi", "x") } }\n}\ntest "t" { Post.run() }`;

beforeEach(async () => {
  kit = await makeKit();
  dir = astacDir(kit.dir);
  replies = [];
  asked = [];
  deps = { store: kit.store, bus: kit.bus, runtime: model, orchestrator: { astacPrograms: () => dir } } as unknown as RpcDeps;
  const by = installerFor({ store: kit.store, bus: kit.bus, dir, connectors: { appTools: async () => [] } });
  await by.install(POST, await by.card(POST));
});
afterEach(() => kit.close());

const write = (say = SAY, instead?: string) => h['astacRules.write']({ say, ...(instead ? { instead } : {}) }, deps);
const get = () => h['astacRules.get']({}, deps) as Awaited<ReturnType<(typeof h)['astacRules.get']>>;
const set = (code: string, instead?: string) => h['astacRules.set']({ code, ...(instead ? { instead } : {}) }, deps);
const remove = (name: string | null) => h['astacRules.remove']({ name }, deps);

describe('writing a rule from a sentence', () => {
  it('comes back named as it was said, in words worked out from its code, and holds nobody yet', async () => {
    replies = ['```astac\n' + SIX + '\n```'];
    const r = await write();
    expect(r).toMatchObject({ ok: true, rule: { name: NAME, about: 'send email', over: ['Post'], lines: [{ refuse: true, words: 'anyone it’s going to isn’t at northwind.co, and it’s 6:00 pm or later' }] }, runs: 0 });
    expect(get().rules).toEqual([]);
    expect(asked[0]).toContain('The agents here: Triage, Research, Ops, Post.');
    expect(asked[0]).toContain('Nobody has said what the company’s email domain is.');
  });

  it('is told the company’s own domain, and never somebody’s Gmail', async () => {
    astac.keepSettings(dir, 'Post', { mailFrom: 'Dana <dana@northwind.co>' });
    (deps as { mail?: unknown }).mail = { accounts: () => [{ address: 'dana@gmail.com' }] };
    replies = [SIX];
    await write();
    expect(asked[0]).toContain('The company\'s own email is at: northwind.co.');
    expect(asked[0]).not.toContain('gmail.com');
  });

  it('hears what was wrong, tries again, and gives up after three', async () => {
    replies = ['rule "x" {\n on mial.send(to)\n refuse always\n}', SIX];
    expect((await write()).ok).toBe(true);
    expect(asked[1]).toContain("can't be about mial");
    replies = Array(5).fill('allow everything') as string[];
    asked = [];
    expect(await write()).toMatchObject({ ok: false, ask: null, code: 'allow everything' });
    expect(asked).toHaveLength(3);
  });

  it('passes on a question or a refusal, and says when nothing can write it', async () => {
    replies = ['ASK: What is your company’s email domain?'];
    expect(await write()).toMatchObject({ ok: false, ask: 'What is your company’s email domain?' });
    replies = ['NO: A rule can’t let an agent do more.'];
    expect(await write()).toMatchObject({ ok: false, ask: null, problem: 'A rule can’t let an agent do more.' });
    expect(await write()).toMatchObject({ ok: false, problem: expect.stringContaining('didn’t answer') });
    expect(await write('  ')).toMatchObject({ ok: false });
    for (const b of kit.store.bots.list()) if (b.name !== 'Post') kit.store.bots.update(b.id, { archived: true });
    expect(await write()).toMatchObject({ ok: false, problem: expect.stringContaining('No agent here has a model') });
  });

  it('a sentence can’t become code', () => {
    expect(nameFrom('No "x"\n} rule {a} \\ .')).toBe('No ’x’ rule a');
    expect(nameFrom('x'.repeat(300))).toHaveLength(100);
  });
});

describe('the rules there are', () => {
  it('go on, change in place, and go off, one at a time', async () => {
    const mine = SIX.replace('whatever it called it', NAME);
    const pay = 'rule "Pay" {\n  on pay.send(to, amount)\n  refuse when amount > $500\n}';
    await set(mine);
    expect((await set(pay)).rules.map((r) => [r.name, r.over])).toEqual([[NAME, ['Post']], ['Pay', []]]);
    await expect(async () => set(pay)).rejects.toThrow('already a rule called');
    expect((await set(mine.replace(NAME, 'Later').replace('18:00', '20:00'), NAME)).rules.map((r) => r.name)).toEqual(['Later', 'Pay']);
    expect((await remove('Later')).rules.map((r) => r.name)).toEqual(['Pay']);
    await expect(async () => remove('Later')).rejects.toThrow('isn’t there any more');
    expect((await remove('Pay')).rules).toEqual([]);
    expect(existsSync(join(dir, 'rules.astc'))).toBe(false);
  });

  it('two at once, or a broken one, are never kept', async () => {
    expect(h['astacRules.look']({ code: `${SIX}\n${SIX.replace('whatever', 'other')}` }, deps)).toMatchObject({ ok: false, problem: 'Write one rule at a time.' });
    await expect(async () => set('rule {')).rejects.toThrow();
    expect(astac.rulesText(dir)).toBeNull();
  });

  it('that can’t be read say so, and can only be taken away', async () => {
    writeFileSync(join(dir, 'rules.astc'), 'rule {');
    expect(get()).toMatchObject({ rules: [], holds: ['Triage', 'Research', 'Ops', 'Post'], problem: expect.any(String) });
    await expect(async () => set(SIX)).rejects.toThrow();
    expect(await remove(null)).toMatchObject({ rules: [], problem: null });
  });

  it('are the owner’s alone', async () => {
    const other = { ...deps, caller: { kind: 'member', name: 'Sam', role: 'member' } } as unknown as RpcDeps;
    for (const m of ['astacRules.get', 'astacRules.write', 'astacRules.look', 'astacRules.set', 'astacRules.remove'] as const) await expect(async () => h[m]({ say: '', code: SIX, name: null } as never, other), m).rejects.toThrow('Only the person who owns');
  });
});

describe('a check an update leaves out', () => {
  const PAYS = (guard: boolean): string => `agent Bills {
  uses pay, files
  limit spend $5000 per run
  fn main() {
    let due = parse_money(files.read("rent.txt")) else $0
    ${guard ? 'if due < $500 { ask "Pay the rent?" { pay.send!("Ben", due, "rent") } }' : 'ask "Pay the rent?" { pay.send!("Ben", due, "rent") }'}
  }
}
test "t" {
  trial.file("rent.txt", "$40")
  trial.yes()
  Bills.run()
}`;
  it('can be kept as a rule from the card itself, and the yes still goes through after', async () => {
    const by = installerFor({ store: kit.store, bus: kit.bus, dir, connectors: { appTools: async () => [] } });
    await by.install(PAYS(true), await by.card(PAYS(true)));
    const shown = await by.card(PAYS(false));
    expect(readAstacCard(shown).less).toHaveLength(1);
    const a = { id: 'apr', state: 'pending', kind: 'setup', target: 'install_astac_program:Bills', detail: shown } as Approval;
    vi.spyOn(kit.store.approvals, 'get').mockImplementation((id) => (id === a.id ? a : null) as never);
    const look = () => h['astacRules.keepable']({ approvalId: a.id }, deps) as { keep: Array<{ check: string; name: string; code: string }> };
    const [k] = look().keep;
    expect(k!.check).toBe(readAstacCard(shown).less[0]);
    expect(k!.name).toBe('Never pay $500 or more');
    expect(set(k!.code)).toMatchObject({ rules: [{ name: k!.name, over: ['Bills'] }] });
    expect(look().keep).toEqual([]);
    await by.install(PAYS(false), shown);
    remove(k!.name);
    expect(look().keep).toEqual([]);
  });

  it('the card says where an update is easier to fool, and an agent that only asks differently isn’t', async () => {
    const by = installerFor({ store: kit.store, bus: kit.bus, dir, connectors: { appTools: async () => [] } });
    const program = (note: string, words = 'Pay'): string => `agent Rent {
  uses mail, pay, memory
  limit spend $900 per run
  fn main() {
    for e in mail.inbox() {
      if memory.names().contains(e.subject) { continue }
      ask "${words} {e.from}?" {
        pay.send!(e.from, $20, e.subject)
        ${note}
      }
    }
  }
}
test "pays" {
  trial.mail("ana@oak.example", "January", "Hi")
  trial.yes()
  Rent.run()
  expect trial.did("pay.send $20.00")
}`;
    const saves = 'memory.save(e.subject, "paid")';
    const first = await by.card(program(saves));
    expect(first).toContain('Somebody you don’t know could get it to ask you to: send money.'.replace('’', "'"));
    await by.install(program(saves), first);
    const worse = await by.card(program(''));
    expect(worse).toMatch(/It's easier to fool than version 1\. Astac tried \d+ changes/);
    /* The screens read it by its words, so the language's and theirs have to stay the same. */
    expect(readAstacCard(worse).fooled).toMatchObject({ worse: true, lines: expect.arrayContaining(['If the same thing came twice, it would ask you to pay ana@oak.example $20.00']) });
    expect(readAstacCard(first).fooled).toMatchObject({ worse: false, lines: ['Somebody you don’t know could get it to ask you to send money'] });
    expect(await by.card(program(saves, 'Shall I pay'))).toContain('got no further than with version 1.');
    expect(readAstacCard(await by.card(program(saves, 'Shall I pay'))).fooled?.lines[0]).toMatch(/^\d+ made-up changes got no further than with version 1$/);
    // Said the same when the yes comes back, so the install goes through.
    await by.install(program(''), worse);
  });
});
