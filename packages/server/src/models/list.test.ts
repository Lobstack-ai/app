import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { everyday, ModelsList, readModelsDev, shortNote, worthShowing } from './list.js';

const dir = mkdtempSync(join(tmpdir(), 'models-list-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const row = (id: string, name: string, released: string, out: number | undefined, over: Record<string, unknown> = {}) => ({ id, name, release_date: released, tool_call: true, modalities: { output: ['text'] }, cost: out === undefined ? undefined : { input: out / 5, output: out }, limit: { context: 1_000_000 }, description: `Claude model for ${id}`, ...over });
const dev = (rows: ReturnType<typeof row>[]) => ({ anthropic: { name: 'Anthropic', models: Object.fromEntries(rows.map((r) => [r.id, r])) } });
const ROWS = [
  row('claude-opus-5-6', 'Claude Opus 5.6', '2026-12-21', 20),
  row('claude-opus-5-5', 'Claude Opus 5.5', '2026-09-22', 20),
  row('claude-sonnet-5-6', 'Claude Sonnet 5.6', '2026-12-21', 10),
  row('claude-haiku-5-5', 'Claude Haiku 5.5', '2026-10-07', 0.5),
  row('claude-haiku-5-5-latest', 'Claude Haiku 5.5 (latest)', '2026-10-07', 0.5),
  row('claude-old-4', 'Claude Old 4', '2025-01-01', 75),
  row('claude-gone-5', 'Claude Gone 5', '2026-12-01', 1, { status: 'deprecated' }),
  row('claude-picture-5', 'Claude Picture 5', '2026-12-01', 1, { modalities: { output: ['image'] } }),
  row('claude-new-6', 'Claude New 6', '2026-12-24', undefined, { status: 'beta' }),
];
const now = Date.parse('2026-12-26');

describe('the list of models', () => {
  it('keeps what agents can work with, and no price nobody published', () => {
    const l = readModelsDev(dev(ROWS), 'x')!.makers.anthropic!;
    expect(l.models.map((m) => m.id)).not.toContain('claude-gone-5');
    expect(l.models.map((m) => m.id)).not.toContain('claude-picture-5');
    expect(l.models.find((m) => m.id === 'claude-new-6')).toMatchObject({ inUsd: null, outUsd: null, beta: true });
    expect(readModelsDev('nope', 'x')).toBeNull();
    expect(readModelsDev({}, 'x')).toBeNull();
  });

  it('shows the newest of each line, dearest first, and starts agents on the everyday one', () => {
    const shown = worthShowing(readModelsDev(dev(ROWS), 'x')!.makers.anthropic!.models, now);
    expect(shown.map((m) => m.id)).toEqual(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-new-6']);
    expect(everyday(shown)?.id).toBe('claude-sonnet-5-6');
  });

  it('shortens a maker’s line without rewriting it', () => {
    expect(shortNote('Claude model for demanding reasoning and long-horizon agentic work')).toBe('Demanding reasoning and long-horizon agentic work');
    expect(shortNote('')).toBe('');
  });

  it('works before it was ever online, keeps what it read, and stays off the network when told to', async () => {
    const file = join(dir, 'list.json');
    let asked = 0;
    let online = false;
    const opts = { file, online: () => online, now: () => now, fetchImpl: (async () => (asked++, Response.json(dev(ROWS)))) as unknown as typeof fetch };
    const l = new ModelsList(opts);
    expect(l.current.at).toBeNull();
    expect(l.maker('anthropic')!.models.length).toBeGreaterThan(2);
    expect(await l.refresh()).toBe(false);
    expect(asked).toBe(0);
    online = true;
    expect(await l.refresh()).toBe(true);
    expect(new ModelsList(opts).find('anthropic', 'claude-opus-5.6')?.name).toBe('Claude Opus 5.6');
    expect(l.stale).toBe(false);
  });

  it('a list that can’t be read leaves the last one', async () => {
    const l = new ModelsList({ file: null, fetchImpl: (async () => new Response('no', { status: 500 })) as unknown as typeof fetch });
    const before = l.current;
    expect(await l.refresh()).toBe(false);
    expect(l.current).toBe(before);
  });
});
