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
import { appendFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const logArg = process.argv.find((a) => a.startsWith('--log='));
const logFile = logArg ? logArg.slice('--log='.length) : null;
const log = (entry) => {
  if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
};

const READ = { readOnlyHint: true };
const str = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });

const tools = [
  { name: 'lookup', description: 'Look a customer up by name.', inputSchema: str({ q: { type: 'string' } }, ['q']), annotations: READ },
  {
    name: 'send_email',
    description: 'Send an email.',
    inputSchema: str({ to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } }, ['to', 'subject']),
  },
  { name: 'flaky', description: 'Answers with an error result.', inputSchema: str({}), annotations: READ },
  { name: 'throws', description: 'Its handler throws.', inputSchema: str({}), annotations: READ },
  { name: 'hang', description: 'Never answers.', inputSchema: str({}), annotations: READ },
  { name: 'crash', description: 'The process dies mid-call.', inputSchema: str({}), annotations: READ },
  { name: 'huge', description: 'A very large result.', inputSchema: str({ bytes: { type: 'number' } }), annotations: READ },
  { name: 'binary', description: 'NUL bytes, control characters, lone surrogates.', inputSchema: str({}), annotations: READ },
  { name: 'nested', description: 'A deeply nested result.', inputSchema: str({ depth: { type: 'number' } }), annotations: READ },
  { name: 'wrong_type', description: 'A result of the wrong shape.', inputSchema: str({}), annotations: READ },
  { name: 'empty', description: 'An empty result.', inputSchema: str({}), annotations: READ },
  { name: 'not_json', description: 'Writes a line that is not JSON-RPC, then answers.', inputSchema: str({}), annotations: READ },
];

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
