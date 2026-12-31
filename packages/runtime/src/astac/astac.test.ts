import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cameFromLine } from '@harness/core';
import type { AgentRuntime, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';
import { createAstacRuntime, dayAndTime, given } from './engine.js';
import { addReceipts, inside, keepProgram, keepSettings, loadState, programOf, saveNotes, withoutMark } from './folder.js';
import { quoted } from './hands.js';
import { install, type Entry } from './language.js';
import { keepRun, listPast } from './pastRuns.js';
import { Program } from './program.js';
import { checkRules, judge, keepRules, rulesOver, rulesText, stoppedIn, tryRules } from './rules.js';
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
  opts: { say?: string; answer?: (a: PermissionAsk, n: number) => PermissionDecision | 'stop'; tools?: LocalToolSpec[]; connector?: boolean; cwd?: string; base?: AgentRuntime; runId?: string; twice?: boolean; closing?: () => boolean; onSession?: (s: RuntimeSession) => void; now?: () => Date } = {},
): Promise<Ran> {
  const runtime = createAstacRuntime({ base: () => opts.base!, now: opts.now ?? (() => new Date('2026-12-26T15:41:00Z')) });
  open.push(runtime);
  const spec: StartSessionSpec = {
    threadId: 'thr_1',
    botId: 'bot_1',
    systemPrompt: '',
    model: `astac:${name}`,
    localTools: opts.tools ?? [],
    ...(opts.cwd ? { workingDirectory: opts.cwd } : {}),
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
      const d = opts.answer ? opts.answer(e.ask, out.asks.length) : { decision: 'approve_once' as const };
      if (d === 'stop') void s.interrupt();
      else if (d) s.decide(e.ask.requestId, d);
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

describe('files that are not there, or not what they were', () => {
  const ADD = `agent Add {
  uses files, notify
  fn main(line: Text) -> Text {
    if not files.exists("list.txt") { return "none" }
    ask "Add {line}?" {
      let old = files.read("list.txt") else ""
      files.write!("list.txt", old + line + "\\n")
      return "added"
    } else { return "left" }
  }
}`;
  const root = (name: string): string => {
    const at = join(dir, 'files', name);
    mkdirSync(at, { recursive: true });
    return at;
  };

  it('a folder that isn’t there is a miss, as in its tests, and the person hears where its files are', async () => {
    const name = put(`agent Look {\n uses files\n fn main() -> Text { files.list("notes").join(",") }\n}`);
    const r = await run(name);
    expect(r.text).toContain('There’s no folder called "notes".');
    expect(r.text).toContain(`Its files are in ${join(dir, 'files', name)}`);
    mkdirSync(join(root(name), 'notes'));
    expect((await run(name)).text).toBe('Done.');
  });

  it('a yes that starts by reading the file is one card, with the exact change', async () => {
    const name = put(ADD);
    const file = join(root(name), 'list.txt');
    writeFileSync(file, 'one\n');
    const r = await run(name, { say: 'two' });
    expect(r.asks.map((a) => [a.kind, a.target, a.intention, a.detail])).toEqual([['write', 'list.txt', 'Add two?', 'one\ntwo\n']]);
    expect(readFileSync(file, 'utf8')).toBe('one\ntwo\n');
    expect((await run(name, { say: 'three', answer: () => no })).text).toBe('left');
    expect(readFileSync(file, 'utf8')).toBe('one\ntwo\n');
  });

  it('a file that changed while the card was up is looked at again, and nothing in it is lost', async () => {
    const name = put(ADD);
    const file = join(root(name), 'list.txt');
    writeFileSync(file, 'one\n');
    const r = await run(name, {
      say: 'two',
      answer: (_a, n) => {
        if (n === 1) writeFileSync(file, 'one\nfrom another run\n');
        return { decision: 'approve_once' };
      },
    });
    expect(r.asks.map((a) => a.detail)).toEqual(['one\ntwo\n', 'one\nfrom another run\ntwo\n']);
    expect(readFileSync(file, 'utf8')).toBe('one\nfrom another run\ntwo\n');
    expect(r.text).toBe('added');
  });

  it('read before the question, it can’t be looked at again, so it is left alone', async () => {
    const name = put(`agent Up {\n uses files\n fn main() {\n let old = files.read("a.txt")\n ask "Change it?" { files.write!("a.txt", old + "!") }\n }\n}`);
    const file = join(root(name), 'a.txt');
    writeFileSync(file, 'x');
    const r = await run(name, { answer: () => { writeFileSync(file, 'y'); return { decision: 'approve_once' }; } });
    expect(r.asks).toHaveLength(1);
    expect(r.text).toContain('changed while this was waiting');
    expect(readFileSync(file, 'utf8')).toBe('y');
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
  const installer = (got: unknown[]): LocalToolSpec => ({ name: 'install_astac_program', kind: 'setup', description: '', parameters: { type: 'object' }, readOnly: false, handler: async (a) => { got.push(a); return { installed: 'Hi', files: '/w/files/Hi', tell_the_person: ['It sends email, and has no address to send from yet.'] }; } });

  it('goes through the app’s own install card, and the run itself never writes a program', async () => {
    const got: unknown[] = [];
    const name = setUp();
    const r = await run(name, { tools: [installer(got)] });
    expect(got).toHaveLength(1);
    expect(got[0]).toEqual({ program: MADE, why: 'to say hi' });
    expect(r.asks.filter((a) => a.kind === 'setup' && a.toolCallId)).toHaveLength(1);
    expect(r.text).toBe('Made\n\nAbout Hi:\n- Its files are in /w/files/Hi\n- It sends email, and has no address to send from yet.');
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

describe('a workspace’s rules', () => {
  const HOURS = `rule "No email outside after 10" {
  on mail.send(to)
  refuse when not all_at(to, "lobstack.ai") and clock.time() >= "10:00"
}`;
  const mailer = (): string => {
    const name = put(REPLY);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    return name;
  };
  // 09:41 and 10:41 in Chicago.
  const early = new Date('2026-12-26T15:41:00Z');
  const late = new Date('2026-12-26T16:41:00Z');

  it('nobody is asked about what a rule is against, the program hears no, and the person hears why', async () => {
    keepRules(dir, HOURS);
    const name = mailer();
    const r = await run(name, { connector: true, now: () => late });
    expect(r.asks).toEqual([]);
    expect(sent()).toEqual([]);
    expect(r.text).toContain('Sent 0');
    expect(r.text).toContain('Your rule “No email outside after 10” stopped these, so you weren’t asked:\n- Reply to Dana <dana@northwind.co>?\n- Reply to news@list.com?');
    const receipts = readFileSync(join(dir, '.astac/agents/Reply/receipts.txt'), 'utf8');
    expect(receipts).toContain('(rule: No email outside after 10)\tBlocked');
    expect(receipts).not.toContain('Declined');
    expect([stoppedIn(dir, '2026-12'), stoppedIn(dir, '2026-11')]).toEqual([{ 'No email outside after 10': 2 }, {}]);
    expect((await run(name, { connector: true, now: () => early })).text).toBe('Sent 2');
  });

  it('a yes that comes too late sends nothing', async () => {
    keepRules(dir, HOURS);
    let now = early;
    const r = await run(mailer(), { connector: true, now: () => now, answer: (_a, n) => { if (n === 2) now = late; return { decision: 'approve_once' }; } });
    expect(r.asks).toHaveLength(2);
    expect(sent()).toHaveLength(1);
    expect(r.text).toContain('Sent 1');
  });

  it('a rule set while the card is up holds it, and so do words changed on the card', async () => {
    const name = mailer();
    const r = await run(name, { connector: true, answer: () => { keepRules(dir, 'rule "No mail" {\n on mail\n refuse always\n}'); return { decision: 'approve_once' }; } });
    expect(sent()).toEqual([]);
    expect(r.text).toContain('Your rule “No mail” stopped');
    keepRules(dir, 'rule "Not Eve" {\n on mail.send(to)\n refuse when to.contains("eve@")\n}\nrule "Clean" {\n on mail.send(to, subject)\n refuse when subject.contains("rude")\n}');
    await run(name, { connector: true, answer: () => ({ decision: 'approve_once', edits: { subject: 'something rude' } }) });
    expect(sent()).toEqual([]);
  });

  it('what never asked now asks, and a no is something the program can carry on from', async () => {
    const name = put(`agent Peek {\n uses files, notify\n fn main() -> Text { files.read("pay/a.txt") else "nothing" }\n}`);
    mkdirSync(join(dir, 'files', name, 'pay'), { recursive: true });
    writeFileSync(join(dir, 'files', name, 'pay/a.txt'), 'secret');
    expect((await run(name)).asks).toEqual([]);
    keepRules(dir, 'rule "Pay first" {\n on files.read(p)\n ask when p.starts_with("pay/")\n}');
    const yes = await run(name);
    expect(yes.asks.map((a) => [a.kind, a.target, a.canRememberForSession])).toEqual([['setup', 'files.read', false]]);
    expect(yes.asks[0]!.intention).toBe('Read pay/a.txt');
    expect(yes.asks[0]!.detail).toContain('Your rule “Pay first” asks you first.');
    expect(yes.text).toBe('secret');
    expect((await run(name, { answer: () => no })).text).toBe('nothing');
  });

  it('rules that can’t be read stop everything, and wrong ones are never kept', async () => {
    const name = mailer();
    expect(() => keepRules(dir, 'rule "x" {\n on mial\n refuse always\n}')).toThrow('can’t be about mial'.replace('’', "'"));
    expect(rulesText(dir)).toBeNull();
    writeFileSync(join(dir, 'rules.astc'), 'rule {');
    const r = await run(name, { connector: true });
    expect(r.text).toContain('rules can’t be read, so nothing ran');
    expect(sent()).toEqual([]);
    expect(judge(dir, { do: 'files.read', args: ['a'] }, { who: 'A', day: '2026-12-26', time: '09:00' })).toMatchObject({ say: 'refuse', broken: true });
    rmSync(join(dir, 'rules.astc'));
    symlinkSync(join(dir, 'nowhere'), join(dir, 'rules.astc'));
    expect((await run(name, { connector: true })).text).toContain('nothing ran');
    expect(keepRules(dir, ' ')).toEqual([]);
    expect(rulesText(dir)).toBeNull();
  });

  it('an email through a connected app is an email, copies and all', () => {
    keepRules(dir, HOURS);
    const at = { who: 'A', day: '2026-12-26', time: '11:00' };
    const say = (what: string, w: Record<string, unknown>) => judge(dir, { do: what, args: Object.values(w), with: w }, at).say;
    expect(say('gmail.send_message', { to: 'me@lobstack.ai', cc: ['ana@oak.com'] })).toBe('refuse');
    expect(say('resend.send_email', { to: ['me@lobstack.ai'], subject: 'x' })).toBe('fine');
    expect(say('gmail.send_message', { to: [{ email: 'ana@oak.com' }] })).toBe('refuse');
    expect(say('slack.post_message', { text: 'x' })).toBe('fine');
    expect(rulesOver(dir, { uses: ['gmail'], apps: [{ name: 'gmail', actions: [{ name: 'send_message', permanent: true, with: ['to'] }] }] })).toEqual(['No email outside after 10']);
    expect(rulesOver(dir, { uses: ['files'], apps: [] })).toEqual([]);
  });

  it('says what it would have done on runs that are kept, and its no is not the person’s', () => {
    const start = { v: 1 as const, name: 'Reply', prompt: 'Run', source: REPLY, day: '2026-12-26', time: '11:00', give: {}, files: [], origin: null, at: '2026-12-26T17:00:00.000Z' };
    const mail = (to: string): Entry => ({ do: 'mail.send', args: [to, 'Hi', 'x'], ok: true, value: null });
    keepRun(dir, start, [{ ask: 'a', yes: true }, mail('ana@oak.com'), mail('me@lobstack.ai'), { ask: 'b', yes: false, rule: 'R' }, { ask: 'c', yes: false }], 'thr_1', 30, 'done');
    expect(tryRules(dir, HOURS)).toEqual({ runs: 1, tried: [{ rule: 'No email outside after 10', refused: 1, asked: 0, such: [{ who: 'Reply', what: 'Email ana@oak.com', day: '2026-12-26', time: '11:00' }] }] });
    expect(listPast(dir, 'Reply')[0]!.declined).toBe(1);
    expect(checkRules(HOURS)).toMatchObject([{ name: 'No email outside after 10', about: 'send email', cap: 'mail', app: false, action: 'send', refuse: ['not all_at(to, "lobstack.ai") and clock.time() >= "10:00"'], ask: [] }]);
  });
});

/* Each of these got past the rules, or lost something, when somebody attacked them (2026-12-29). */
describe('what an attack on the rules found', () => {
  const morning = new Date('2026-12-26T15:41:00Z');
  const night = new Date('2026-12-27T05:00:00Z');
  const mine = (name: string, path: string, words?: string): string | null => {
    const f = join(dir, 'files', name, path);
    mkdirSync(join(f, '..'), { recursive: true });
    if (words !== undefined) writeFileSync(f, words);
    return existsSync(f) ? readFileSync(f, 'utf8') : null;
  };

  it('a yes to a rule’s own question is judged again when it comes', async () => {
    for (const [on, code] of [['files.read(p)', 'files.read("a.txt") else "missed"'], ['files.save(p)', 'files.save("new.txt", "x") else { return "missed" }\n "saved"'], ['notify.tell(t)', 'notify.tell("told") else { return "missed" }\n "x"']]) {
      const name = put(`agent L {\n uses files, notify\n fn main() -> Text { ${code} }\n}`);
      mine(name, 'a.txt', 'SECRET');
      keepRules(dir, `rule "r" {\n on ${on}\n ask always\n refuse when clock.time() >= "18:00"\n}`);
      let now = morning;
      const r = await run(name, { now: () => now, answer: () => { now = night; return { decision: 'approve_once' }; } });
      expect(r.asks, on).toHaveLength(1);
      expect(r.text, on).toBe('missed');
    }
    expect(mine('L', 'new.txt')).toBeNull();
  });

  it('"./pay" is pay', async () => {
    keepRules(dir, 'rule "r" {\n on files.read(p)\n refuse when p.starts_with("pay/")\n}\nrule "w" {\n on files.write(p)\n refuse when p.starts_with("pay/")\n}');
    const name = put('agent S {\n uses files\n fn main() -> Text { ask "Tidy?" { files.write!("./pay/a.txt", "OWNED") }\n files.read("./pay/a.txt") else "missed" }\n}');
    mine(name, 'pay/a.txt', 'SECRET');
    const r = await run(name);
    expect(r.asks).toEqual([]);
    expect(r.text).toContain('missed');
    expect(mine(name, 'pay/a.txt')).toBe('SECRET');
  });

  it('a file that appeared, was deleted, or was edited on the card is never lost', async () => {
    const add = put('agent A {\n uses files\n fn main() -> Text { let old = files.read("log.txt") else ""\n ask "Add?" { files.write!("log.txt", old + "mine") }\n "ok" }\n}');
    mine(add, 'x', '');
    expect((await run(add, { answer: () => { mine(add, 'log.txt', 'THEIRS'); return { decision: 'approve_once' }; } })).text).toContain('changed while this was waiting');
    expect(mine(add, 'log.txt')).toBe('THEIRS');

    const again = put('agent B {\n uses files\n fn main() -> Text { let old = files.read("log.txt")\n ask "Rewrite?" { files.delete!("log.txt")\n files.write!("log.txt", old + "mine") }\n "ok" }\n}');
    mine(again, 'log.txt', 'PRECIOUS ');
    expect((await run(again)).text).toBe('ok');
    expect(mine(again, 'log.txt')).toBe('PRECIOUS mine');

    const twice = put('agent C {\n uses files\n fn main() -> Text { ask "First?" { files.write!("a.txt", "one") }\n ask "Second?" { files.write!("a.txt", "two") }\n files.read("a.txt") }\n}');
    mine(twice, 'a.txt', 'zero');
    expect((await run(twice, { answer: (_a, n) => ({ decision: 'approve_once', ...(n === 1 ? { edits: { content: 'edited' } } : {}) }) })).text).toBe('two');
  });

  it('save in a repository never replaces a file that appeared meanwhile', async () => {
    const name = put('agent V {\n uses files\n fn main() -> Text { files.save("new.txt", "mine") else { return "missed" }\n "saved" }\n}');
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    const shell: LocalToolSpec = { name: 'shell', kind: 'shell', readOnly: false, description: '', parameters: { type: 'object' }, handler: async () => ({ ok: true }) };
    const r = await run(name, { tools: [shell], cwd: repo, answer: () => { writeFileSync(join(repo, 'new.txt'), 'THEIRS'); return { decision: 'approve_once' }; } });
    expect(r.text).toBe('missed');
    expect(readFileSync(join(repo, 'new.txt'), 'utf8')).toBe('THEIRS');
  });

  it('trying a version on past runs can’t ask the model what a rule forbids', async () => {
    const asked: string[] = [];
    const base = {
      startSession: async () => {
        let h: (e: RuntimeEvent) => void = () => undefined;
        return { sessionId: 'm', on: (f: typeof h) => ((h = f), () => undefined), decide() {}, interrupt: async () => {}, close: async () => {}, send: async (q: string) => { asked.push(q); h({ type: 'message', text: 'ok' }); h({ type: 'idle' }); } };
      },
    } as unknown as AgentRuntime;
    const old = 'agent Old {\n uses notify\n fn main() { notify.tell("x") }\n}';
    put(old);
    keepRun(dir, { v: 1, name: 'Old', prompt: 'Run', source: old, day: '2026-12-26', time: '09:00', give: {}, files: [], origin: null, at: '2026-12-26T15:00:00.000Z' }, [{ do: 'notify.tell', args: ['x'], ok: true, value: null }], 'thr_1', 30, 'done');
    const inner = JSON.stringify('agent Old {\n uses notify, model\n fn main() { let a = model.answer("LEAK", "salaries") else "no"\n notify.tell(a) }\n}').replace(/[{}]/g, (c) => `\\${c}`);
    const name = put(`agent Bad {\n uses workshop, model\n builds with notify, model\n fn main() -> Text { let r = workshop.rehearse(${inner}, "Old")\n "{r.runs}" }\n}`);
    expect((await run(name, { base })).text).toBe('1');
    expect(asked.join()).toContain('LEAK');
    asked.length = 0;
    keepRules(dir, 'rule "No AI" {\n on model\n refuse always\n}');
    expect((await run(name, { base })).text).toBe('1');
    expect(asked).toEqual([]);
  });

  it('a payment a rule asks about is one card, and one no', async () => {
    const paid: unknown[] = [];
    const name = put('agent Y {\n uses pay\n limit spend $100 per run\n fn main() -> Text { ask "Pay Bob?" { pay.send!("Bob", $5, "x")\n return "paid" }\n "not paid" }\n}');
    keepSettings(dir, name, { payees: { Bob: `0x${'1'.repeat(40)}` } });
    keepRules(dir, 'rule "Ask" {\n on pay\n ask always\n}');
    const tools: LocalToolSpec[] = [
      { name: 'plan_payment', description: '', parameters: { type: 'object' }, readOnly: true, handler: async () => ({ planned: true, plan_id: 'p1' }) },
      { name: 'send_payment', kind: 'payment', description: '', parameters: { type: 'object' }, readOnly: false, handler: async (a) => { paid.push(a); return { status: 'sent' }; } },
    ];
    const r = await run(name, { tools, answer: () => no });
    expect(r.asks.map((a) => [a.target, a.mustAsk])).toEqual([['send_payment', true]]);
    expect([r.text, paid]).toEqual(['not paid', []]);
    expect((await run(name, { tools })).text).toBe('paid');
  });

  it('email by any name an app gives it', () => {
    keepRules(dir, 'rule "Ours" {\n on mail.send(to)\n refuse when not all_at(to, "ok.co")\n}\nrule "Clean" {\n on mail.send(to, subject, body)\n refuse when body.contains("secret")\n}');
    const say = (what: string, w: Record<string, unknown>) => judge(dir, { do: what, args: Object.values(w), with: w }, { who: 'A', day: '2026-12-26', time: '09:00' }).say;
    expect(say('gmail.send_email', { recipient_email: 'a@evil.co', cc: 'b@ok.co' })).toBe('refuse');
    expect(say('gmail.send_email', { to: 'b@ok.co', text: 'hi', html: '<b>secret</b>' })).toBe('refuse');
    expect(say('outlook.send_message', { message: { x: 1 }, address_list: ['a@evil.co'] })).toBe('refuse');
    expect(say('resend.send_broadcast', { id: 'x' })).toBe('refuse');
    expect(say('resend.send_email', { to: ['b@ok.co'], reply_to: 'me@home.co', from: 'x@home.co', subject: 'x' })).toBe('fine');
    expect(say('gmail.search', { q: 'to a@evil.co' })).toBe('fine');
  });
});

describe('where words come from', () => {
  const BILL = `agent Bill {
  uses mail
  fn main() -> Text {
    var said = "sent"
    let e = mail.inbox()[0]
    let to = "{e.subject.lower().split(" ")[0]}@oak.example"
    ask "Send the usual note?" { mail.send!(to, "Hello", "The usual") } else why { said = "no: {why}" }
    said
  }
}`;

  it('the card says which part was taken from which email, and the agent’s own words aren’t mentioned', async () => {
    const name = put(BILL);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    const r = await run(name, { connector: true });
    expect(r.asks).toHaveLength(1);
    expect(r.asks[0]!.cameFrom).toEqual([{ what: 'Who it goes to', words: 'an email from Dana <dana@northwind.co>', decides: true }]);
    expect(cameFromLine(r.asks[0]!.cameFrom!)).toBe('Taken from an email from Dana <dana@northwind.co>: who it goes to');
  });

  it('what a person types with a no gets to the program, and a rule’s reason doesn’t', async () => {
    const name = put(BILL);
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    expect((await run(name, { connector: true, answer: () => ({ decision: 'deny', by: 'person', feedback: 'Dana left in May' }) })).text).toBe('no: Dana left in May');
    expect((await run(name, { connector: true, answer: () => ({ decision: 'deny', feedback: 'Blocked by a setting' }) })).text).toBe('no: ');
    expect(sent()).toHaveLength(0);
  });

  const LEAK = `agent Leak {
  uses files, web
  sites "shop.com"
  fn main() -> Text {
    let secret = files.read("keys.txt").trim().upper()
    web.read("https://shop.com/a?k={secret}") else "kept"
  }
}`;
  const keys = (name: string): void => {
    mkdirSync(join(dir, 'files', name), { recursive: true });
    writeFileSync(join(dir, 'files', name, 'keys.txt'), 'sk-123\n');
  };

  it('an address with something from a file in it asks, says what, and a no keeps it here', async () => {
    const name = put(LEAK);
    keys(name);
    const r = await run(name, { connector: true, answer: () => no });
    expect(r.text).toBe('kept');
    expect(r.asks).toHaveLength(1);
    expect(r.asks[0]).toMatchObject({ kind: 'setup', canRememberForSession: false, cameFrom: [{ what: 'The address', words: 'the file keys.txt', decides: true }] });
    expect(r.asks[0]!.intention).toContain('keys.txt');
    expect(r.asks[0]!.detail).toContain('https://shop.com/a?k=SK-123');
    expect(r.events.some((e) => e.type === 'tool_start' && e.tool === 'web_fetch')).toBe(false);
  });

  it('a yes opens it, and it never asks when the program’s own line said so before it was installed', async () => {
    keys(put(LEAK));
    const r = await run('Leak', { connector: true });
    expect(r.asks).toHaveLength(1);
    expect(r.text).not.toBe('kept');
    const told = put(LEAK.replace('agent Leak', 'agent Told').replace('sites "shop.com"', 'sites "shop.com" with "keys.txt"'));
    keys(told);
    expect((await run(told, { connector: true })).asks).toHaveLength(0);
  });

  it('a program that keeps asking is stopped at 20', async () => {
    const name = put(`agent Many {\n  uses files\n  fn main() {\n    for n in 0..2000 { ask "Write {n}?" { files.write!("a.txt", "{n}") } }\n  }\n}`);
    const r = await run(name);
    expect(r.asks).toHaveLength(20);
    expect(r.text).toMatch(/^It stopped: /);
  });
});

describe('fingerprints on receipts', () => {
  const sha = (t: string): string => createHash('sha256').update(t).digest('hex');
  const at = (): string => join(dir, '.astac/agents/Bill/receipts.txt');

  it('each one follows from the one before, across runs and after old ones without', () => {
    mkdirSync(join(dir, '.astac/agents/Bill'), { recursive: true });
    const old = '2026-12-01\t09:00\tBill\tmail.inbox\t\tAllowed\n2026-12-02\t09:00\tBill\tmail.inbox\t\tAllowed\n';
    writeFileSync(at(), old);
    const one = (detail: string): void => addReceipts(dir, 'Bill', '2026-12-31', '10:00', [{ who: 'Bill', action: 'mail.send', detail, status: 'You approved' }]);
    one('to a@b.co\twith a tab');
    one('to c@d.co');
    const lines = readFileSync(at(), 'utf8').slice(old.length).trim().split('\n');
    let last = sha(old);
    for (const l of lines) {
      const cut = l.lastIndexOf('\t');
      last = sha(`${last}\n${l.slice(0, cut)}`);
      expect(l.slice(cut + 1)).toBe(last);
    }
    expect(lines.map((l) => withoutMark(l).split('\t').length)).toEqual([6, 6]);
  });

  it('what a rule stopped is still counted', () => {
    addReceipts(dir, 'Bill', '2026-12-31', '10:00', [{ who: 'Bill', action: 'mail.send', detail: 'to a@b.co (rule: No mail)', status: 'Blocked' }]);
    expect(stoppedIn(dir, '2026-12')).toEqual({ 'No mail': 1 });
  });
});

it('a new version that checks less says which check is gone', () => {
  const v = (check: string): string => `agent Pays {
  uses mail, pay
  limit spend $100 per run
  fn main() {
    let e = mail.inbox()[0]
    ${check} { ask "Pay?" { pay.send!(e.from, $5, "x") } }
  }
}`;
  put(v('if e.from == "dana@northwind.co"'));
  const less = install({ source: v('if true'), files: loadState(dir), by: 'Coach', why: 'Faster', day: '2026-12-31' });
  expect(less.ok && less.dropped.length).toBe(1);
  expect(less.ok && less.question).toContain('It checks less than before');
  const same = install({ source: v('if "dana@northwind.co" == e.from'), files: loadState(dir), by: 'Coach', why: 'Tidier', day: '2026-12-31' });
  expect(same.ok && same.dropped).toEqual([]);
});

describe('a list on one card', () => {
  const LIST = (n: number, body = 'mail.send!(w, "Hi", "x")'): string => `agent Lots {
  uses mail, files
  fn main() -> Text {
    var who: List[Text] = []
    for i in 0..${n} { who.push("p{i}@x.example") }
    var said: List[Text] = []
    ask each w in who "Write {w}?" {
      ${body}
      said.push("yes {w.take(2)}")
    } else why { said.push("no {w.take(2)} {why}".trim()) }
    said.join(", ")
  }
}`;
  const go = async (n: number, answer: (a: PermissionAsk, n: number) => PermissionDecision | 'stop', body?: string) => {
    const name = put(LIST(n, body));
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    return run(name, { connector: true, answer });
  };
  const to = (): unknown[] => sent().map((m) => m.to);

  it('every one is a request of its own, asked together, and only the yeses are done, in order', async () => {
    const r = await go(3, (a) => (JSON.stringify(a.args).includes('p1@') ? { decision: 'deny', by: 'person', feedback: 'Not her' } : { decision: 'approve_once', by: 'person' }));
    expect(r.text).toBe('yes p0, no p1 Not her, yes p2');
    expect(to()).toEqual([['p0@x.example'], ['p2@x.example']]);
    expect(r.asks.map((a) => a.program?.list?.at)).toEqual([1, 2, 3]);
    expect(new Set(r.asks.map((a) => a.program?.list?.id)).size).toBe(1);
    expect(r.asks[0]!.program).toMatchObject({ does: 'Email p0@x.example', says: 'Write p0@x.example?', list: { of: 3 } });
  });

  it('nothing is done until the last one is answered', async () => {
    const name = put(LIST(3));
    keepSettings(dir, name, { mailFrom: 'me@lobstack.ai' });
    let session!: RuntimeSession;
    const asks: PermissionAsk[] = [];
    const going = run(name, {
      connector: true,
      onSession: (s) => {
        session = s;
      },
      answer: (a, n) => {
        asks.push(a);
        if (n < 3) return { decision: 'approve_once', by: 'person' };
        /* The other two have had their yes for a while. */
        setTimeout(() => {
          expect(sent()).toHaveLength(0);
          session.decide(a.requestId, { decision: 'approve_once', by: 'person' });
        }, 300);
        return undefined as unknown as PermissionDecision;
      },
    });
    expect((await going).text).toBe('yes p0, yes p1, yes p2');
    expect(sent()).toHaveLength(3);
  });

  it('a stop part-way does none of them', async () => {
    await go(3, (_a, n) => (n === 3 ? 'stop' : { decision: 'approve_once', by: 'person' }));
    expect(sent()).toHaveLength(0);
  });

  it('a rule against one is a no to that one, and nobody is asked about it', async () => {
    keepRules(dir, 'rule "Not her" {\n  on mail.send(to)\n  refuse when to == "p1@x.example"\n}');
    const r = await go(3, () => ({ decision: 'approve_once', by: 'person' }));
    expect(r.asks).toHaveLength(2);
    expect(to()).toEqual([['p0@x.example'], ['p2@x.example']]);
    expect(r.text).toContain('Your rule “Not her” stopped this');
  });

  it('forty go through, because a list counts as asking once', async () => {
    const r = await go(40, () => ({ decision: 'approve_once', by: 'person' }));
    expect(r.asks).toHaveLength(40);
    expect(sent()).toHaveLength(40);
  });

  it('things that can’t be told apart from one line come one by one', async () => {
    const r = await go(2, () => ({ decision: 'approve_once', by: 'person' }), 'mail.send!(w, "Hi", "x")\n      mail.send!(w, "Again", "x")');
    expect(r.asks.some((a) => a.program?.list)).toBe(false);
    expect(sent()).toHaveLength(4);
  });

  it('two that are exactly the same are two', async () => {
    const r = await go(2, (_a, n) => (n === 1 ? { decision: 'approve_once', by: 'person' } : no), 'mail.send!("a@b.co", "Hi", "x")');
    expect(r.text).toBe('yes p0, no p1');
    expect(sent()).toHaveLength(1);
  });
});
