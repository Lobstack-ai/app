import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent } from '@harness/core';
import { createAcpRuntime } from './acp.js';
import { madeByAgent } from './acpMade.js';

/**
 * A picture an outside agent's own program made is a file for the person; one
 * the agent only looked at is not. Codex's shapes are read from codex-acp
 * 2.9.0. Grok Build's have not been seen over ACP with a real account.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const SMALL = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(16, 1)]);

let dir: string;
let codex: string;
let grok: string;
let env: Record<string, string>;
let runtimes: AgentRuntime[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acp-made-'));
  codex = join(dir, 'codex');
  grok = join(dir, 'grok');
  env = { HOME: dir, CODEX_HOME: codex, GROK_HOME: grok };
  runtimes = [];
  for (const d of [join(codex, 'generated_images', 't1'), join(grok, 'sessions', 's 1'), join(dir, 'work')]) mkdirSync(d, { recursive: true });
});
afterEach(async () => {
  await Promise.all(runtimes.map((r) => r.stop()));
  rmSync(dir, { recursive: true, force: true });
});

const saved = (...at: string[]): string => {
  const path = join(...at);
  writeFileSync(path, PNG);
  return path;
};
const image = (data: Buffer, uri?: string) => ({ type: 'content' as const, content: { type: 'image' as const, mimeType: 'image/png', data: data.toString('base64'), ...(uri ? { uri } : {}) } });
const bytes = (m: ReturnType<typeof madeByAgent>): string[] => (m?.files ?? []).map((f) => Buffer.from(f.data).toString('hex'));
const HEX = PNG.toString('hex');

describe('what Codex made', () => {
  it('is the file it saved, before what came with the message', () => {
    const uri = saved(codex, 'generated_images', 't1', 'c1.png');
    for (const at of [uri, pathToFileURL(uri).toString()]) {
      const made = madeByAgent('codex', { title: 'Image generation', content: [image(SMALL, at)], rawOutput: { revisedPrompt: 'A cat, at dusk' } }, env);
      expect(bytes(made)).toEqual([HEX]);
      expect(made!.prompt).toBe('A cat, at dusk');
    }
    expect(bytes(madeByAgent('codex', { title: 'Image generation', content: [], rawOutput: { savedPath: uri } }, env))).toEqual([HEX]);
  });

  it('is what came with the message when the path is anywhere else, which is never read', () => {
    const elsewhere = saved(dir, 'private.png');
    writeFileSync(join(codex, 'auth.json'), '{"token":"x"}');
    symlinkSync(elsewhere, join(codex, 'generated_images', 't1', 'link.png'));
    for (const at of [elsewhere, join(codex, 'auth.json'), join(codex, 'generated_images', '..', 'auth.json'), join(codex, 'generated_images', 't1', 'link.png'), 'https://example.com/a.png', join(codex, 'generated_images', 'gone.png')]) {
      expect(bytes(madeByAgent('codex', { title: 'Image generation', content: [image(SMALL, at)] }, env)), at).toEqual([SMALL.toString('hex')]);
    }
  });

  it('is not a screenshot it took or a file it opened', () => {
    expect(madeByAgent('codex', { title: 'browser_screenshot', content: [image(PNG)] }, env)).toBeNull();
    expect(madeByAgent('codex', { title: 'View image', content: [image(PNG, saved(dir, 'work', 'page.png'))] }, env)).toBeNull();
    expect(madeByAgent('claude-code', { title: 'Image generation', content: [image(PNG)] }, env)).toBeNull();
  });
});

describe('what Grok Build made', () => {
  const answer = (text: string) => [{ type: 'content' as const, content: { type: 'text' as const, text } }];
  it('is the file its answer names, in its own folder', () => {
    const at = saved(grok, 'sessions', 's 1', 'out.png');
    const plain = saved(grok, 'sessions', 'out2.png');
    expect(bytes(madeByAgent('grok-build', { title: 'image_gen', content: answer(at), rawInput: { prompt: 'A cat' } }, env))).toEqual([HEX]);
    expect(bytes(madeByAgent('grok-build', { title: 'image_edit', content: answer(`Saved to ${plain}.`) }, env))).toEqual([HEX]);
    expect(bytes(madeByAgent('grok-build', { name: 'image_to_video', title: 'Video', content: [], rawOutput: { path: plain } }, env))).toEqual([HEX]);
  });
  it('is nothing read from outside it, and nothing from its other tools', () => {
    const outside = saved(dir, 'private.png');
    const inside = saved(grok, 'sessions', 'out2.png');
    expect(madeByAgent('grok-build', { title: 'image_gen', content: answer(outside) }, env)).toBeNull();
    expect(madeByAgent('grok-build', { title: 'read_file', content: answer(inside) }, env)).toBeNull();
  });
});

describe('through a session', () => {
  async function turn(id: string, call: Record<string, unknown>): Promise<RuntimeEvent[]> {
    const r = createAcpRuntime({ agents: () => [{ id, name: 'Codex', command: process.execPath, args: [FAKE], env }] });
    runtimes.push(r);
    const s = await r.startSession({ threadId: 't', botId: 'b', systemPrompt: 'You are Ops.', model: `acp:${id}`, mcpServers: [], localTools: [], workingDirectory: join(dir, 'work') });
    const events: RuntimeEvent[] = [];
    s.on((e) => void events.push(e));
    await s.send(`ended:${JSON.stringify(call)}`);
    return events;
  }
  const pictures = (events: RuntimeEvent[]) => events.flatMap((e) => (e.type === 'tool_image' ? [e] : []));
  const said = (events: RuntimeEvent[]): string => String((events.find((e) => e.type === 'tool_end') as { result?: unknown } | undefined)?.result);

  it('it goes to the daemon as bytes, and the record doesn’t hold it as text', async () => {
    const uri = saved(codex, 'generated_images', 't1', 'c1.png');
    const events = await turn('codex', { title: 'Image generation', rawInput: { prompt: 'A cat' }, content: [image(SMALL, uri)], rawOutput: { status: 'completed', result: SMALL.toString('base64'), savedPath: uri } });
    expect(pictures(events)).toMatchObject([{ server: 'acp:codex', tool: 'Image generation', made: { prompt: 'A cat' } }]);
    expect(Buffer.from(pictures(events)[0]!.data).equals(PNG)).toBe(true);
    expect(said(events)).toContain('Made a file for the conversation.');
    expect(said(events)).not.toContain(SMALL.toString('base64'));
  }, 20_000);

  it('a picture it only looked at stays “(image)”', async () => {
    const events = await turn('codex', { title: 'browser_screenshot', content: [image(PNG)] });
    expect(pictures(events)).toEqual([]);
    expect(said(events)).toContain('(image)');
  }, 20_000);
});
