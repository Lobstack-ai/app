#!/usr/bin/env node
/**
 * A stand-in for llama-server, for the sidecar tests: the same flags, the
 * same three routes, no model. Run as `node fake-llama-server.mjs <flags>`.
 *
 *   FAKE_LLAMA_LOAD_MS   answer /health 503 for this long first (a model loading)
 *   FAKE_LLAMA_CRASH_MS  exit 3 after this long (a crash)
 *   FAKE_LLAMA_MARK      append a line to this file on every start (counts restarts)
 */
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const host = arg('--host');
const port = Number(arg('--port'));
const alias = arg('--alias') ?? 'fake';
const started = Date.now();
const loadMs = Number(process.env.FAKE_LLAMA_LOAD_MS ?? 0);
if (process.env.FAKE_LLAMA_MARK) appendFileSync(process.env.FAKE_LLAMA_MARK, `${process.pid} ${argv.join(' ')}\n`);
console.log(`fake llama-server on ${host}:${port} serving ${alias}`);

const server = createServer((req, res) => {
  if (req.url === '/health') {
    const loading = Date.now() - started < loadMs;
    res.writeHead(loading ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(loading ? { error: { message: 'Loading model' } } : { status: 'ok' }));
    return;
  }
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: [{ id: alias, object: 'model' }] }));
    return;
  }
  if (req.url === '/v1/chat/completions' && req.method === 'POST') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const frame = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    frame({ choices: [{ delta: { content: 'hi from the fake' } }], model: alias });
    frame({ choices: [{ delta: {}, finish_reason: 'stop' }], model: alias });
    frame({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 4 }, model: alias });
    res.end('data: [DONE]\n\n');
    return;
  }
  res.writeHead(404);
  res.end();
});
server.listen(port, host);

if (process.env.FAKE_LLAMA_CRASH_MS) setTimeout(() => process.exit(3), Number(process.env.FAKE_LLAMA_CRASH_MS));
const bye = () => server.close(() => process.exit(0));
process.on('SIGTERM', bye);
process.on('SIGINT', bye);
