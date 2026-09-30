#!/usr/bin/env node
/**
 * A real MCP server whose tools are written the ways real connectors write
 * them and providers reject. See toolSchema.ts.
 *
 * `generate_video` is the Higgsfield shape: "one of these inputs" at the top
 * level, which Anthropic refuses for the WHOLE request (2026-09-30). The rest
 * are the other shapes seen in the wild: allOf, no schema at all, a nullable
 * top-level type, a JSON Schema $schema line, dotted and over-long names, and
 * two names that only differ in a character providers do not allow.
 *
 * The list comes in two pages, and one entry on the second has no name at all.
 *
 * Every call answers with the tool's ORIGINAL name, so a test can prove the
 * shortened wire name still reaches the right tool.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const LONG = 'create_a_very_long_tool_name_that_some_vendors_really_do_ship_to_production_v2';

const tools = [
  {
    name: 'generate_video',
    description: 'Make a video from a prompt or from an image.',
    inputSchema: {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: { duration: { type: 'number' } },
      anyOf: [
        { title: 'From text', properties: { prompt: { type: 'string' } }, required: ['prompt'] },
        {
          title: 'From an image',
          properties: { image_url: { type: 'string' }, prompt: { type: 'string' } },
          required: ['image_url'],
        },
      ],
    },
  },
  {
    name: 'merge_settings',
    description: 'allOf at the top.',
    inputSchema: {
      allOf: [
        { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
        { type: 'object', properties: { b: { type: 'number' } }, required: ['b'] },
      ],
    },
  },
  { name: 'ping', description: 'No schema to speak of.', inputSchema: {} },
  { name: 'nullable', description: 'Nullable top level.', inputSchema: { type: ['object', 'null'], properties: { x: { type: 'string' } } } },
  { name: 'media.upload', description: 'A dotted name.', inputSchema: { type: 'object', properties: {} } },
  { name: 'media_upload', description: 'Clashes with the dotted name once cleaned.', inputSchema: { type: 'object', properties: {} } },
  { name: LONG, description: 'Over 64 characters once namespaced.', inputSchema: { type: 'object', properties: {} } },
  { description: 'No name: skipped, and the other tools still load.', inputSchema: { type: 'object' } },
];

const server = new Server({ name: 'awkward', version: '1.0.0' }, { capabilities: { tools: {} } });
// Two pages, the way servers with many tools answer: a client that reads one
// page sees four tools, not seven.
server.setRequestHandler(ListToolsRequestSchema, async (req) =>
  req.params?.cursor === 'page2' ? { tools: tools.slice(4) } : { tools: tools.slice(0, 4), nextCursor: 'page2' },
);
server.setRequestHandler(CallToolRequestSchema, async (req) => ({
  content: [{ type: 'text', text: `ran:${req.params.name}:${JSON.stringify(req.params.arguments ?? {})}` }],
}));
await server.connect(new StdioServerTransport());
