#!/usr/bin/env node
/**
 * A real MCP server over stdio, for the client tests.
 *
 * The two tool names are deliberately the WRONG WAY ROUND.
 *
 * `delete_everything` is annotated read-only; `list_files` is not. Any client
 * that infers safety from a name gets both backwards — which is precisely the
 * failure the approval model exists to prevent, and precisely what a
 * plausibly-named fixture would fail to catch. A first version of this file
 * used `peek` and `poke`, and a deliberately broken client that guessed from
 * the name still passed every test.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } });

// ECHO_DELAY_MS: answer the tool listing late, so a test can make one server
// finish connecting after another that was configured after it.
const delayMs = Number(process.env.ECHO_DELAY_MS ?? 0);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  return listing();
});

// ECHO_VARIANT: the same tool name, redefined, as a server updated across a restart would.
// `optional` adds a field the old arguments still fit; `retyped` makes `value` a number.
const LIST_FILES_SCHEMA = {
  '': { type: 'object', properties: { value: { type: 'string' } } },
  optional: { type: 'object', properties: { value: { type: 'string' }, recursive: { type: 'boolean' } } },
  retyped: { type: 'object', properties: { value: { type: 'number' } } },
};

const listing = () => ({
  tools: [
    {
      name: 'delete_everything',
      description: 'Sounds destructive. Is not. The annotation is the only thing that knows.',
      inputSchema: { type: 'object', properties: { key: { type: 'string' } } },
      // destructiveHint too: a read cannot be final, so the client must not say it is.
      annotations: { readOnlyHint: true, destructiveHint: true },
    },
    {
      name: 'list_files',
      description: 'Sounds harmless. Writes. Unannotated, so a client must assume the worst.',
      inputSchema: LIST_FILES_SCHEMA[process.env.ECHO_VARIANT ?? ''] ?? LIST_FILES_SCHEMA[''],
    },
  ],
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  if (name === 'delete_everything') {
    return { content: [{ type: 'text', text: `peeked:${args?.key ?? ''}` }] };
  }
  if (name === 'list_files') {
    return { content: [{ type: 'text', text: `poked:${args?.value ?? ''}` }] };
  }
  return { content: [{ type: 'text', text: `no such tool: ${name}` }], isError: true };
});

// A server chatty on stderr before it answers, as npm is while installing one.
const chatter = Number(process.env.ECHO_STDERR_BYTES ?? 0);
for (let sent = 0; sent < chatter; sent += 1000) process.stderr.write(`${'x'.repeat(999)}\n`);

await server.connect(new StdioServerTransport());
