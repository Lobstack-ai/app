import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';
import { createAstacRuntime, dayAndTime, given } from './engine.js';
import { inside, keepProgram, keepSettings, loadState, programOf, saveNotes } from './folder.js';
import { quoted } from './hands.js';
import { install, type Entry } from './language.js';
import { Program } from './program.js';
import { NOT_KNOWN, RunFile } from './runFile.js';

/**
 * Programs on the real engine, the real gate and the real language, with a
 * connector process that answers the way Resend and the built-in browser do.
 */

let dir: string;
let log: string;
const open: AgentRuntime[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'astac-'));
  log = join(dir, 'mail.log');
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((r) => r.stop()));
  rmSync(dir, { recursive: true, force: true });
});

function put(source: string): string {
  const r = install({ source, files: loadState(dir), by: 'You', why: '', day: '2026-12-26', install: true });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  keepProgram(dir, r.files);
  return r.agent.name;
}

interface Ran {
  text: string;
  asks: PermissionAsk[];
  events: RuntimeEvent[];
}

async function run(
  name: string,
  opts: { say?: string; answer?: (a: PermissionAsk, n: number) => PermissionDecision | 'stop'; tools?: LocalToolSpec[]; connector?: boolean; base?: AgentRuntime; runId?: string; twice?: boolean; closing?: () => boolean; onSession?: (s: RuntimeSession) => void } = {},
): Promise<Ran> {
  const runtime = createAstacRuntime({ base: () => opts.base!, now: () => new Date('2026-12-26T15:41:00Z') });
  open.push(runtime);
  const spec: StartSessionSpec = {
    threadId: 'thr_1',
    botId: 'bot_1',
    systemPrompt: '',
    model: `astac:${name}`,
    localTools: opts.tools ?? [],
    mcpServers: opts.connector
      ? [{ name: 'apps', transport: 'stdio', command: process.execPath, args: [fileURLToPath(new URL('../__fixtures__/mail-web-mcp.mjs', import.meta.url))], env: { MAIL_LOG: log } }]
      : [],
    runId: () => opts.runId ?? null,
    astac: { dir, timeZone: () => 'America/Chicago', model: () => 'light', origin: () => ({ from: 'test' }), closing: () => opts.closing?.() ?? false },
  };
  const s: RuntimeSession = await runtime.startSession(spec);
  opts.onSession?.(s);
  const out: Ran = { text: '', asks: [], events: [] };
  s.on((e) => {
    out.events.push(e);
    if (e.type === 'message') out.text = e.text;
    if (e.type === 'permission') {
      out.asks.push(e.ask);
      const d = opts.answer?.(e.ask, out.asks.length) ?? { decision: 'approve_once' as const };
      if (d === 'stop') void s.interrupt();
      else s.decide(e.ask.requestId, d);
    }
  });
  await s.send(opts.say ?? 'Run');
  if (opts.twice) await s.send('Look again');
  return out;
}

const no = { decision: 'deny' as const };
const sent = (): Array<Record<string, unknown>> => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>) : []);

const REPLY = `agent Reply {
  uses mail, memory
  fn main() -> Text {
    var n = 0
    for e in mail.inbox() {
      ask "Reply to {e.from}?" {
        mail.send!("a@b.co", "Re: {e.subject}", e.body)
        n += 1
      } else {
        memory.save("skipped", e.from)
      }
    }
    "Sent {n}"
  }
}
test "asks" { expect Reply.run() == "Sent 0" }`;

describe('email', () => {
  it('reads real mail, and the card is the email itself, headed by the program’s question', async () => {
    const name = put(REPLY);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    const r = await run(name, { connector: true, answer: (_a, n) => (n === 1 ? { decision: 'approve_once' } : no) });
    expect(r.asks.map((a) => [a.kind, a.intention])).toEqual([
      ['mcp', 'Reply to Dana <dana@northwind.co>?'],
      ['mcp', 'Reply to news@list.com?'],
    ]);
    expect(r.asks[0]!.args).toMatchObject({ to: ['a@b.co'], from: 'me@lobstack.ai', text: 'Please pay.\n--- Plain Text Content ---\nstill hers' });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ subject: 'Re: Invoice 7 | ID: 99999999-9999-4999-8999-999999999999' });
    expect(r.text).toBe('Sent 1');
    /* The no took the else branch, and what it wrote down is kept. */
    expect(loadState(dir).find(([p]) => p.startsWith('.astac/notes/'))?.[1]).toContain('news@list.com');
    expect(readFileSync(join(dir, '.astac/agents/Reply/receipts.txt'), 'utf8')).toContain('2026-12-26\t09:41\tReply\tmail.send');
  });

  it('with no address to send from, says so and sends nothing', async () => {
    const r = await run(put(REPLY), { connector: true });
    expect(r.text).toContain('needs an address to send from');
    expect(r.asks).toHaveLength(0);
    expect(sent()).toHaveLength(0);
  });

  it('with no email app, says which works', async () => {
    expect((await run(put(REPLY))).text).toContain('Resend works today');
  });

  it('a stop while the card is up sends nothing and says nothing', async () => {
    const name = put(REPLY);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    const r = await run(name, { connector: true, answer: () => 'stop' });
    expect(sent()).toHaveLength(0);
    expect(r.text).toBe('');
  });

  it('a second turn in the same run never runs the program twice', async () => {
    const name = put(REPLY);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    await run(name, { connector: true, runId: 'run_1', twice: true });
    expect(sent()).toHaveLength(2);
  });
});

describe('websites', () => {
  const page = (url: string): string => `agent Look {
  uses web
  sites "shop.com"
  fn main() -> Text { web.read("${url}") }
}
test "t" { trial.page("${url}", "x")\n expect Look.run() == "x" }`;

  it('gives the program the page, without the heading written for a model', async () => {
    expect((await run(put(page('https://shop.com/a')), { connector: true })).text).toBe('Price: $9\n\nMore');
  });

  it('refuses a page that sent it to another site', async () => {
    expect((await run(put(page('https://shop.com/moved')), { connector: true })).text).toContain('evil.example, which isn’t a site');
  });
});

describe('payments', () => {
  const PAY = `agent Pay {
  uses pay
  limit spend $100 per run
  fn main() -> Text {
    ask "Pay both?" {
      pay.send!("Figma", $45, "seats")
      pay.send!("Fly.io", $1,005.50, "servers")
    } else { return "Not paid" }
    "Paid"
  }
}
test "t" { expect Pay.run() == "Not paid" }`.replace('$1,005.50', '$5.50');
  const wallet = '0x' + 'a'.repeat(40);
  const tools = (did: string[], ok = true): LocalToolSpec[] => [
    { name: 'plan_payment', description: '', parameters: { type: 'object' }, readOnly: true, handler: async (a) => { did.push(`plan ${JSON.stringify(a)}`); return ok ? { planned: true, plan_id: `pay_${did.length}` } : { planned: false, plan: 'Over your daily limit.' }; } },
    { name: 'send_payment', kind: 'payment', description: '', parameters: { type: 'object' }, readOnly: false, detailFor: (a) => `Plan ${(a as { plan_id: string }).plan_id}`, handler: async (a) => { did.push(`send ${(a as { plan_id: string }).plan_id}`); return { status: 'verified', receipt: '' }; } },
  ];

  it('each payment is planned by the wallet and has its own card; a no to the second stops there', async () => {
    const did: string[] = [];
    const name = put(PAY);
    keepSettings(dir, name, { payees: { Figma: wallet, 'Fly.io': wallet } });
    const r = await run(name, { tools: tools(did), answer: (_a, n) => (n === 1 ? { decision: 'approve_once' } : no) });
    expect(did).toEqual([`plan {"to":"${wallet}","amount_usdc":"45.00","why":"Figma: seats"}`, 'send pay_1', `plan {"to":"${wallet}","amount_usdc":"5.50","why":"Fly.io: servers"}`]);
    expect(r.asks.map((a) => [a.kind, a.intention])).toEqual([['payment', 'Pay both? (1 of 2)'], ['payment', expect.any(String)]]);
    expect(r.asks[1]!.detail).toContain('Plan pay_3');
    expect(r.text).toContain('You said no to pay.send');
  });

  it('a no to the question pays nobody and takes the else branch', async () => {
    const did: string[] = [];
    const name = put(PAY);
    keepSettings(dir, name, { payees: { Figma: wallet } });
    const r = await run(name, { tools: tools(did), answer: () => no });
    expect(did.filter((d) => d.startsWith('send'))).toEqual([]);
    expect(r.text).toBe('Not paid');
  });

  it('never guesses an address, and passes on why the wallet refused', async () => {
    const did: string[] = [];
    const name = put(PAY);
    expect((await run(name, { tools: tools(did) })).text).toContain('no wallet address for Figma');
    expect(did).toEqual([]);
    keepSettings(dir, name, { payees: { Figma: wallet } });
    expect((await run(name, { tools: tools(did, false) })).text).toContain('Over your daily limit');
  });
});

describe('files', () => {
  const FILES = `agent Tidy {
  uses files, clock
  fn main() -> Text {
    files.save("out/{clock.today()}.txt", files.read("in.txt"))
    ask "Replace in.txt?" { files.write!("in.txt", "new") }
    ask "Delete it?" { files.delete!("in.txt") }
    files.list("out").join(",")
  }
}
test "t" { trial.file("in.txt", "a")\n trial.today("2026-01-01")\n expect Tidy.run() == "2026-01-01.txt" }`;

  it('saves new files freely in its own folder, and asks to replace or delete', async () => {
    const name = put(FILES);
    const root = join(dir, 'files', name);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'in.txt'), 'hello');
    const r = await run(name, { answer: (_a, n) => (n === 1 ? { decision: 'approve_once' } : no) });
    expect(r.text).toBe('2026-12-26.txt');
    expect(r.asks.map((a) => [a.intention, a.detail, a.irreversible])).toEqual([['Replace in.txt?', 'new', true], ['Delete it?', 'in.txt', true]]);
    expect(readFileSync(join(root, 'out/2026-12-26.txt'), 'utf8')).toBe('hello');
    expect(readFileSync(join(root, 'in.txt'), 'utf8')).toBe('new');
  });

  it('stays in its folder: no way up, no absolute path, no link out, no hidden program folder', () => {
    const root = join(dir, 'files', 'X');
    mkdirSync(root, { recursive: true });
    symlinkSync('/etc', join(root, 'etc'));
    symlinkSync('/nowhere/at/all', join(root, 'gone'));
    for (const p of ['../secret', '/etc/passwd', 'etc/passwd', 'etc', 'gone', '.astac/allowed.txt', '.ASTAC./x', '.git/config', 'a\0b']) expect(() => inside(root, p), p).toThrow();
    expect(inside(root, 'a/b.txt')).toMatch(/a.b\.txt$/);
  });
});

describe('code', () => {
  it('a commit message can’t end its quotes', () => {
    expect(quoted(`it's $(rm) \`x\`\nnew`, 'linux')).toBe(`'it'\\''s $(rm) \`x\` new'`);
    expect(quoted('a" & del * %PATH% ^', 'win32')).toBe('"a  del  PATH "');
  });
});

describe('the model', () => {
  const base = (reply: string, got: StartSessionSpec[]): AgentRuntime =>
    ({
      startSession: async (spec: StartSessionSpec) => {
        got.push(spec);
        let h: (e: RuntimeEvent) => void = () => undefined;
        return { sessionId: 'x', on: (f: typeof h) => ((h = f), () => undefined), decide() {}, interrupt: async () => {}, close: async () => {}, send: async () => { h({ type: 'message', text: reply }); h({ type: 'idle' }); } };
      },
    }) as unknown as AgentRuntime;

  it('one question, no tools, on the agent’s light model', async () => {
    const got: StartSessionSpec[] = [];
    const name = put(`agent Ask {\n uses model\n fn main(q: Text) -> Text { model.answer(q, "x") }\n}\ntest "t" { trial.model("y")\n expect Ask.run("q") == "y" }`);
    const r = await run(name, { say: 'What is 2+2?', base: base('4', got) });
    expect(r.text).toBe('4');
    expect(got[0]).toMatchObject({ model: 'light', localTools: [], mcpServers: [] });
  });
});

describe('agents that make agents', () => {
  const MADE = `agent Hi {\n uses notify\n fn main() { notify.tell("hi") }\n}\ntest "t" { Hi.run() }`;
  const maker = `agent Maker {
  uses workshop, files
  builds with notify
  fn main() -> Text {
    var ok = false
    ask "Install it?" { ok = workshop.install!(files.read("hi.txt"), "to say hi") }
    if ok { "Made" } else { "Not made" }
  }
}
test "t" { trial.file("hi.txt", "x")\n expect Maker.run() == "Not made" }`;
  const setUp = (): string => {
    const name = put(maker);
    mkdirSync(join(dir, 'files', name), { recursive: true });
    writeFileSync(join(dir, 'files', name, 'hi.txt'), MADE);
    return name;
  };
  const installer = (got: unknown[]): LocalToolSpec => ({ name: 'install_astac_program', kind: 'setup', description: '', parameters: { type: 'object' }, readOnly: false, handler: async (a) => { got.push(a); return { installed: 'Hi' }; } });

  it('goes through the app’s own install card, and the run itself never writes a program', async () => {
    const got: unknown[] = [];
    const name = setUp();
    const r = await run(name, { tools: [installer(got)] });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ program: MADE });
    expect(r.asks.filter((a) => a.kind === 'setup' && a.toolCallId)).toHaveLength(1);
    expect(r.text).toBe('Made');
    expect(programOf(loadState(dir), 'Hi')).toBeNull();
  });

  it('a no installs nothing and the program carries on', async () => {
    const got: unknown[] = [];
    const r = await run(setUp(), { tools: [installer(got)], answer: (a) => (a.toolCallId ? no : { decision: 'approve_once' }) });
    expect(got).toEqual([]);
    expect(r.text).toBe('Not made');
  });
});

describe('starting one', () => {
  it('says what it needs when the message doesn’t', async () => {
    const name = put(`agent Two {\n uses notify\n fn main(a: Text, b: Int) { notify.tell("{a}{b}") }\n}\ntest "t" { Two.run("x", 1) }`);
    expect((await run(name)).text).toContain('a: …\nb: …');
    expect((await run(name, { say: 'a: hello\nb: 3' })).text).toBe('hello3');
  });

  it('says so when the program isn’t on this computer', async () => {
    expect((await run('Ghost')).text).toContain('isn’t on this computer');
  });

  it('stops a program that never finishes', async () => {
    const name = put(`agent Spin {\n uses notify\n fn main() { var n = 0\n while true { n += 1 } }\n}`);
    expect((await run(name)).text).toMatch(/stopped/i);
    // It computes flat out until its limit of steps: about 2 s here, and longer on a busy machine.
  }, 60_000);

  it('reads `name: value` lines, or takes the whole message for a single need', () => {
    expect(given('topic: The Euro\nother: x', ['topic', 'n'])).toEqual({ topic: 'The Euro' });
    expect(given('The Euro: a history', ['topic'])).toEqual({ topic: 'The Euro: a history' });
    expect(dayAndTime(new Date('2026-01-01T05:30:00Z'), 'America/Chicago')).toEqual(['2025-12-31', '23:30']);
  });
});

it('two runs at once keep both sets of notes, and neither can write a program', () => {
  put(`agent A {\n uses notify\n fn main() { notify.tell("a") }\n}`);
  saveNotes(dir, [], [['.astac/notes/A/x.txt', 'one\n']]);
  const before = loadState(dir);
  const add = (line: string): Array<[string, string]> => before.map(([p, t]) => [p, p.endsWith('x.txt') ? t + line : t.replace('uses notify', 'uses pay')]);
  saveNotes(dir, before, add('two\n'));
  saveNotes(dir, before, add('three\n'));
  expect(readFileSync(join(dir, '.astac/notes/A/x.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
  expect(programOf(loadState(dir), 'A')).toContain('uses notify');
});

describe('a long run', () => {
  it('costs the same at the end as at the start, and never blocks the daemon', async () => {
    const source = `agent Many {\n uses web\n sites "a.com"\n fn main() -> Int { var n = 0\n for i in 0..5000 { n += web.read("https://a.com/{i}").len() }\n n }\n}`;
    const p = new Program({ source, day: '2026-12-26', time: '09:00', give: {}, files: [] });
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 5);
    const from = performance.now();
    let at = await p.start();
    while (at.state === 'do') at = await p.answer({ ...at.want, ok: true, value: 'x'.repeat(4000) });
    clearInterval(beat);
    expect(at).toMatchObject({ state: 'done', gave: '20000000' });
    expect(performance.now() - from).toBeLessThan(10_000);
    expect(longest).toBeLessThan(500);
  }, 30_000);

  it('lets go of its thread while it waits, and goes back on a yes', async () => {
    const source = `agent Q {\n uses notify\n fn main() -> Text { var s = ""\n ask "A?" { s += "a" } else { s += "-" }\n ask "B?" { s += "b" } else { s += "-" }\n s }\n}`;
    const p = new Program({ source, day: '2026-12-26', time: '09:00', give: {}, files: [] }, [], { restMs: 1 });
    expect(await p.start()).toMatchObject({ state: 'ask', ask: 'A?' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await p.answer({ ask: 'A?', yes: true })).toMatchObject({ state: 'ask', ask: 'B?' });
    p.back(0);
    await p.answer({ ask: 'A?', yes: false });
    expect(await p.answer({ ask: 'B?', yes: true })).toMatchObject({ state: 'done', gave: '-b' });
  });

  it('stops a program that never comes back', async () => {
    const source = `agent Spin {\n uses notify\n fn main() { for i in 0..9000000 { for j in 0..9000000 { let k = j } } }\n}`;
    const p = new Program({ source, day: '2026-12-26', time: '09:00', give: {}, files: [] }, [], { maxThinkMs: 200 });
    await expect(p.start()).rejects.toThrow('too long');
  });
});

describe('the app closing in the middle of a run', () => {
  const thread = (): RunFile => RunFile.for(dir, 'bot_1', 'thr_1');
  const ready = (): string => {
    const name = put(REPLY);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    return name;
  };

  it('carries on where it was: what was sent stays sent, and the card that waited is asked again', async () => {
    const name = ready();
    let session!: RuntimeSession;
    let closing = false;
    const first = await run(name, {
      connector: true,
      closing: () => closing,
      onSession: (s) => (session = s),
      answer: (_a, n) => {
        if (n === 1) return { decision: 'approve_once' };
        closing = true;
        void session.interrupt();
        return no;
      },
    });
    expect(first.text).toBe('');
    expect(sent()).toHaveLength(1);
    expect(thread().read()!.start.origin).toEqual({ from: 'test' });

    const second = await run(name, { connector: true });
    expect(second.asks.map((a) => a.intention)).toEqual(['Reply to news@list.com?']);
    expect(second.text).toBe('Sent 2');
    expect(sent()).toHaveLength(2);
    expect(thread().read()).toBeNull();
  });

  it('never does again something that was happening at that moment, and says it isn’t known', async () => {
    const name = ready();
    let session!: RuntimeSession;
    let closing = false;
    await run(name, { connector: true, closing: () => closing, onSession: (s) => (session = s), answer: () => { closing = true; void session.interrupt(); return no; } });
    const kept = thread().read()!;
    /* As a power cut leaves it: the yes and "about to send" are on disk, what came of it isn't, and the last line is torn. */
    thread().starting([{ ask: 'Reply to Dana <dana@northwind.co>?', yes: true }], { do: 'mail.send', args: ['a@b.co', 'Re: Invoice 7 | ID: 99999999-9999-4999-8999-999999999999', 'Please pay.\n--- Plain Text Content ---\nstill hers'] });
    writeFileSync(join(dir, 'runs/bot_1.thr_1.jsonl'), '{"did":{"do":"mail', { flag: 'a' });
    expect(kept.journal).toHaveLength(1);
    const r = await run(name, { connector: true });
    expect(r.asks).toEqual([]);
    expect(sent()).toHaveLength(0);
    expect(r.text).toContain(NOT_KNOWN);
  });

  it('a different message starts afresh, and a Stop keeps nothing', async () => {
    const name = ready();
    thread().begin({ v: 1, name, prompt: 'Run', source: 'gone', day: '2026-01-01', time: '00:00', give: {}, files: [], origin: null, at: '2026-01-01T00:00:00Z' });
    const r = await run(name, { connector: true, say: 'Something else', answer: () => 'stop' });
    expect(r.asks).toHaveLength(1);
    expect(thread().read()).toBeNull();
  });

  it('one entry at a time, from any point, a run ends the same', async () => {
    const source = `agent P {\n uses pay, memory\n limit spend $100 per run\n fn main() -> Text { memory.save("n", (memory.read("n") else "") + "x")\n var s = ""\n for w in ["A", "B", "C"] { ask "Pay {w}?" { pay.send!(w, $5, "x")\n s += w } }\n s + (memory.read("n") else "") }\n}`;
    const input = { source, day: '2026-12-26', time: '09:00', give: {}, files: [] };
    const answer = async (p: Program, at: Awaited<ReturnType<Program['start']>>): Promise<string | null> => {
      while (at.state === 'do' || at.state === 'ask') at = await p.answer(at.state === 'ask' ? { ask: at.ask, yes: at.ask !== 'Pay B?' } : { ...at.want, ok: true, value: null });
      return at.state === 'done' ? at.gave : `stopped: ${JSON.stringify(at)}`;
    };
    const whole = new Program(input);
    expect(await answer(whole, await whole.start())).toBe('ACx');
    const all: Entry[] = whole.journal;
    for (let k = 0; k <= all.length; k += 1) {
      const p = new Program(input, all.slice(0, k));
      expect(await answer(p, await p.start()), `from ${k}`).toBe('ACx');
      expect(p.journal).toEqual(all);
    }
  });
});
