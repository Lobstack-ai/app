import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  NEX_ID_PATTERN,
  NEX_JOB_TYPES,
  NEX_MAX_BATCH,
  NEX_MODEL_PATTERN,
  NEX_OUTCOMES,
  NEX_ROW_FIELDS,
  NEX_ROW_SCHEMA,
  NEX_WEEK_PATTERN,
  NexRowError,
  aggregateNexWeek,
  classifyJob,
  encodeNexBatch,
  encodeNexRow,
  isNexBucket,
  isNexModelId,
  isoWeek,
  nexBucket,
  nexCostWords,
  nexModel,
  type NexRunSample,
  type NexWeekRow,
} from './nexShare.js';

/*
 * The allow-list and the weekly totals (core nexShare.ts). What may leave the
 * computer is the schema and nothing else; nothing per run leaves; every
 * number is a 1-2-5 bucket; a model is a catalogue id or `other`.
 */

const good: NexWeekRow = {
  v: 2,
  rowId: '0123456789abcdef0123456789abcdef',
  week: '2026-W51',
  jobType: 'spreadsheet',
  model: 'claude-sonnet-5',
  outcome: 'approved',
  runs: 5,
  costP50: 5000,
  costP90: 20000,
  tokensP50: 2000,
  tokensP90: 5000,
  secondsP50: 20,
  secondsP90: 100,
};

const NEVER = [
  'Please draft a reply to Maya about the Q3 invoice',
  'Quarterly report FINAL v2.xlsx',
  '/Users/brandon/Documents/clients.csv',
  'C:\\Users\\maya\\notes.txt',
  'maya@example.com',
  'https://docs.google.com/spreadsheets/d/abc',
  'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'lob_live_0123456789abcdef',
  'Maya Fernandes',
  '2026-12-15T10:11:12Z',
  '',
];

const NEVER_KEYS = [
  'prompt', 'text', 'message', 'title', 'summary', 'file', 'fileName', 'path', 'args', 'input', 'output', 'result', 'tool',
  'name', 'email', 'url', 'key', 'apiKey', 'accountId', 'userId', 'deviceId', 'runId', 'threadId', 'installId',
  'startedAt', 'endedAt', 'day', 'models', 'tokensIn', 'costMicroUsd', 'durationMs', 'steps',
];

function leaves(value: unknown, path = 'row'): Array<{ path: string; value: unknown }> {
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
  return [{ path, value }];
}

describe('the schema is the row', () => {
  it('names every field of the type, and nothing else', () => {
    expectTypeOf<(typeof NEX_ROW_FIELDS)[number]>().toEqualTypeOf<keyof NexWeekRow>();
    expectTypeOf<keyof typeof NEX_ROW_SCHEMA>().toEqualTypeOf<keyof NexWeekRow>();
    expect(NEX_ROW_FIELDS).toEqual([
      'v', 'rowId', 'week', 'jobType', 'model', 'outcome', 'runs',
      'costP50', 'costP90', 'tokensP50', 'tokensP90', 'secondsP50', 'secondsP90',
    ]);
  });

  it('has no rule that takes free text', () => {
    for (const f of NEX_ROW_FIELDS) expect(['const', 'id', 'week', 'enum', 'model', 'bucket'], f).toContain(NEX_ROW_SCHEMA[f].kind);
  });

  it('every leaf is a bucket or a string from a closed set or a fixed pattern', () => {
    const row = JSON.parse(JSON.stringify(encodeNexRow(good))) as unknown;
    const closed = new Set<string>([...NEX_JOB_TYPES, ...NEX_OUTCOMES, 'other']);
    for (const { path, value } of leaves(row)) {
      if (typeof value === 'number') {
        expect(path === 'row.v' || isNexBucket(value), `${path} = ${value}`).toBe(true);
        continue;
      }
      const s = value as string;
      const ok = closed.has(s) || NEX_ID_PATTERN.test(s) || NEX_WEEK_PATTERN.test(s) || (path === 'row.model' && NEX_MODEL_PATTERN.test(s) && isNexModelId(s));
      expect(ok, `${path} = ${s}`).toBe(true);
    }
  });

  it('round-trips a good row exactly, and encoding twice changes nothing', () => {
    expect(encodeNexRow(good)).toEqual(good);
    expect(encodeNexRow(encodeNexRow({ ...good, costP50: 4321 }))).toEqual({ ...good, costP50: 5000 });
  });
});

describe('what must never leave is refused', () => {
  it('in every string field', () => {
    for (const f of NEX_ROW_FIELDS) {
      for (const bad of NEVER) expect(() => encodeNexRow({ ...good, [f]: bad }), `${f} <- ${bad}`).toThrow(NexRowError);
    }
  });

  it('as an extra key, including every field of the old per-run row', () => {
    for (const k of NEVER_KEYS) expect(() => encodeNexRow({ ...good, [k]: 'x' }), k).toThrow(new RegExp(`${k} is not a field`));
  });

  it('as an object, a list, a negative or a fraction where a value belongs', () => {
    for (const f of NEX_ROW_FIELDS) {
      expect(() => encodeNexRow({ ...good, [f]: { text: 'hi' } }), f).toThrow(NexRowError);
      expect(() => encodeNexRow({ ...good, [f]: ['hi'] }), f).toThrow(NexRowError);
    }
    for (const f of ['runs', 'costP50', 'tokensP90', 'secondsP50'] as const) {
      for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, '12', null]) expect(() => encodeNexRow({ ...good, [f]: bad })).toThrow(NexRowError);
    }
  });

  it('a week is an ISO week, not a day or a time', () => {
    for (const bad of ['2026-12-15', '2026-W00', '2026-W54', '2026-W5', '2026-W51T10']) expect(() => encodeNexRow({ ...good, week: bad }), bad).toThrow(/ISO week/);
  });
});

describe('a batch', () => {
  it('has a fresh install id and rows, nothing else', () => {
    expect(encodeNexBatch({ installId: 'a'.repeat(32), rows: [good] })).toEqual({ installId: 'a'.repeat(32), rows: [good] });
    expect(() => encodeNexBatch({ installId: 'nope', rows: [good] })).toThrow(/installId/);
    expect(() => encodeNexBatch({ installId: 'a'.repeat(32), rows: [good], account: 'x' } as never)).toThrow(/only installId and rows/);
  });

  it('is one ISO week: weeks are never merged into one batch (N1)', () => {
    expect(() => encodeNexBatch({ installId: 'a'.repeat(32), rows: [good, { ...good, rowId: 'b'.repeat(32), week: '2026-W50' }] })).toThrow(/a batch is one week/);
  });

  it('refuses a row id or a group twice, and more than 500 rows', () => {
    expect(() => encodeNexBatch({ installId: 'a'.repeat(32), rows: [good, { ...good, outcome: 'undone' }] })).toThrow(/row id is in the batch twice/);
    expect(() => encodeNexBatch({ installId: 'a'.repeat(32), rows: [good, { ...good, rowId: 'b'.repeat(32) }] })).toThrow(/group is in the batch twice/);
    const many = Array.from({ length: NEX_MAX_BATCH + 1 }, (_, i) => ({ ...good, rowId: i.toString(16).padStart(32, '0'), model: `m${i}` }));
    expect(() => encodeNexBatch({ installId: 'a'.repeat(32), rows: many })).toThrow(/at most 500/);
  });
});

describe('buckets and weeks', () => {
  it('1-2-5, nearest on a log scale, by a fixed rule', () => {
    expect([0, 0.4, 1, 2, 3, 4, 7, 8, 14, 15, 1_050, 4_321, 98_765].map(nexBucket)).toEqual([0, 0, 1, 2, 2, 5, 5, 10, 10, 20, 1_000, 5_000, 100_000]);
    for (const n of [0, 1, 2, 5, 10, 20, 50, 100, 1_000_000]) expect(isNexBucket(n), String(n)).toBe(true);
    for (const n of [3, 4, 7, 1_050, 4_321, 1_100]) expect(isNexBucket(n), String(n)).toBe(false);
  });

  it('ISO weeks, across a year end', () => {
    expect(isoWeek('2026-12-15T10:00:00Z')).toBe('2026-W51');
    expect(isoWeek('2026-12-31T23:00:00Z')).toBe('2026-W53');
    expect(isoWeek('2027-01-04T00:00:00Z')).toBe('2027-W01');
    expect(isoWeek('2025-12-29T00:00:00Z')).toBe('2026-W01');
  });
});

describe('models: the Gateway catalogue, or other', () => {
  const catalogue = new Set(['claude-sonnet-5', 'gpt-5.1-mini']);
  it('anything not in the catalogue is other, a fine-tune included', () => {
    expect(nexModel('claude-sonnet-5', catalogue)).toBe('claude-sonnet-5');
    for (const m of ['ft:gpt-5.1-mini:acme:custom:abc123', 'my-own-model', 'maya@example.com', 'report.xlsx', '', null]) expect(nexModel(m, catalogue), String(m)).toBe('other');
  });
  it('a key- or file-shaped string never passes, even in the catalogue', () => {
    for (const bad of ['sk-proj-abc', 'report.xlsx', 'abcDEF123456ghiJKL']) {
      expect(isNexModelId(bad)).toBe(false);
      expect(nexModel(bad, new Set([bad]))).toBe('other');
    }
  });
});

describe('weekly totals', () => {
  const catalogue = new Set(['claude-sonnet-5']);
  const sample = (i: number, o: Partial<NexRunSample> = {}): NexRunSample => ({
    runId: `run_${i}`, week: '2026-W51', jobType: 'spreadsheet', model: 'claude-sonnet-5', outcome: 'approved',
    costMicroUsd: 1_000 * (i + 1), tokens: 1_000 + 137 * i, durationMs: 9_000 + 1_234 * i, ...o,
  });
  let n = 0;
  const id = () => (++n).toString(16).padStart(32, '0');

  it('one row per (week, kind, model, outcome), with a bucketed count, median and 90th percentile', () => {
    const rows = aggregateNexWeek(Array.from({ length: 7 }, (_, i) => sample(i)), catalogue, id);
    expect(rows.map((r) => [r.week, r.jobType, r.model, r.outcome, r.runs])).toEqual([['2026-W51', 'spreadsheet', 'claude-sonnet-5', 'approved', 5]]); // 7 -> 5
    const main = rows[0]!;
    // costs 1000..7000: median 4000 -> 5000, p90 7000 -> 5000
    expect([main.costP50, main.costP90]).toEqual([5_000, 5_000]);
    // tokens 1000..1822: median 1411 -> 1000, p90 1822 -> 2000
    expect([main.tokensP50, main.tokensP90]).toEqual([1_000, 2_000]);
    // seconds 9..16: median 13 -> 10, p90 16 -> 20
    expect([main.secondsP50, main.secondsP90]).toEqual([10, 20]);
  });

  it('a group of fewer than 5 runs goes into the week’s other group; an other group still under 5 is not sent', () => {
    const samples = [
      ...Array.from({ length: 5 }, (_, i) => sample(i)), // big enough on its own
      ...Array.from({ length: 3 }, (_, i) => sample(20 + i, { jobType: 'research' })), // 3: folded
      ...Array.from({ length: 2 }, (_, i) => sample(30 + i, { model: 'ft:my-fine-tune' })), // 2, model other: folded
      ...Array.from({ length: 4 }, (_, i) => sample(40 + i, { outcome: 'turned_down' })), // 4 turned down: other group of 4, not sent
      sample(50, { week: '2026-W50' }), // alone in its week: not sent
    ];
    const rows = aggregateNexWeek(samples, catalogue, id);
    expect(rows.map((r) => [r.week, r.jobType, r.model, r.outcome, r.runs])).toEqual([
      ['2026-W51', 'other', 'other', 'approved', 5], // 3 + 2 = 5
      ['2026-W51', 'spreadsheet', 'claude-sonnet-5', 'approved', 5],
    ]);
    for (const r of rows) expect(r.runs).toBeGreaterThanOrEqual(5);
  });

  it('no run id, exact figure or model outside the catalogue survives', () => {
    const samples = Array.from({ length: 6 }, (_, i) => sample(i, { costMicroUsd: 4_321 + i, tokens: 1_053 + i, durationMs: 14_321 + i }));
    const wire = JSON.stringify(encodeNexBatch({ installId: 'a'.repeat(32), rows: aggregateNexWeek(samples, catalogue, id) }));
    for (const needle of ['run_', '4321', '4322', '1053', '1054', '14321']) expect(wire, needle).not.toContain(needle);
    for (const r of JSON.parse(wire).rows as NexWeekRow[]) {
      for (const f of ['runs', 'costP50', 'costP90', 'tokensP50', 'tokensP90', 'secondsP50', 'secondsP90'] as const) expect(isNexBucket(r[f]), f).toBe(true);
    }
  });
});

describe('the kind of job', () => {
  it('reads tools first, then words, then the shape of the run', () => {
    expect(classifyJob({ prompt: 'write something', tools: ['google_sheets.append_rows'] })).toBe('spreadsheet');
    expect(classifyJob({ tools: ['gmail.create_draft'] })).toBe('email_draft');
    expect(classifyJob({ tools: ['builtin/apply_patch'] })).toBe('code_change');
    expect(classifyJob({ tools: ['builtin/web_search'] })).toBe('research');
    expect(classifyJob({ prompt: 'Make a budget in a spreadsheet for March' })).toBe('spreadsheet');
    expect(classifyJob({ title: 'Reply to the email from the landlord' })).toBe('email_draft');
    expect(classifyJob({ prompt: 'Fix the bug in the login function' })).toBe('code_change');
    expect(classifyJob({ prompt: 'Research our three biggest competitors' })).toBe('research');
    expect(classifyJob({ prompt: 'Plan the offsite agenda' })).toBe('planning');
    expect(classifyJob({ prompt: 'Draft a blog post about our launch' })).toBe('writing');
    expect(classifyJob({ prompt: 'hello there' })).toBe('other');
    expect(classifyJob({ prompt: 'hello there', stepKinds: ['plan', 'message'] })).toBe('planning');
    expect(classifyJob({})).toBe('other');
  });

  it('only ever answers from the list, whatever it is given', () => {
    const inputs = [...NEVER, 'x'.repeat(100_000), '\u0000\u202e', '🦞'.repeat(50)];
    for (const a of inputs) for (const b of inputs.slice(0, 4)) expect(NEX_JOB_TYPES).toContain(classifyJob({ title: a, prompt: b, tools: [a], stepKinds: [b] }));
  });
});

describe('cost words', () => {
  it('says a bucket as an approximate amount', () => {
    expect(nexCostWords(0)).toBe('$0');
    expect(nexCostWords(5_000)).toBe('about $0.005');
    expect(nexCostWords(2_000_000)).toBe('about $2');
  });
});

describe('the vectors shared with lobstack.ai (byte-identical in both repos)', async () => {
  const { readFileSync } = await import('node:fs');
  const v = JSON.parse(readFileSync(new URL('./__fixtures__/nex-vectors.json', import.meta.url), 'utf8')) as {
    fields: string[];
    minGroupRuns: number;
    buckets: Array<[number, number, boolean]>;
    catalogue: string[];
    models: Array<[string, string]>;
    goodRow: NexWeekRow;
    badRows: Array<{ field: string; value: unknown }>;
  };
  it('fields, buckets, models and rows agree with this code', async () => {
    const { NEX_MIN_GROUP_RUNS } = await import('./nexShare.js');
    expect(v.fields).toEqual(NEX_ROW_FIELDS);
    expect(v.minGroupRuns).toBe(NEX_MIN_GROUP_RUNS);
    for (const [n, b, is] of v.buckets) expect([nexBucket(n), isNexBucket(n)], String(n)).toEqual([b, is]);
    for (const [m, out] of v.models) expect(nexModel(m, new Set(v.catalogue)), m).toBe(out);
    expect(encodeNexRow(v.goodRow)).toEqual(v.goodRow);
    for (const { field, value } of v.badRows) {
      const row = { ...v.goodRow, [field]: value };
      // The app rounds a number it is given; the site refuses one that is not rounded. Either way it never leaves exact.
      if (typeof value === 'number' && NEX_ROW_SCHEMA[field as keyof NexWeekRow]?.kind === 'bucket') expect(isNexBucket(encodeNexRow(row)[field as keyof NexWeekRow] as number)).toBe(true);
      else expect(() => encodeNexRow(row), field).toThrow(NexRowError);
    }
  });
});
