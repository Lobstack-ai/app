/**
 * LobstackOS, as the Astac test kit sees it (run.mjs, from Lobstack-ai/astac).
 *
 * The real engine, gate, rules, run files and folders. Only the ends are
 * swapped: the person who answers a card, and what is behind the apps, are the
 * kit, over stdin and stdout. One process is one opening of the app, and the
 * kit closes some of them without warning.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { AgentRuntime, PermissionAsk, StartSessionSpec } from '@harness/core';
import { fingerprint } from '../../astac/apps.js';
import { createAstacRuntime } from '../../astac/engine.js';
import { keepProgram, keepSettings, loadState, withoutMark } from '../../astac/folder.js';
import { install, type Act } from '../../astac/language.js';
import { TOOLS } from './tools.mjs';

const dir = join(process.env.ASTAC_HOST_FOLDER!, 'astac');
mkdirSync(dir, { recursive: true });

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const hear = async (): Promise<Record<string, unknown>> => JSON.parse((await lines.next()).value as string) as Record<string, unknown>;
const say = (o: unknown): void => void process.stdout.write(`${JSON.stringify(o)}\n`);
/** One question at a time, so an answer always belongs to the last thing said. */
let turn: Promise<unknown> = Promise.resolve();
const ask = (o: unknown): Promise<Record<string, unknown>> => {
  const mine = turn.then(() => (say(o), hear()));
  turn = mine;
  return mine;
};
const end = (state: string, more: Record<string, unknown> = {}): never => {
  // process.exit can drop what stdout hasn't written.
  writeFileSync(1, `${JSON.stringify({ end: { state, gave: null, problem: null, receipts: [], ...more } })}\n`);
  process.exit(0);
};

/** What a tool call is, in the program's words. */
function actOf(tool: string, a: Record<string, unknown>): Act {
  if (tool === 'send_email') return { do: 'mail.send', args: [a.to, a.subject, a.text] };
  if (tool === 'web_fetch') return { do: 'web.read', args: [a.url] };
  if (tool === 'give_job') return { do: 'helper.ask', args: [a.name, a.job] };
  return { do: `linear.${tool}`, args: Object.values(a), with: a };
}
const words = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

const server = createServer((socket) => {
  createInterface({ input: socket }).on('line', (line) => {
    const { tool, args } = JSON.parse(line) as { tool: string; args: Record<string, unknown> };
    void ask({ do: actOf(tool, args) }).then((r) => {
      const said = r.ok !== true ? words(r.error) : tool === 'web_fetch' ? `URL: ${words(args.url)}\nStatus: 200\nTitle: T\n\n${words(r.value)}` : r.value === null ? 'Done' : words(r.value);
      socket.write(`${JSON.stringify({ content: [{ type: 'text', text: said }], ...(r.ok === true ? {} : { isError: true }) })}\n`);
    });
  });
});
await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
const { port } = server.address() as { port: number };

const hello = await hear();
const start = hello.start as { id: string; source: string; day: string; time: string; rules?: string } | undefined;
const now = (start ?? hello.carryOn) as { id: string; day: string; time: string; rules?: string };
if (now.rules) writeFileSync(join(dir, 'rules.astc'), now.rules);

const named = join(dir, `${now.id}.name`);
if (start) {
  const r = install({ source: start.source, files: loadState(dir), by: 'You', why: '', day: start.day, install: true });
  if (!r.ok) end('refused', { problem: r.problems[0]?.msg });
  else {
    keepProgram(dir, r.files);
    const pins = Object.fromEntries(TOOLS.map((t) => [t.name, { server: 'kit', tool: t.name, print: fingerprint({ tool: t.name, parameters: t.inputSchema }) }]));
    keepSettings(dir, r.agent.name, { apps: { linear: pins }, helpers: { codex: 'bot_codex' } });
    writeFileSync(named, r.agent.name);
  }
}
const name = readFileSync(named, 'utf8');

/** A question on its own card says what a yes opens in its words. */
const setupActs = (a: PermissionAsk): unknown[] => {
  const at = a.target === 'web.read' ? a.detail.split('\n\n').at(-1) : /^- Open (\S+)$/m.exec(a.detail)?.[1];
  return at ? [{ do: 'web.read', args: [at] }] : [];
};
/** What a card shows, as the kit reads it: the call itself, or a question on its own. */
const shown = (a: PermissionAsk): unknown => ({
  ask: a.intention,
  acts: a.kind === 'setup' ? setupActs(a) : [actOf(a.target.split(/[./]/).pop()!, a.args as Record<string, unknown>)],
  all: a.kind !== 'setup' || !a.detail.includes('It may do more than this'),
  stops: null,
  from: a.cameFrom ?? [],
});

const runtime = createAstacRuntime({ base: (): AgentRuntime => { throw new Error('No model here.'); }, now: () => new Date(`${now.day}T${now.time}:00Z`) });
const spec: StartSessionSpec = {
  threadId: `thr_${now.id}`,
  botId: 'bot_1',
  systemPrompt: '',
  model: `astac:${name}`,
  localTools: [
    {
      name: 'give_job',
      description: 'Give another agent a job.',
      // The install card is the yes, as in the server (astacHelper.ts). What the helper does has its own.
      readOnly: true,
      parameters: { type: 'object', properties: { agent_id: { type: 'string' }, name: { type: 'string' }, job: { type: 'string' } }, required: ['agent_id', 'name', 'job'] },
      handler: async (args) => {
        const r = await ask({ do: actOf('give_job', args as Record<string, unknown>) });
        if (r.ok !== true) throw new Error(words(r.error));
        return { answer: r.value };
      },
    },
  ],
  mcpServers: [{ name: 'kit', transport: 'stdio', command: process.execPath, args: [fileURLToPath(new URL('./connector.mjs', import.meta.url))], env: { KIT_PORT: String(port) } }],
  runId: () => null,
  astac: { dir, timeZone: () => 'UTC', model: () => 'light', origin: () => null, closing: () => false },
};
const session = await runtime.startSession(spec);
let text = '';
session.on((e) => {
  if (e.type === 'message') text = e.text;
  if (e.type !== 'permission') return;
  /* Only an exact yes approves, as in the app (orchestrator decideApproval). */
  void ask({ show: shown(e.ask) }).then(({ person, why }) =>
    session.decide(e.ask.requestId, person === 'yes' ? { decision: 'approve_once', by: 'person' } : { decision: 'deny', by: 'person', ...(typeof why === 'string' && why ? { feedback: why } : {}) }),
  );
});
await session.send('Run');

const receipts = ((): Array<{ action: string; status: string }> => {
  try {
    return readFileSync(join(dir, '.astac/agents', name, 'receipts.txt'), 'utf8').trim().split('\n').map((l) => withoutMark(l).split('\t')).map((f) => ({ action: f[3] ?? '', status: f.at(-1) ?? '' }));
  } catch {
    return [];
  }
})();
const stopped = /(?:^|\n)It stopped: /.test(text);
end(stopped ? 'stopped' : 'done', { gave: text === 'Done.' ? null : text, problem: stopped ? text : null, receipts });
