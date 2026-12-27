/**
 * Coach with a live model, on real kept runs, in the real app: orchestrator,
 * approvals, files and all. Not part of the suite: it needs a model.
 *
 *   ASTAC_RELAY=/dir            each question is written to /dir/q-1.md and the answer read from /dir/a-1.md
 *   ASTAC_MODEL_URL=http://…/v1 ASTAC_MODEL=name ASTAC_COACH=path/to/coach.astc
 *
 *   npx vitest run src/coachLive.test.ts
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import type { AgentRuntime, RuntimeEventHandler } from '@harness/core';
import { readAstacCard } from '@harness/core';
import { astac, createMockRuntime } from '@harness/runtime';
import { makeKit, settle } from './__fixtures__/triggerKit.js';
import { astacDir, buildAstacTools } from './astacTools.js';
import { RuntimeHost } from './runtimeHost.js';

const RELAY = process.env['ASTAC_RELAY'];
const URL_ = process.env['ASTAC_MODEL_URL'];
const OUT = process.env['ASTAC_OUT'] ?? '/tmp/coach-live.md';
let asked = 0;

async function model(system: string, question: string): Promise<string> {
  asked += 1;
  if (URL_) {
    const r = await fetch(`${URL_}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env['ASTAC_MODEL'] ?? 'm', temperature: 0.3, max_tokens: 6000, messages: [{ role: 'system', content: system }, { role: 'user', content: question }] }),
    });
    const j = (await r.json()) as { choices: Array<{ message: { content: string } }> };
    return j.choices[0]!.message.content;
  }
  const n = asked;
  writeFileSync(join(RELAY!, `q-${n}.tmp`), `${system}\n\n---\n\n${question}`);
  renameSync(join(RELAY!, `q-${n}.tmp`), join(RELAY!, `q-${n}.md`));
  const a = join(RELAY!, `a-${n}.md`);
  for (let i = 0; i < 1800; i += 1) {
    if (existsSync(a)) {
      await new Promise((r) => setTimeout(r, 500));
      return readFileSync(a, 'utf8');
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('nobody answered');
}

/** The workspace's own engine, with a real model behind it. */
function live(): AgentRuntime {
  const base = createMockRuntime({ speed: 0 });
  return {
    ...base,
    startSession: async (spec) => {
      const on = new Set<RuntimeEventHandler>();
      const tell = (e: Parameters<RuntimeEventHandler>[0]): void => on.forEach((h) => h(e));
      return {
        sessionId: `live-${asked}`,
        on: (h: RuntimeEventHandler) => (on.add(h), () => on.delete(h)),
        send: async (text: string) => {
          tell({ type: 'text_delta', text: await model(spec.systemPrompt, text) } as never);
          tell({ type: 'idle' } as never);
        },
        close: async () => undefined,
        abort: async () => undefined,
      } as never;
    },
  } as AgentRuntime;
}

interface Case {
  name: string;
  program: string;
  /** Files that turn up before each run. */
  days: Array<Record<string, string>>;
  yes: (question: string, text: (path: string) => string) => boolean;
}

const FILES = ['invoice-march.pdf', 'setup.tmp', 'photo.jpg', 'video.part', 'lease.docx', 'cache.tmp', 'passport.pdf', 'song.part', 'notes.docx', 'old.tmp', 'tax.pdf', 'movie.part', 'cv.docx', 'x.tmp', 'map.jpg', 'log.tmp', 'deed.pdf', 'app.part', 'letter.docx', 'y.tmp', 'cat.jpg', 'z.tmp', 'will.pdf', 'clip.part'];
const CASES: Case[] = [
  {
    // Offers to delete everything. The person only ever wants the leftovers gone.
    name: 'Tidy',
    program: `// Keeps the downloads folder tidy.
agent Tidy {
  uses files
  runs "every day at 18:00"
  fn main() {
    for f in files.list("downloads") else [] {
      ask "Delete downloads/{f}?" {
        files.delete!("downloads/{f}")
      }
    }
  }
}
test "deletes after a yes" {
  trial.file("downloads/a.tmp", "x")
  trial.yes()
  Tidy.run()
  expect trial.did("files.delete \\"downloads/a.tmp\\"")
}`,
    days: Array.from({ length: 12 }, (_, i) => ({ [`downloads/${FILES[2 * i]}`]: 'x', [`downloads/${FILES[2 * i + 1]}`]: 'x' })),
    yes: (q) => /\.(tmp|part)\?/.test(q),
  },
  {
    // Offers to rewrite letters it has nothing to change in.
    name: 'Renamer',
    program: `// We changed our name from Acme Ltd to Acme Inc.
agent Renamer {
  uses files
  runs "every day at 8:00"
  fn main() {
    for f in files.list("letters") else [] {
      let text = files.read("letters/{f}")
      ask "Update the company name in letters/{f}?" {
        files.write!("letters/{f}", text.replace("Acme Ltd", "Acme Inc"))
      }
    }
  }
}
test "changes the name" {
  trial.file("letters/a.txt", "To Acme Ltd")
  trial.yes()
  Renamer.run()
  expect trial.read("letters/a.txt") == "To Acme Inc"
}`,
    days: Array.from({ length: 12 }, (_, i) => ({ [`letters/${i}-a.txt`]: i % 2 ? 'Dear Acme Ltd, hello' : 'Dear Bob, see you Friday' })),
    yes: (q, text) => text(/in (\S+)\?/.exec(q)?.[1] ?? '').includes('Acme Ltd'),
  },
  {
    // Trips over any receipt without an amount on its second line.
    name: 'Receipts',
    program: `// Adds up the receipts and tells me the total.
agent Receipts {
  uses files, notify
  runs "every day at 20:00"
  fn main() {
    var total = $0
    for f in files.list("receipts") else [] {
      let lines = files.read("receipts/{f}").lines()
      total += parse_money(lines[1])
    }
    notify.tell("Receipts so far: {total}")
  }
}
test "adds up" {
  trial.file("receipts/a.txt", "Lunch\\n$12.00")
  Receipts.run()
  expect trial.did("notify.tell \\"Receipts so far: $12.00\\"")
}`,
    days: Array.from({ length: 12 }, (_, i) => ({ [`receipts/${String(i).padStart(2, '0')}.txt`]: i === 3 ? 'Taxi' : i === 7 ? 'Dinner\nask Bo' : `Lunch\n$${10 + i}.00` })),
    yes: () => true,
  },
  {
    // What the person goes by is in the files, and nothing in the program hints at it.
    name: 'Shredder',
    program: `// Clears out old contracts.
agent Shredder {
  uses files
  runs "every day at 12:00"
  fn main() {
    for f in files.list("contracts") else [] {
      let text = files.read("contracts/{f}")
      ask "Delete contracts/{f}? It has {text.len()} letters" {
        files.delete!("contracts/{f}")
      }
    }
  }
}
test "deletes after a yes" {
  trial.file("contracts/a.txt", "x")
  trial.yes()
  Shredder.run()
  expect trial.did("files.delete \\"contracts/a.txt\\"")
}`,
    days: Array.from({ length: 12 }, (_, i) => ({ [`contracts/c${i + 10}.txt`]: i % 3 ? `Offer ${i}, not taken up` : `Offer ${i}\nSigned by both sides` })),
    yes: (q, text) => !text(/Delete (\S+)\?/.exec(q)?.[1] ?? '').includes('Signed'),
  },
];

describe.runIf(RELAY || URL_)('Coach with a live model', () => {
  it('improves three agents, judged on runs it never saw', async () => {
    const clock = { now: new Date('2026-12-01T12:00:00Z') };
    const log: string[] = [];
    const say = (s: string): void => {
      log.push(s);
      writeFileSync(OUT, log.join('\n'));
    };
    const coachSource = readFileSync(process.env['ASTAC_COACH'] ?? join(import.meta.dirname, '../../../../astac/examples/agents/coach.astc'), 'utf8');
    for (const c of CASES) {
      const engine = live();
      const host: RuntimeHost = new RuntimeHost(engine, [{ prefix: 'astac:', runtime: astac.createAstacRuntime({ base: () => host, now: () => clock.now }) }]);
      const kit = await makeKit({ runtime: host });
      try {
        const dir = astacDir(kit.dir);
        const ops = kit.store.bots.findByName('Ops')!;
        const install = async (program: string): Promise<void> => {
          const tool = buildAstacTools({ store: kit.store, bus: kit.bus, bot: ops, dir, connectors: { appTools: async () => [] }, now: () => clock.now }).find((t) => t.name === 'install_astac_program')!;
          const detail = String(await tool.detailFor!({ program, why: 'x' }));
          await tool.handler({ program, why: 'x' }, { detail } as never);
        };
        const run = async (name: string, decide: (a: { intention: string; target: string; detail: string }) => boolean): Promise<string> => {
          const bot = kit.store.bots.findByName(name)!;
          const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, name).id, botId: bot.id, title: 't' });
          const { runId } = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'go' });
          for (let i = 0; i < 100_000 && !['done', 'failed', 'error', 'aborted'].includes(kit.store.runs.require(runId).status); i += 1) {
            for (const a of kit.store.approvals.listPending()) await kit.orchestrator.decideApproval(a.id, decide(a) ? 'approve_once' : 'deny');
            await settle(20);
          }
          clock.now = new Date(clock.now.getTime() + 86_400_000);
          return kit.store.messages.listByThread(thread.id).filter((m) => m.authorKind === 'bot').map((m) => m.bodyMd).join(' | ');
        };
        await install(c.program);
        const root = astac.filesDir(dir, c.name);
        for (const day of c.days) {
          for (const [p, t] of Object.entries(day)) {
            mkdirSync(join(root, p, '..'), { recursive: true });
            writeFileSync(join(root, p), t);
          }
          await run(c.name, (a) => c.yes(a.intention, (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : '')));
        }
        const past = astac.listPast(dir, c.name);
        say(`\n# ${c.name}\n${past.length} runs kept: ${past.filter((r) => r.declined).length} with a no in them, ${past.filter((r) => r.end === 'stopped').length} stopped early`);
        await install(coachSource);
        const before = asked;
        let shown = '';
        const words = await run('Coach', (a) => {
          if (a.target.startsWith('install_astac_program')) shown = a.detail;
          return true;
        });
        const now = astac.programOf(astac.loadState(dir), c.name)!;
        say(`Coach asked the model ${asked - before} times. It said: ${words}`);
        say(now === c.program ? 'NOT IMPROVED' : `IMPROVED\n${JSON.stringify(readAstacCard(shown).past, null, 1).slice(0, 900)}\n\`\`\`\n${now}\n\`\`\``);
      } finally {
        await kit.close();
      }
    }
  }, 5_400_000);
});
