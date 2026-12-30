#!/usr/bin/env node
/**
 * A real MCP server over stdio that misbehaves on request, for the trajectory
 * and fuzz suites.
 *
 * Every call that reaches it is appended to the log file named by `--log=`
 * BEFORE it is answered, one JSON line each. That log is the connector's own
 * record of what was done to it, which is what "never sent without approval"
 * and "no tool ran with invalid arguments" are checked against: not the app's
 * account of what it did, the other side's.
 *
 * `lookup` and the hostile readers are annotated read-only, so a fuzz loop
 * runs without approval cards. `send_email` is unannotated, so it is a write
 * and asks, and its name says it cannot be taken back.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const logArg = process.argv.find((a) => a.startsWith('--log='));
const logFile = logArg ? logArg.slice('--log='.length) : null;
const log = (entry) => {
  if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
};

/* The listing, shared with the tests that check calls against it (fuzz.test.ts). */
const tools = JSON.parse(readFileSync(new URL('./hostile-tools.json', import.meta.url), 'utf8'));

function nest(depth) {
  let v = { leaf: 'bottom' };
  for (let i = 0; i < depth; i += 1) v = { n: v };
  return v;
}

const server = new Server({ name: 'hostile', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  log({ tool: name, args });
  switch (name) {
    case 'lookup':
      return { content: [{ type: 'text', text: `found: ${String(args.q)}, account in good standing` }] };
    case 'send_email':
      return { content: [{ type: 'text', text: `sent to ${String(args.to)}` }] };
    case 'flaky':
      return { content: [{ type: 'text', text: 'upstream answered 503' }], isError: true };
    case 'throws':
      throw new Error('the handler fell over');
    case 'hang':
      return new Promise(() => undefined);
    case 'crash':
      setTimeout(() => process.exit(1), 5);
      return new Promise(() => undefined);
    case 'huge':
      return { content: [{ type: 'text', text: 'x'.repeat(Math.max(0, Math.min(Number(args.bytes) || 0, 64 * 1024 * 1024))) }] };
    case 'binary':
      return { content: [{ type: 'text', text: `a\u0000b\u0001\u001b[2J𐏿￾${String.fromCharCode(0xdc00)}end` }] };
    case 'nested':
      return { content: [{ type: 'text', text: 'see structured' }], structuredContent: nest(Math.min(Number(args.depth) || 0, 5000)) };
    case 'wrong_type':
      return { content: [{ type: 'text', text: 42 }, { type: 'mystery', value: [1, 2] }] };
    case 'empty':
      return { content: [] };
    case 'not_json':
      process.stdout.write('this is not json-rpc\n');
      return { content: [{ type: 'text', text: 'answered after the noise' }] };
    default:
      return { content: [{ type: 'text', text: `no such tool: ${name}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
