#!/usr/bin/env node
/**
 * A scripted stand-in for a model server, for proving the evaluation kit
 * itself works. It is NOT a model and is never what the gate is measured on.
 *
 * It speaks the same OpenAI-compatible wire as llama-server (/v1/models,
 * streamed /v1/chat/completions with tool calls, usage and llama-style
 * `timings`), recognises which task is running from the prompt it is sent,
 * and plays that task's `fake.pass` script: the tool calls a correct agent
 * would make, one per turn. For the tasks named in `--fail` it plays
 * `fake.fail` instead -- a wrong value, a missed step, broken JSON, or just
 * claiming to be done -- so the self-test can show the checks catch it.
 *
 * A task with follow-up messages has one script per message: `fake.pass` is
 * then a list of lists.
 *
 *   node scripts/local-eval/fake-model.mjs --port=8090 --fail=02,08,14
 *   node scripts/local-eval/fake-model.mjs --port=8090 --set=hard --fail=all
 */

import http from 'node:http';
import { loadTaskSet } from './lib/tasks.mjs';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const PORT = Number(flag('port', '8090'));
const FAIL = new Set(flag('fail', '').split(',').map((s) => s.trim()).filter(Boolean));
const MODEL = flag('model', 'fake-scripted-model');

const tasks = await loadTaskSet(flag('set', 'main'));

const failing = (task) => FAIL.has('all') || FAIL.has(task.id) || FAIL.has(task.id.split('-')[0]);

const textOf = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => p?.text ?? '').join('\n') : '';

/** Every object with an `_id` anywhere in the tool results so far. */
function rowsSeen(messages) {
  const rows = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v._id === 'string') rows.push(v);
      Object.values(v).forEach(walk);
    }
  };
  for (const m of messages) {
    if (m.role !== 'tool') continue;
    const text = textOf(m.content);
    // The result as JSON, or JSON with a line of framing around it.
    for (const candidate of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
      try {
        walk(JSON.parse(candidate));
        break;
      } catch {
        // try the next
      }
    }
  }
  return rows;
}

/** `{{id:Company=Acme Corp}}` is that row's _id; `{{ids:Status=Lost}}` every matching row's. */
function fill(value, messages) {
  if (typeof value === 'string') {
    const m = /^\{\{(id|ids):([^=]+)=(.+)\}\}$/.exec(value);
    if (!m) return value;
    const hits = rowsSeen(messages).filter((r) => String(r[m[2]] ?? '').toLowerCase() === m[3].toLowerCase());
    const ids = [...new Set(hits.map((r) => r._id))];
    return m[1] === 'ids' ? ids : (ids[0] ?? 'row_unknown');
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, messages));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, messages)]));
  return value;
}

/** The app's name for one of the pretend office's tools, from the ones it offered. */
const officeTool = (tools, name) => tools.map((t) => t.function?.name ?? '').find((n) => n.endsWith(`__${name}`)) ?? `http-mcp__${name}`;

function plan(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const hasTools = Array.isArray(body.tools) && body.tools.length > 0 && body.tool_choice !== 'none';
  if (!hasTools) return { say: 'Evaluation run' };
  let at = -1;
  let task = null;
  let turn = 0;
  messages.forEach((m, i) => {
    if (m.role !== 'user') return;
    const text = textOf(m.content);
    const hit = tasks.find((t) => text.includes(t.prompt.slice(0, 60)));
    const next = task?.then?.findIndex((t) => text.includes(t.slice(0, 60))) ?? -1;
    if (hit || next >= 0) {
      at = i;
      task = hit ?? task;
      turn = hit ? 0 : next + 1;
    }
  });
  if (!task) return { say: 'On it, done.' }; // a teammate's own run
  const played = (failing(task) ? task.fake?.fail : task.fake?.pass) ?? [{ say: 'Done.' }];
  const script = (Array.isArray(played[0]) ? played[turn] : played) ?? [{ say: 'Done.' }];
  const step = messages.slice(at + 1).filter((m) => m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length).length;
  const next = script[step] ?? { say: 'Done.' };
  if (next.office) return { call: officeTool(body.tools, next.office), args: JSON.stringify(next.args ?? {}) };
  if (next.call) return { call: next.call, args: JSON.stringify(fill(next.args ?? {}, messages)) };
  if (next.broken) return { call: next.broken, args: next.raw };
  return { say: next.say ?? 'Done.' };
}

let seq = 0;
http
  .createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'GET' && /\/models\/?$/.test(req.url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model', owned_by: 'local-eval' }] }));
        return;
      }
      if (!(req.method === 'POST' && req.url.includes('/chat/completions'))) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'not found' } }));
        return;
      }
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        // an empty plan below
      }
      const step = plan(body);
      seq += 1;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const send = (o) => res.write(`data: ${JSON.stringify({ id: `fake-${seq}`, object: 'chat.completion.chunk', model: MODEL, ...o })}\n\n`);
      let out = 0;
      if (step.call) {
        send({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${seq}`, type: 'function', function: { name: step.call, arguments: '' } }] } }] });
        // Arguments in pieces, as a real server streams them.
        for (let i = 0; i < step.args.length; i += 40) {
          send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: step.args.slice(i, i + 40) } }] } }] });
        }
        out = Math.ceil(step.args.length / 4) + 5;
        send({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
      } else {
        send({ choices: [{ index: 0, delta: { role: 'assistant', content: step.say } }] });
        out = Math.ceil(step.say.length / 4) + 1;
        send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      }
      send({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: out, total_tokens: 1000 + out }, timings: { predicted_n: out, predicted_per_second: 42 } });
      res.write('data: [DONE]\n\n');
      res.end();
    });
  })
  .listen(PORT, '127.0.0.1', () => {
    console.log(`Fake model on http://127.0.0.1:${PORT}/v1 (${tasks.length} task scripts; failing on purpose: ${[...FAIL].join(', ') || 'none'})`);
  });
