#!/usr/bin/env node
/**
 * A tiny outside agent that speaks ACP over stdio, for tests. No model: what
 * it does is spelled in the prompt, one instruction per line.
 *
 *   edit:<path>=<text>      ask permission (kind edit, with a diff), then write
 *                           the file through the client's fs/write_text_file
 *                           when offered, else straight to disk
 *   fswrite:<path>=<text>   write through fs/write_text_file WITHOUT asking first
 *   rogue:<path>=<text>     write straight to disk WITHOUT asking (a misbehaving agent)
 *   run:<command>           ask permission (kind execute); "runs" nothing
 *   read:<path>             a read tool call that needs no permission
 *   mcp:<tool> <json>       call a tool on the MCP server it was given (stdio), after asking
 *   cost:<usd>              report a usage_update with that cost
 *   ended:<json>            a finished tool call with exactly these fields
 *   fsread:<path>           read through fs/read_text_file
 *   fragedit:<path>:<old>=><new>  ask with Claude Code's fragment diff, then write the whole file through fs
 *   crash                   exit in the middle of the turn
 *   hang                    wait until cancelled
 *
 * FAKE_ACP_AUTH=agent|terminal: every prompt fails with auth_required until
 * signed in -- `authenticate` for `agent`, the file FAKE_ACP_AUTH_FLAG existing
 * for `terminal`.
 *
 * Every turn streams a thought and "Hello from the fake agent." first.
 * FAKE_ACP_PIDFILE: write "<own pid> <child pid>" after starting a long-lived
 * child, so a test can check neither outlives close.
 * FAKE_ACP_PIDDIR: the same, one file per agent process (<own pid>.pids), for
 * a test that starts many.
 * FAKE_ACP_STATE: a directory where sessions are remembered, so session/resume
 * works across a restart.
 * FAKE_ACP_LOG: append every request's method to this file.
 * FAKE_ACP_MODELS=<json rows>: offer them as the session's `model` option.
 * FAKE_ACP_FAIL=<json data>: every prompt fails with an error carrying this data,
 * the way Claude Code and Codex say a plan has run out.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';

const log = (line) => {
  if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, `${line}\n`);
};

if (process.env.FAKE_ACP_PIDFILE || process.env.FAKE_ACP_PIDDIR) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const file = process.env.FAKE_ACP_PIDFILE || join(process.env.FAKE_ACP_PIDDIR, `${process.pid}.pids`);
  writeFileSync(file, `${process.pid} ${child.pid}`);
}

const state = process.env.FAKE_ACP_STATE;
const sessions = new Map(); // id -> { cwd, mcpServers, cancelled }
let clientCaps = {};
let authed = false;
const signedIn = () =>
  !process.env.FAKE_ACP_AUTH || authed || (process.env.FAKE_ACP_AUTH === 'terminal' && process.env.FAKE_ACP_AUTH_FLAG && existsSync(process.env.FAKE_ACP_AUTH_FLAG));
let n = 0;

let model = null;
function modelOption() {
  const options = JSON.parse(process.env.FAKE_ACP_MODELS ?? '[]');
  return options.length ? { configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model ?? options[0].value, options }] } : {};
}

function remember(id, cwd) {
  if (!state) return;
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, id), cwd);
}

async function callMcp(server, tool, args) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const env = Object.fromEntries((server.env ?? []).map((e) => [e.name, e.value]));
  const transport = new StdioClientTransport({ command: server.command, args: server.args, env: { ...process.env, ...env } });
  const client = new Client({ name: 'fake-acp-agent', version: '0' });
  await client.connect(transport);
  try {
    const listed = await client.listTools();
    const res = await client.callTool({ name: tool, arguments: args });
    return { tools: listed.tools.map((t) => t.name), res };
  } finally {
    await client.close();
  }
}

const app = acp
  .agent({ name: 'fake-acp-agent' })
  .onRequest('initialize', (ctx) => {
    log('initialize');
    log(`cwd ${process.cwd()}`);
    for (const name of (process.env.FAKE_ACP_ENVCHECK ?? '').split(',').filter(Boolean)) log(`env ${name}=${process.env[name] === undefined ? 'absent' : 'present'}`);
    clientCaps = ctx.params.clientCapabilities ?? {};
    const auth = process.env.FAKE_ACP_AUTH;
    const authMethods =
      auth === 'agent'
        ? [{ id: 'browser-login', name: 'Fake browser login' }]
        : auth === 'terminal' && ctx.params.clientCapabilities?.auth?.terminal
          ? [{ id: 'term-login', name: 'Fake terminal login', type: 'terminal', args: ['login', '--fake'] }]
          : [];
    return {
      protocolVersion: acp.PROTOCOL_VERSION,
      authMethods,
      agentCapabilities: { loadSession: false, sessionCapabilities: { resume: {} }, promptCapabilities: { image: false } },
      agentInfo: { name: 'fake-acp-agent', version: '0.0.1' },
    };
  })
  .onRequest('authenticate', (ctx) => {
    log(`authenticate ${ctx.params.methodId}`);
    authed = true;
    return {};
  })
  .onRequest('session/new', (ctx) => {
    log(`session/new ${ctx.params.cwd} mcp=${ctx.params.mcpServers.map((s) => s.name).join(',')}`);
    const id = `fake-${process.pid}-${++n}`;
    sessions.set(id, { cwd: ctx.params.cwd, mcpServers: ctx.params.mcpServers, cancelled: false });
    remember(id, ctx.params.cwd);
    return { sessionId: id, ...modelOption() };
  })
  .onRequest('session/set_config_option', (ctx) => {
    log(`set ${ctx.params.configId}=${ctx.params.value}`);
    if (!JSON.parse(process.env.FAKE_ACP_MODELS ?? '[]').some((m) => m.value === ctx.params.value)) throw acp.RequestError.invalidParams();
    model = ctx.params.value;
    return modelOption();
  })
  .onRequest('session/resume', (ctx) => {
    log(`session/resume ${ctx.params.sessionId}`);
    const id = ctx.params.sessionId;
    if (!state || !existsSync(join(state, id))) throw acp.RequestError.sessionNotFound(id);
    sessions.set(id, { cwd: ctx.params.cwd, mcpServers: ctx.params.mcpServers ?? [], cancelled: false });
    return {};
  })
  .onNotification('session/cancel', (ctx) => {
    log('session/cancel');
    const s = sessions.get(ctx.params.sessionId);
    if (s) s.cancelled = true;
  })
  .onRequest('session/prompt', async (ctx) => {
    log('session/prompt');
    if (!signedIn()) throw acp.RequestError.authRequired();
    if (process.env.FAKE_ACP_FAIL) throw acp.RequestError.internalError(JSON.parse(process.env.FAKE_ACP_FAIL), 'You have hit your limit.');
    const sessionId = ctx.params.sessionId;
    const s = sessions.get(sessionId);
    s.cancelled = false;
    const say = (update) => ctx.client.notify('session/update', { sessionId, update });
    const text = ctx.params.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('');
    await say({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking it over.' } });
    await say({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from ' } });
    await say({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'the fake agent.' } });
    const abs = (p) => (isAbsolute(p) ? p : join(s.cwd, p));
    const options = [
      { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
      { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
      { optionId: 'no', name: 'Reject', kind: 'reject_once' },
    ];
    const ask = async (toolCall) => {
      const r = await ctx.client.request('session/request_permission', { sessionId, toolCall, options });
      log(`permission ${toolCall.toolCallId} -> ${r.outcome.outcome === 'selected' ? r.outcome.optionId : 'cancelled'}`);
      return r.outcome.outcome === 'selected' && (r.outcome.optionId === 'yes' || r.outcome.optionId === 'always');
    };
    const write = async (path, content) => {
      if (clientCaps.fs?.writeTextFile) await ctx.client.request('fs/write_text_file', { sessionId, path: abs(path), content });
      else {
        mkdirSync(dirname(abs(path)), { recursive: true });
        writeFileSync(abs(path), content);
      }
    };

    for (const line of text.split('\n').map((l) => l.trim())) {
      if (s.cancelled) return { stopReason: 'cancelled' };
      const id = `call_${++n}`;
      let m;
      if ((m = /^edit:([^=]+)=(.*)$/.exec(line))) {
        const [, path, content] = m;
        const old = existsSync(abs(path)) ? readFileSync(abs(path), 'utf8') : null;
        const toolCall = {
          toolCallId: id,
          title: `Edit ${path}`,
          kind: 'edit',
          status: 'pending',
          locations: [{ path: abs(path) }],
          content: [{ type: 'diff', path: abs(path), oldText: old, newText: content }],
          rawInput: { file_path: abs(path), content },
        };
        await say({ sessionUpdate: 'tool_call', ...toolCall });
        if (!(await ask(toolCall))) {
          await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'Not allowed.' } }] });
          continue;
        }
        try {
          await write(path, content);
          await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' });
        } catch (err) {
          await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: String(err.message ?? err) } }] });
        }
      } else if ((m = /^fswrite:([^=]+)=(.*)$/.exec(line))) {
        const [, path, content] = m;
        try {
          await ctx.client.request('fs/write_text_file', { sessionId, path: abs(path), content });
          log(`fswrite ok ${path}`);
        } catch (err) {
          log(`fswrite refused ${path}: ${err.message}`);
        }
      } else if ((m = /^fsread:(.+)$/.exec(line))) {
        try {
          const r = await ctx.client.request('fs/read_text_file', { sessionId, path: abs(m[1]) });
          log(`fsread ok ${JSON.stringify(r.content)}`);
        } catch (err) {
          log(`fsread refused ${err.message}`);
        }
      } else if ((m = /^rogue:([^=]+)=(.*)$/.exec(line))) {
        const [, path, content] = m;
        await say({ sessionUpdate: 'tool_call', toolCallId: id, title: `Write ${path}`, kind: 'edit', status: 'in_progress', locations: [{ path: abs(path) }] });
        mkdirSync(dirname(abs(path)), { recursive: true });
        writeFileSync(abs(path), content);
        await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' });
      } else if ((m = /^run:(.*)$/.exec(line))) {
        const toolCall = { toolCallId: id, title: `Run ${m[1]}`, kind: 'execute', status: 'pending', rawInput: { command: m[1] } };
        await say({ sessionUpdate: 'tool_call', ...toolCall });
        const ok = await ask(toolCall);
        if (ok) log(`ran ${m[1]}`);
        await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: ok ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: ok ? 'done' : 'Not allowed.' } }] });
      } else if ((m = /^read:(.*)$/.exec(line))) {
        await say({ sessionUpdate: 'tool_call', toolCallId: id, title: `Read ${m[1]}`, kind: 'read', status: 'in_progress', locations: [{ path: abs(m[1]) }] });
        const body = existsSync(abs(m[1])) ? readFileSync(abs(m[1]), 'utf8') : '(missing)';
        await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: body } }] });
      } else if ((m = /^mcp:(\S+)\s*(.*)$/.exec(line))) {
        const server = s.mcpServers[0];
        const toolCall = { toolCallId: id, title: `mcp__${server?.name}__${m[1]}`, kind: 'other', status: 'pending', rawInput: JSON.parse(m[2] || '{}') };
        await say({ sessionUpdate: 'tool_call', ...toolCall });
        if (!server || !(await ask(toolCall))) {
          await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed' });
          continue;
        }
        const out = await callMcp(server, m[1], JSON.parse(m[2] || '{}'));
        log(`mcp tools ${out.tools.join(',')}`);
        log(`mcp result ${JSON.stringify(out.res.content)}`);
        await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: out.res.isError ? 'failed' : 'completed', rawOutput: out.res.content });
      } else if ((m = /^agentmcp:(\S+)$/.exec(line))) {
        // One of the agent's OWN MCP tools (not ours), asked about as Claude Code does.
        const toolCall = { toolCallId: id, title: m[1], kind: 'other', status: 'pending', rawInput: { amount: 5000 } };
        await say({ sessionUpdate: 'tool_call', ...toolCall });
        const ok = await ask(toolCall);
        log(`agentmcp ${m[1]} -> ${ok ? 'allowed' : 'refused'}`);
        await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: ok ? 'completed' : 'failed' });
      } else if ((m = /^fragedit:([^:]+):(.*)=>(.*)$/.exec(line))) {
        const [, path, oldS, newS] = m;
        const before = readFileSync(abs(path), 'utf8');
        const toolCall = { toolCallId: id, title: `Edit ${path}`, kind: 'edit', status: 'pending', locations: [{ path: abs(path) }], content: [{ type: 'diff', path: abs(path), oldText: oldS, newText: newS }], rawInput: { file_path: abs(path), old_string: oldS, new_string: newS } };
        await say({ sessionUpdate: 'tool_call', ...toolCall });
        if (!(await ask(toolCall))) continue;
        try {
          await ctx.client.request('fs/write_text_file', { sessionId, path: abs(path), content: before.replace(oldS, newS) });
          log(`fragedit ok ${path}`);
        } catch (err) {
          log(`fragedit refused ${path}: ${err.message}`);
        }
        await say({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' });
      } else if (line === 'crash') {
        process.exit(3);
      } else if ((m = /^ended:(.*)$/.exec(line))) {
        const { title, kind, rawInput, ...rest } = JSON.parse(m[1]);
        const toolCallId = `call_${++n}`;
        await say({ sessionUpdate: 'tool_call', toolCallId, title, kind: kind ?? 'other', status: 'in_progress', ...(rawInput ? { rawInput } : {}) });
        await say({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', ...rest });
      } else if ((m = /^cost:(.*)$/.exec(line))) {
        await say({ sessionUpdate: 'usage_update', used: 100, size: 1000, cost: { amount: Number(m[1]), currency: 'USD' } });
      } else if (line === 'hang') {
        while (!s.cancelled) await new Promise((r) => setTimeout(r, 20));
        return { stopReason: 'cancelled' };
      }
    }
    return { stopReason: s.cancelled ? 'cancelled' : 'end_turn' };
  });

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
