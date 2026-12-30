/**
 * A stand-in model on 127.0.0.1, so a real agent program (Claude Code, Codex,
 * Hermes) can run a whole turn with no account: it answers in the shapes the
 * providers' own APIs use, and its "model" makes exactly one small change --
 * the file named in the prompt -- then says it is done.
 *
 *   const stub = await startStubModel({ file: 'hello.txt', text: 'hello from the agent\n' });
 *   stub.url      // http://127.0.0.1:<port>
 *   stub.calls    // what each request asked for, for the run's log
 *   await stub.close();
 *
 * Three wire shapes, one per agent family:
 *   POST /v1/messages              Anthropic Messages, streamed (Claude Code)
 *   POST /v1/responses             OpenAI Responses, streamed (Codex)
 *   POST /v1/chat/completions      OpenAI Chat Completions, streamed or not (Hermes)
 * Plus GET /v1/models, which some agents read before their first turn.
 *
 * What the model does: on the first request that offers a file-writing tool,
 * call it once to write `file` with `text`; once a tool's result is in the
 * conversation, answer "Done." Any other request (titles, summaries, quota
 * checks) gets a one-word answer. Nothing leaves the computer.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve as resolvePath, sep as pathSep } from 'node:path';

/** The working folder an agent tells its model about, from the request's text. */
function cwdIn(raw) {
  // Text that came through JSON.stringify keeps its line breaks as `\n`.
  const text = String(raw ?? '').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
  const m =
    /Working directory:\s*(\S[^\n]*)/i.exec(text) ??
    /<cwd>\s*([^<\n]+)\s*<\/cwd>/i.exec(text) ??
    /current working directory(?: is)?:?\s*`?([^`\n]+)`?/i.exec(text) ??
    /\bcwd\b[^\n:]*:\s*(\S[^\n]*)/i.exec(text);
  return m ? m[1].trim().replace(/[`'"]+$/, '') : null;
}

const joinPath = (dir, file) => (dir ? `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') && !dir.includes('/') ? '\\' : '/'}${file}` : file);

/** The file name a dumped request gets: a fixed name per API, never anything the request said. */
export function dumpName(n, path) {
  const api = /\/messages$/.test(path) ? 'messages' : /\/responses$/.test(path) ? 'responses' : /\/chat\/completions$/.test(path) ? 'chat' : 'other';
  return `${Number.isInteger(n) && n > 0 ? n : 0}-${api}.json`;
}

/** Write one request whole into `dir`, refusing any name that would land outside it. */
function dump(dir, n, path, body) {
  const root = resolvePath(dir);
  const file = resolvePath(root, dumpName(n, path));
  if (!file.startsWith(root + pathSep)) return;
  mkdirSync(root, { recursive: true });
  writeFileSync(file, JSON.stringify(body, null, 2));
}

export async function startStubModel({ file = 'hello.txt', text = 'hello from the agent\n' } = {}) {
  const calls = [];

  /** Read the whole body as JSON. */
  const body = (req) =>
    new Promise((resolve) => {
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        try {
          resolve(JSON.parse(raw || '{}'));
        } catch {
          resolve({});
        }
      });
    });

  const sse = (res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    return (event, data) => res.write(`${event ? `event: ${event}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  };

  /* ---------------- Anthropic Messages (Claude Code) ---------------- */
  function anthropic(req, res, b) {
    const tools = (b.tools ?? []).map((t) => t.name);
    const msgs = b.messages ?? [];
    const flat = JSON.stringify([b.system ?? '', msgs]);
    const answered = msgs.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_result'));
    const write = tools.includes('Write') ? 'Write' : null;
    const act = write && !answered;
    const cwd = cwdIn(typeof b.system === 'string' ? b.system : JSON.stringify(b.system ?? '')) ?? cwdIn(flat);
    calls.push({ api: 'anthropic', model: b.model, tools: tools.length, act, cwd });
    const id = `msg_stub_${calls.length}`;
    const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    if (!b.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      const content = act
        ? [{ type: 'tool_use', id: `toolu_stub_${calls.length}`, name: write, input: { file_path: joinPath(cwd, file), content: text } }]
        : [{ type: 'text', text: answered ? 'Done.' : 'OK' }];
      res.end(JSON.stringify({ id, type: 'message', role: 'assistant', model: b.model, content, stop_reason: act ? 'tool_use' : 'end_turn', stop_sequence: null, usage }));
      return;
    }
    const send = sse(res);
    send('message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    if (act) {
      const input = JSON.stringify({ file_path: joinPath(cwd, file), content: text });
      send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: `toolu_stub_${calls.length}`, name: write, input: {} } });
      send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: input } });
      send('content_block_stop', { type: 'content_block_stop', index: 0 });
      send('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } });
    } else {
      send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answered ? 'Done.' : 'OK' } });
      send('content_block_stop', { type: 'content_block_stop', index: 0 });
      send('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
    }
    send('message_stop', { type: 'message_stop' });
    res.end();
  }

  /* ---------------- OpenAI Responses (Codex) ---------------- */
  function responses(req, res, b) {
    const tools = (b.tools ?? []).map((t) => ({ name: t.name ?? t.type, type: t.type }));
    const input = b.input ?? [];
    const flat = JSON.stringify([b.instructions ?? '', input]);
    const answered = input.some((i) => i && /_call_output$/.test(i.type ?? ''));
    const patch = tools.find((t) => t.name === 'apply_patch');
    const act = Boolean(patch) && !answered;
    const cwd = cwdIn(flat);
    calls.push({ api: 'responses', model: b.model, tools: tools.map((t) => `${t.name}:${t.type}`).join(','), act, cwd });
    const send = sse(res);
    const id = `resp_stub_${calls.length}`;
    send('response.created', { type: 'response.created', response: { id, object: 'response', status: 'in_progress', output: [] } });
    let item;
    if (act) {
      const body = `*** Begin Patch\n*** Add File: ${file}\n${text.replace(/\n$/, '').split('\n').map((l) => `+${l}`).join('\n')}\n*** End Patch\n`;
      item =
        patch.type === 'custom'
          ? { type: 'custom_tool_call', id: `ctc_${calls.length}`, call_id: `call_stub_${calls.length}`, name: 'apply_patch', input: body, status: 'completed' }
          : { type: 'function_call', id: `fc_${calls.length}`, call_id: `call_stub_${calls.length}`, name: 'apply_patch', arguments: JSON.stringify({ input: body }), status: 'completed' };
    } else {
      item = { type: 'message', id: `msg_${calls.length}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: answered ? 'Done.' : 'OK', annotations: [] }] };
    }
    send('response.output_item.added', { type: 'response.output_item.added', output_index: 0, item: { ...item, ...(item.type === 'message' ? { content: [] } : {}) } });
    if (item.type === 'message') {
      send('response.output_text.delta', { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: item.content[0].text });
    }
    send('response.output_item.done', { type: 'response.output_item.done', output_index: 0, item });
    send('response.completed', {
      type: 'response.completed',
      response: { id, object: 'response', status: 'completed', output: [item], usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } },
    });
    res.end();
  }

  /* ---------------- OpenAI Chat Completions (Hermes) ---------------- */
  function chat(req, res, b) {
    const tools = (b.tools ?? []).map((t) => t.function?.name ?? t.name);
    const msgs = b.messages ?? [];
    const answered = msgs.some((m) => m.role === 'tool');
    const act = tools.includes('write_file') && !answered;
    const cwd = cwdIn(JSON.stringify(msgs));
    calls.push({ api: 'chat', model: b.model, tools: tools.length, act, cwd });
    const id = `chatcmpl_stub_${calls.length}`;
    const created = Math.floor(Date.now() / 1000);
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
    const call = { id: `call_stub_${calls.length}`, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: cwd ? joinPath(cwd, file) : file, content: text }) } };
    if (!b.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      const message = act ? { role: 'assistant', content: null, tool_calls: [call] } : { role: 'assistant', content: answered ? 'Done.' : 'OK' };
      res.end(JSON.stringify({ id, object: 'chat.completion', created, model: b.model, choices: [{ index: 0, message, finish_reason: act ? 'tool_calls' : 'stop' }], usage }));
      return;
    }
    const send = sse(res);
    const chunk = (delta, finish = null, extra = {}) => send(null, { id, object: 'chat.completion.chunk', created, model: b.model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra });
    if (act) {
      chunk({ role: 'assistant', content: null, tool_calls: [{ index: 0, ...call }] });
      chunk({}, 'tool_calls');
    } else {
      chunk({ role: 'assistant', content: answered ? 'Done.' : 'OK' });
      chunk({}, 'stop');
    }
    send(null, { id, object: 'chat.completion.chunk', created, model: b.model, choices: [], usage });
    send(null, '[DONE]');
    res.end();
  }

  const server = createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && /\/models$/.test(path)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'stub-model', object: 'model', created: 0, owned_by: 'stub' }], models: [] }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(404).end();
      return;
    }
    const b = await body(req);
    // STUB_MODEL_DUMP=<folder>: every request written there whole, to see what an agent sends.
    if (process.env.STUB_MODEL_DUMP) dump(process.env.STUB_MODEL_DUMP, calls.length + 1, path, b);
    if (/\/messages$/.test(path)) return anthropic(req, res, b);
    if (/\/responses$/.test(path)) return responses(req, res, b);
    if (/\/chat\/completions$/.test(path)) return chat(req, res, b);
    calls.push({ api: 'unknown', path });
    res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: `no ${path} here` } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
