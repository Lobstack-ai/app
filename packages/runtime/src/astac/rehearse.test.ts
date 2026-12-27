import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent } from '@harness/core';
import { createAstacRuntime } from './engine.js';
import { keepProgram, loadState } from './folder.js';
import { install } from './language.js';
import { countPast, keepRun, pastRuns, type PastRun } from './pastRuns.js';
import { forAgent, forPerson, rehearse, split } from './rehearse.js';
import type { RunStart } from './runFile.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'astac-past-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const WRITER = (ask: string) => `agent Writer {\n  uses model, notify\n  fn main() { notify.tell(model.answer("${ask}", "")) }\n}`;
const past = (answer: string): PastRun => ({
  source: WRITER('Say hi'),
  day: '2026-12-26',
  time: '09:00',
  give: {},
  files: [],
  at: '2026-12-26T15:00:00.000Z',
  journal: [
    { do: 'model.answer', args: ['Say hi', ''], ok: true, value: answer },
    { do: 'notify.tell', args: [answer], ok: true, value: null },
  ],
});
const start = (at: string): RunStart => ({ v: 1, name: 'Writer', prompt: 'go', source: 's', day: 'd', time: 't', give: {}, files: [['.astac/notes/Writer/Writer.txt', 'mine'], ['.astac/notes/Other/Other.txt', 'theirs'], ['.astac/agents/Writer/v1.astc', 'x']], origin: { startedBy: 'Dana' }, at });

describe('trying a version', () => {
  it('asks the model only what the record can’t answer, and says so when it can’t be told', async () => {
    const asked: string[] = [];
    const model = async (q: string): Promise<string> => (asked.push(q), 'Hello');
    expect(await rehearse(WRITER('Say hi'), [past('Hello')], { model })).toMatchObject({ runs: 1, same: 1 });
    expect(asked).toEqual([]);
    expect(await rehearse(WRITER('Greet'), [past('Hello'), past('Hi')], { model })).toMatchObject({ same: 1, different: 1 });
    expect(asked).toEqual(['Greet', 'Greet']);
    expect(await rehearse(WRITER('Greet'), [past('Hello')])).toMatchObject({ unknown: 1 });
    expect(await rehearse(WRITER('Greet'), [past('Hello')], { model: async () => Promise.reject(new Error('no')) })).toMatchObject({ unknown: 1 });
    await expect(rehearse('agent X {', [past('Hello')])).rejects.toThrow();
  });

  it('holds the newest third back, and tells an agent nothing from the runs', async () => {
    const runs = Array.from({ length: 7 }, (_, i) => past(`word ${i}`));
    const { held, practice } = split(runs);
    expect([held.length, practice.length, held[0]]).toEqual([3, 4, runs[0]]);
    expect(split(runs.slice(0, 2)).held).toEqual([]);
    const r = await rehearse('agent Writer {\n  uses notify\n  fn main() { }\n}', practice);
    expect(forAgent(r)).toEqual({ ok: true, runs: 4, same: 0, better: 0, worse: 0, different: 4, unknown: 0, text: 'Tried on its last 4 runs: all of them would go differently.\n4 runs: says or saves something else' });
    expect(forPerson(r)).toContain('word 3');
  });
});

describe('keeping them', () => {
  it('keeps its own notes and nobody else’s, passes over what it can’t read, and never grows without end', () => {
    keepRun(dir, start('2026-12-26T15:00:00.000Z'), [], 'thr_1', 30);
    expect(pastRuns(dir, 'Writer')[0]!.files).toEqual([['.astac/notes/Writer/Writer.txt', 'mine']]);
    expect(JSON.stringify(pastRuns(dir, 'Writer'))).not.toContain('Dana');
    writeFileSync(join(dir, 'past', 'Writer', '20261227T000000000Z.thr_2.json'), '{"half');
    expect(pastRuns(dir, 'Writer')).toHaveLength(1);
    for (let i = 0; i < 210; i += 1) keepRun(dir, start(new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()), [], 'thr_3', null);
    expect(countPast(dir).Writer).toBe(200);
    expect(readdirSync(join(dir, 'past', 'Writer')).some((f) => f.endsWith('.tmp'))).toBe(false);
    expect(() => pastRuns(dir, '../..')).toThrow('unexpected name');
    keepRun(dir, start('2026-12-28T15:00:00.000Z'), [{ do: 'web.read', args: ['x'], ok: true, value: 'x'.repeat(4_000_001) }], 'thr_4', 30);
    expect(pastRuns(dir, 'Writer')[0]!.at).not.toContain('12-28');
  });

  it('an agent that works on others learns how a version did on the older runs, and only that', async () => {
    const put = (source: string): void => {
      const r = install({ source, files: loadState(dir), by: 'You', why: '', day: '2026-12-26', install: true });
      if (!r.ok) throw new Error(JSON.stringify(r.problems));
      keepProgram(dir, r.files);
    };
    put(WRITER('Say hi'));
    put(`agent Trainer {\n  uses workshop, notify\n  fn main() {\n    let r = workshop.rehearse("agent Writer \\{\\n  uses notify\\n  fn main() \\{ \\}\\n\\}", "Writer")\n    notify.tell("{r.runs} {r.different}\\n{r.text}")\n  }\n}`);
    const go = async (): Promise<string> => {
      const rt: AgentRuntime = createAstacRuntime({ base: () => rt });
      const s = await rt.startSession({ threadId: 'thr_1', botId: 'bot_1', systemPrompt: '', model: 'astac:Trainer', localTools: [], mcpServers: [], astac: { dir, timeZone: () => 'UTC', model: () => 'x' } });
      let text = '';
      s.on((e: RuntimeEvent) => e.type === 'message' && (text = e.text));
      await s.send('go');
      await rt.stop();
      return text;
    };
    expect(await go()).toContain('No runs of Writer are kept');
    for (let i = 0; i < 4; i += 1) keepRun(dir, { ...start(`2026-12-2${i}T15:00:00.000Z`), source: WRITER('Say hi') }, past(`secret ${i}`).journal, 'thr_1', 30);
    const said = await go();
    expect(said).toContain('2 2\nTried on its last 2 runs');
    expect(said).not.toContain('secret');
  });
});
