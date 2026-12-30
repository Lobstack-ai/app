#!/usr/bin/env node
/**
 * The apps a program reaches in the test kit, as one connector over real
 * stdio: email, the browser and Linear. Each call is handed to whoever
 * started it (host.ts) and waits for the kit's answer.
 */
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { TOOLS } from './tools.mjs';

const back = createConnection(Number(process.env.KIT_PORT), '127.0.0.1');
back.on('close', () => process.exit(0));
back.on('error', () => process.exit(0));
const lines = createInterface({ input: back })[Symbol.asyncIterator]();
const server = new Server({ name: 'kit', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  back.write(`${JSON.stringify({ tool: params.name, args: params.arguments ?? {} })}\n`);
  return JSON.parse((await lines.next()).value);
});
await server.connect(new StdioServerTransport());
