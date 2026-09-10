import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { McpPool, NS, flattenToolResult, splitWireName } from './mcp.js';
import type { McpServerSpec } from '@harness/core';

/**
 * These spawn a real MCP server over stdio and speak the real protocol to it.
 *
 * A mocked client would prove that our code calls our code. The failures worth
 * catching here are all at the boundary — an annotation misread, a namespace
 * collision, a content block silently dropped — so the boundary is real.
 */

const SERVER = fileURLToPath(new URL('./__fixtures__/echo-mcp-server.mjs', import.meta.url));

function stdioSpec(name: string, extra: Partial<McpServerSpec> = {}): McpServerSpec {
  return { name, transport: 'stdio', command: process.execPath, args: [SERVER], ...extra };
}

const pools: McpPool[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
});

async function connect(specs: McpServerSpec[]): Promise<McpPool> {
  const pool = await McpPool.connect(specs);
  pools.push(pool);
  return pool;
}

describe('the MCP client', () => {
  it('connects over stdio and lists the server tools', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const names = pool.tools().map((t) => t.tool).sort();
    expect(names).toEqual(['delete_everything', 'list_files']);
    expect(pool.status()).toEqual([{ name: 'echo', connected: true, toolCount: 2 }]);
  });

  it('takes read-only from the annotation, not the name', async () => {
    // The names are the wrong way round on purpose. `delete_everything` is
    // annotated read-only and `list_files` is not, so a client that guesses
    // from the name gets BOTH backwards — and would wave through a write while
    // interrupting the user for a read.
    const pool = await connect([stdioSpec('echo')]);
    const safeSoundingWrite = pool.tools().find((t) => t.tool === 'list_files');
    const scarySoundingRead = pool.tools().find((t) => t.tool === 'delete_everything');
    expect(scarySoundingRead?.readOnly).toBe(true);
    expect(safeSoundingWrite?.readOnly).toBe(false);
  });

  it('calls a tool and flattens the result to text', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const res = await pool.call(`echo${NS}delete_everything`, { key: 'colour' });
    expect(res).toEqual({ ok: true, text: 'peeked:colour' });
  });

  it('namespaces two servers that expose the same tool', async () => {
    // Both fixtures expose `list_files`. Without namespacing one server's call would
    // silently route to the other — a data leak between two connectors holding
    // different credentials.
    const pool = await connect([stdioSpec('alpha'), stdioSpec('beta')]);
    const wireNames = pool.tools().map((t) => t.wireName).sort();
    expect(wireNames).toEqual([
      `alpha${NS}delete_everything`,
      `alpha${NS}list_files`,
      `beta${NS}delete_everything`,
      `beta${NS}list_files`,
    ]);
    expect(pool.find(`alpha${NS}list_files`)?.server).toBe('alpha');
    expect(pool.find(`beta${NS}list_files`)?.server).toBe('beta');
  });

  it('honours a tool allow-list', async () => {
    const pool = await connect([stdioSpec('echo', { tools: ['list_files'] })]);
    expect(pool.tools().map((t) => t.tool)).toEqual(['list_files']);
  });

  it('reports a server that will not start without failing the others', async () => {
    const pool = await connect([
      stdioSpec('good'),
      { name: 'broken', transport: 'stdio', command: 'definitely-not-a-real-binary-xyz' },
    ]);
    const status = pool.status();
    expect(status.find((s) => s.name === 'good')?.connected).toBe(true);
    const broken = status.find((s) => s.name === 'broken');
    expect(broken?.connected).toBe(false);
    expect(broken?.error).toBeTruthy();
    // The healthy server's tools are still there. A dead connector degrades a
    // workspace; it does not empty it.
    expect(pool.tools()).toHaveLength(2);
  });

  it('returns an error as text rather than throwing', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const res = await pool.call(`echo${NS}nope`, {});
    expect(res.ok).toBe(false);
    expect(res.text).toContain('no connector tool');
  });

  it('closes every child process', async () => {
    const pool = await McpPool.connect([stdioSpec('echo')]);
    expect(pool.tools()).toHaveLength(2);
    await pool.close();
    expect(pool.tools()).toHaveLength(0);
    const res = await pool.call(`echo${NS}delete_everything`, {});
    expect(res.ok).toBe(false);
  });
});

describe('wire names', () => {
  it('splits on the first separator only', () => {
    // A vendor tool name frequently contains one underscore already, which is
    // why the separator is two and why the split is not greedy.
    expect(splitWireName(`github${NS}create_pull_request`)).toEqual({
      server: 'github',
      tool: 'create_pull_request',
    });
  });

  it('rejects a name with no server', () => {
    expect(splitWireName('bare_tool')).toBeNull();
    expect(splitWireName(`${NS}leading`)).toBeNull();
  });
});

describe('flattening a tool result', () => {
  it('joins text blocks', () => {
    expect(flattenToolResult({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] })).toBe('a\nb');
  });

  it('names non-text blocks instead of dropping them', () => {
    // A model told "[image image/png]" can say it received an image. A model
    // handed `{}` will confidently describe one that was never there.
    expect(flattenToolResult({ content: [{ type: 'image', mimeType: 'image/png' }] })).toBe('[image image/png]');
    expect(flattenToolResult({ content: [{ type: 'resource_link', uri: 'file:///x' }] })).toBe('[resource file:///x]');
  });

  it('marks an error result as one', () => {
    expect(flattenToolResult({ content: [{ type: 'text', text: 'nope' }], isError: true })).toBe('Error: nope');
  });

  it('prefers structured content when there are no blocks', () => {
    expect(flattenToolResult({ structuredContent: { rows: 2 } })).toBe('{"rows":2}');
  });
});
