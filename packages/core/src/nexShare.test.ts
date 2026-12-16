import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  NEX_DAY_PATTERN,
  NEX_ID_PATTERN,
  NEX_JOB_TYPES,
  NEX_MAX_BATCH,
  NEX_MODEL_PATTERN,
  NEX_OUTCOMES,
  NEX_ROW_FIELDS,
  NEX_ROW_SCHEMA,
  NexRowError,
  classifyJob,
  encodeNexBatch,
  encodeNexRow,
  isNexModelId,
  nexCostWords,
  nexRound2,
  nexRoundDuration,
  type NexRunRow,
} from './nexShare.js';

/*
 * The allow-list (core nexShare.ts). What may leave the computer is the
 * schema and nothing else; these tests walk the schema and the row type
 * together, and throw everything that must never leave at every field.
 */

const good: NexRunRow = {
  v: 1,
  rowId: '0123456789abcdef0123456789abcdef',
  installId: 'fedcba9876543210fedcba9876543210',
  day: '2026-12-15',
  jobType: 'spreadsheet',
  models: ['claude-sonnet-5', 'openai/gpt-5.1-mini'],
  tokensIn: 1200,
  tokensOut: 340,
  tokensCached: 800,
  costMicroUsd: 4200,
  outcome: 'approved',
  durationMs: 14_000,
  steps: 6,
};

/** Everything the row must never carry, in the shapes it arrives in. */
const NEVER = [
  'Please draft a reply to Maya about the Q3 invoice',
  'Quarterly report FINAL v2.xlsx',
  '/Users/brandon/Documents/clients.csv',
  'C:\\Users\\maya\\notes.txt',
  'maya@example.com',
  'https://docs.google.com/spreadsheets/d/abc',
  'http://127.0.0.1:8080/x',
  'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'lob_live_0123456789abcdef',
  'Maya Fernandes',
  '{"path":"/etc/passwd"}',
  '',
];

/** Keys a careless change might add: each must be refused, not passed or dropped. */
const NEVER_KEYS = [
  'prompt', 'text', 'message', 'messages', 'title', 'summary', 'reply',
  'file', 'fileName', 'filePath', 'path', 'contents',
  'args', 'argsJson', 'input', 'output', 'result', 'resultJson', 'tool', 'tools',
  'name', 'email', 'url', 'key', 'apiKey', 'token', 'accountId', 'userId', 'deviceId',
  'runId', 'threadId', 'botId', 'workspaceId', 'startedAt', 'endedAt', 'error',
];

/** Every leaf of a value, with its path. */
function leaves(value: unknown, path = 'row'): Array<{ path: string; value: unknown }> {
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
  return [{ path, value }];
}

describe('the schema is the row', () => {
  it('names every field of the type, and nothing else', () => {
    // Compile time: the schema is `{ [K in keyof NexRunRow]-?: rule }`, and these agree.
    expectTypeOf<(typeof NEX_ROW_FIELDS)[number]>().toEqualTypeOf<keyof NexRunRow>();
    expectTypeOf<keyof typeof NEX_ROW_SCHEMA>().toEqualTypeOf<keyof NexRunRow>();
    // Run time: the list a reviewer reads in the PR is exactly this.
    expect(NEX_ROW_FIELDS).toEqual([
      'v', 'rowId', 'installId', 'day', 'jobType', 'models',
      'tokensIn', 'tokensOut', 'tokensCached', 'costMicroUsd', 'outcome', 'durationMs', 'steps',
    ]);
  });

  it('has no rule that takes free text', () => {
    for (const f of NEX_ROW_FIELDS) {
      expect(['const', 'id', 'day', 'enum', 'models', 'count', 'amount', 'duration', 'steps'], f).toContain(NEX_ROW_SCHEMA[f].kind);
    }
  });

  it('every leaf of an encoded row is a number or a string from a closed set or a fixed pattern', () => {
    const row = JSON.parse(JSON.stringify(encodeNexRow(good))) as unknown;
    const closed = new Set<string>([...NEX_JOB_TYPES, ...NEX_OUTCOMES]);
    for (const { path, value } of leaves(row)) {
      if (typeof value === 'number') {
        expect(Number.isInteger(value), path).toBe(true);
        continue;
      }
      expect(typeof value, path).toBe('string');
      const s = value as string;
      const ok = closed.has(s) || NEX_ID_PATTERN.test(s) || NEX_DAY_PATTERN.test(s) || (path.startsWith('row.models[') && NEX_MODEL_PATTERN.test(s) && isNexModelId(s));
      expect(ok, `${path} = ${s}`).toBe(true);
    }
  });

  it('round-trips a good row exactly', () => {
    expect(encodeNexRow(good)).toEqual(good);
    expect(encodeNexBatch([good, good])).toEqual({ rows: [good, good] });
  });
});

describe('what must never leave is refused', () => {
  it('in every string field', () => {
    for (const f of NEX_ROW_FIELDS) {
      for (const bad of NEVER) {
        expect(() => encodeNexRow({ ...good, [f]: bad }), `${f} <- ${bad}`).toThrow(NexRowError);
      }
    }
  });

  it('inside the list of models', () => {
    for (const bad of NEVER) {
      expect(() => encodeNexRow({ ...good, models: ['claude-sonnet-5', bad] }), bad).toThrow(NexRowError);
    }
    expect(() => encodeNexRow({ ...good, models: Array.from({ length: 9 }, (_, i) => `m${i}`) })).toThrow(/at most 8/);
    expect(() => encodeNexRow({ ...good, models: [{ name: 'x' }] })).toThrow(NexRowError);
    // Key- and file-shaped things that fit the bare pattern.
    for (const bad of ['sk-proj-abc', 'ghp_x', 'report.xlsx', 'clients.csv', 'notes.md', 'a1b2c3d4e5f6g7h8', 'abcDEF123456ghiJKL']) {
      expect(isNexModelId(bad), bad).toBe(false);
    }
    // Real model ids pass.
    for (const ok of ['claude-sonnet-4-5-20250929', 'gpt-5.1-mini', 'meta-llama/llama-3.3-70b-instruct', 'qwen2.5-coder-32b', 'gemini-2.5-flash-preview-05-20', 'nex-1', 'auto']) {
      expect(isNexModelId(ok), ok).toBe(true);
    }
  });

  it('as an extra key, at the top', () => {
    for (const k of NEVER_KEYS) {
      expect(() => encodeNexRow({ ...good, [k]: 'x' }), k).toThrow(new RegExp(`${k} is not a field`));
    }
  });

  it('as an object or a list where a value belongs', () => {
    for (const f of NEX_ROW_FIELDS) {
      if (f === 'models') continue;
      expect(() => encodeNexRow({ ...good, [f]: { text: 'hi' } }), f).toThrow(NexRowError);
      expect(() => encodeNexRow({ ...good, [f]: ['hi'] }), f).toThrow(NexRowError);
    }
  });

  it('numbers are whole and not negative', () => {
    for (const f of ['tokensIn', 'tokensOut', 'tokensCached', 'costMicroUsd', 'durationMs', 'steps'] as const) {
      for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, '12', null]) {
        expect(() => encodeNexRow({ ...good, [f]: bad }), `${f} <- ${String(bad)}`).toThrow(NexRowError);
      }
    }
  });

  it('a field left out, a wrong version, a day that is not one', () => {
    const { steps: _drop, ...missing } = good;
    expect(() => encodeNexRow(missing)).toThrow(/steps is missing/);
    expect(() => encodeNexRow({ ...good, v: 2 })).toThrow(/v must be 1/);
    expect(() => encodeNexRow({ ...good, day: '2026-02-30' })).toThrow(/day is not a day/);
    expect(() => encodeNexRow({ ...good, day: '2026-12-15T10:11:12Z' })).toThrow(/day is not a day/);
    expect(() => encodeNexRow(null)).toThrow(NexRowError);
    expect(() => encodeNexRow([good])).toThrow(NexRowError);
  });

  it('a batch is at most 500 rows, each checked', () => {
    expect(() => encodeNexBatch(Array.from({ length: NEX_MAX_BATCH + 1 }, () => good))).toThrow(/at most 500/);
    expect(() => encodeNexBatch([good, { ...good, prompt: 'hi' }])).toThrow(/prompt is not a field/);
  });
});

describe('amounts are rounded, so a row cannot be matched to a person', () => {
  it('to 2 significant figures, by a fixed rule', () => {
    expect([0, 7, 99, 100, 1_050, 1_049, 4_321, 98_765, 995, 1_234_567].map(nexRound2)).toEqual([0, 7, 99, 100, 1_100, 1_000, 4_300, 99_000, 1_000, 1_200_000]);
    expect([0, 400, 500, 14_321, 187_600, 3_912_345].map(nexRoundDuration)).toEqual([0, 0, 1_000, 14_000, 190_000, 3_900_000]);
  });

  it('the encoder rounds tokens, cost and time, caps steps at 50, and is idempotent', () => {
    const exact = { ...good, tokensIn: 1_053, tokensOut: 347, tokensCached: 812, costMicroUsd: 4_321, durationMs: 14_321, steps: 73 };
    const row = encodeNexRow(exact);
    expect(row).toMatchObject({ tokensIn: 1_100, tokensOut: 350, tokensCached: 810, costMicroUsd: 4_300, durationMs: 14_000, steps: 50 });
    expect(encodeNexRow(row)).toEqual(row);
    // No exact figure from the run survives.
    for (const f of ['tokensIn', 'tokensOut', 'tokensCached', 'costMicroUsd', 'durationMs', 'steps'] as const) expect(row[f]).not.toBe(exact[f]);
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
    for (const a of inputs) {
      for (const b of inputs.slice(0, 4)) {
        expect(NEX_JOB_TYPES).toContain(classifyJob({ title: a, prompt: b, tools: [a], stepKinds: [b] }));
      }
    }
  });
});

describe('cost words', () => {
  it('says costs under a dollar to four places and the rest to cents', () => {
    expect(nexCostWords(0)).toBe('$0');
    expect(nexCostWords(4200)).toBe('$0.0042');
    expect(nexCostWords(41_800)).toBe('$0.0418');
    expect(nexCostWords(1_234_567)).toBe('$1.23');
  });
});
