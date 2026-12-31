import { describe, expect, it } from 'vitest';
import { estimateTokens } from '@harness/core';
import {
  EARLIER_REMOVED,
  MAX_RESULT_CHARS,
  REMOVED_RESULT,
  capToolResult,
  fitTranscript,
  isContextRefusal,
  refitShare,
  shortArguments,
  transcriptBudget,
  windowFromRefusal,
  type TranscriptView,
} from './compact.js';

type M =
  | { role: 'system' | 'user' | 'assistant'; content: string | null; calls?: string[] }
  | { role: 'tool'; id: string; content: string };

const view: TranscriptView<M> = {
  role: (m) => m.role,
  text: (m) => (typeof m.content === 'string' ? m.content : null),
  withText: (m, text) => ({ ...m, content: text }) as M,
};

const big = (n: number, ch = 'x'): string => ch.repeat(n);

/** `n` turns, each: person, a call, its result of `size` characters, an answer. */
function thread(n: number, size: number): M[] {
  const ms: M[] = [{ role: 'system', content: 'You are Ledger.' }];
  for (let i = 1; i <= n; i += 1) {
    ms.push({ role: 'user', content: `Part ${i}, please.` });
    ms.push({ role: 'assistant', content: null, calls: [`c${i}`] });
    ms.push({ role: 'tool', id: `c${i}`, content: big(size, String(i % 10)) });
    ms.push({ role: 'assistant', content: `Here is part ${i}.` });
  }
  return ms;
}

/** Every call is answered by the message right after it, and every result follows its call. */
function paired(ms: M[]): boolean {
  const open = new Set<string>();
  for (const m of ms) {
    if (m.role === 'assistant' && m.calls) m.calls.forEach((c) => open.add(c));
    if (m.role === 'tool') {
      if (!open.has(m.id)) return false;
      open.delete(m.id);
    }
  }
  return open.size === 0;
}

describe('one tool result', () => {
  it('is left alone when it fits', () => {
    expect(capToolResult('short')).toBe('short');
  });

  it('is cut to the cap, keeping its start and its end, and says where and why', () => {
    const text = `HEADER\n${big(3_000_000)}\nLAST LINE`;
    const out = capToolResult(text);
    expect(out.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(out.startsWith('HEADER')).toBe(true);
    expect(out.endsWith('LAST LINE')).toBe(true);
    expect(out).toMatch(/characters cut here: the result was 3,000,017 characters/);
    expect(out).toMatch(/Ask the tool for a narrower result/);
  });

  it('respects a smaller cap exactly', () => {
    expect(capToolResult(big(50_000), 10_000).length).toBeLessThanOrEqual(10_000);
  });
});

describe('what a provider says when the request is too long', () => {
  it.each([
    ["This model's maximum context length is 128000 tokens. However, your messages resulted in 512000 tokens.", 128_000],
    ['prompt is too long: 215012 tokens > 200000 maximum', 200_000],
    ['request (38741 tokens) exceeds the available context size (32768 tokens), try increasing it', 32_768], // llama.cpp
    ['The input exceeds the context window of 1,048,576 tokens', 1_048_576],
  ])('%s', (message, window) => {
    expect(isContextRefusal(message)).toBe(true);
    expect(windowFromRefusal(message)).toBe(window);
  });

  it('other refusals are not taken for it', () => {
    for (const m of ['Incorrect API key provided', 'The request was refused by the provider.', 'model not found', 'Rate limit reached']) {
      expect(isContextRefusal(m)).toBe(false);
    }
  });

  it('the budget leaves room for the tools, the system prompt and the reply', () => {
    expect(transcriptBudget(128_000, 4_000, 8_192)).toBe(96_000 - 4_000 - 8_192);
    expect(transcriptBudget(4_000, 10_000, 8_192)).toBe(2_000);
  });
});

describe('fitting a transcript', () => {
  it('returns the same transcript when it fits', () => {
    const ms = thread(3, 100);
    const r = fitTranscript(ms, view, 100_000);
    expect(r.fits).toBe(true);
    expect(r.messages).toBe(ms);
  });

  it('removes results of earlier turns first, oldest first, and keeps every word people and the agent said', () => {
    const ms = thread(10, 20_000); // ~50k tokens of results
    const budget = 30_000;
    const r = fitTranscript(ms, view, budget);
    expect(r.fits).toBe(false);
    expect(r.after).toBeLessThanOrEqual(budget);
    expect(r.removedTurns).toBe(0);
    const results = r.messages.filter((m) => m.role === 'tool').map((m) => m.content);
    // The oldest went first; the newest (the turn in progress) is untouched.
    expect(results[0]).toBe(REMOVED_RESULT);
    expect(results.at(-1)).toBe(big(20_000, '0'));
    for (let i = 1; i <= 10; i += 1) expect(r.messages.some((m) => m.content === `Part ${i}, please.`)).toBe(true);
    expect(paired(r.messages)).toBe(true);
    expect(r.messages[0]).toEqual({ role: 'system', content: 'You are Ledger.' });
  });

  it('removes whole earliest turns when that is not enough, with a notice, and never splits a call from its result', () => {
    const ms = thread(400, 10);
    const budget = 3_000;
    const r = fitTranscript(ms, view, budget);
    expect(r.removedTurns).toBeGreaterThan(0);
    expect(r.after).toBeLessThanOrEqual(budget);
    expect(r.messages[0]!.role).toBe('system');
    expect(r.messages[1]!.role).toBe('user');
    expect(r.messages[1]!.content).toMatch(new RegExp(`^\\${EARLIER_REMOVED.slice(0, 20)}`));
    expect(r.messages.at(-1)!.content).toBe('Here is part 400.');
    expect(paired(r.messages)).toBe(true);
    // Fitting a fitted transcript again does not stack notices.
    const again = fitTranscript([...r.messages, { role: 'user', content: 'More.' }, ...thread(50, 10).slice(1)], view, budget);
    expect(again.messages.filter((m) => typeof m.content === 'string' && m.content.includes(EARLIER_REMOVED.slice(0, 30)))).toHaveLength(1);
  });

  it('cuts the turn in progress only when it alone is too big, largest result first', () => {
    const ms: M[] = [
      { role: 'system', content: 'You are Ledger.' },
      { role: 'user', content: 'Pull both exports.' },
      { role: 'assistant', content: null, calls: ['a', 'b'] },
      { role: 'tool', id: 'a', content: big(200_000, 'a') },
      { role: 'tool', id: 'b', content: big(1_000, 'b') },
    ];
    const r = fitTranscript(ms, view, 20_000);
    expect(r.after).toBeLessThanOrEqual(20_000);
    expect(r.messages[3]!.content!.length).toBeLessThan(200_000);
    expect(r.messages[3]!.content).toMatch(/characters cut here/);
    expect(r.messages[4]!.content).toBe(big(1_000, 'b'));
    expect(paired(r.messages)).toBe(true);
  });

  it('a long thread is fitted in well under a second', () => {
    const ms = thread(2_000, 4_000);
    const t0 = performance.now();
    const r = fitTranscript(ms, view, 50_000);
    expect(performance.now() - t0).toBeLessThan(1_000);
    expect(estimateTokens(r.messages)).toBeLessThanOrEqual(50_000);
  });
});

describe('a long job in one turn', () => {
  /** Thirty steps, each writing a file and hearing that it was saved. */
  type Step = { role: 'user' | 'assistant' | 'tool'; content: string | null; args?: string };
  const steps: TranscriptView<Step> = {
    role: (m) => m.role,
    text: (m) => m.content,
    withText: (m, content) => ({ ...m, content }),
    shortCalls: (m) => {
      const args = m.args ? shortArguments(m.args) : null;
      return args ? { ...m, args } : null;
    },
  };
  const job = (): Step[] => [
    { role: 'user', content: 'Build it from docs/spec.md.' },
    ...Array.from({ length: 30 }, (_, i): Step[] => [
      { role: 'assistant', content: null, args: JSON.stringify({ path: `src/part${i}.js`, content: big(3_000) }) },
      { role: 'tool', content: i === 4 ? 'The person said no to this.' : `Saved. ${big(500, 'y')}` },
    ]).flat(),
  ];

  it('keeps every step and what was refused, and loses what the early ones carried', () => {
    const before = job();
    const fit = fitTranscript(before, steps, 8_000);
    expect(estimateTokens(fit.messages)).toBeLessThanOrEqual(8_000);
    expect(fit.messages).toHaveLength(before.length);
    const first = JSON.parse(fit.messages[1]!.args!) as { path: string; content: string };
    expect(first.path).toBe('src/part0.js');
    expect(first.content.length).toBeLessThan(300);
    expect(fit.messages.map((m) => m.content)).toContain('The person said no to this.');
    /* What it is in the middle of is as it was. */
    expect(fit.messages.slice(-4)).toEqual(before.slice(-4));
  });
  it('cuts long texts wherever they are, and leaves what it can’t read alone', () => {
    expect(JSON.parse(shortArguments(JSON.stringify({ edits: [{ find: 'a', put: big(900) }] }))!)).toEqual({ edits: [{ find: 'a', put: expect.stringMatching(/^x{150} … \[shortened/) }] });
    expect(shortArguments(`{"content": "${big(900)}`)).toBeNull();
    expect(shortArguments(JSON.stringify({ path: 'a.txt' }))).toBeNull();
  });
  it('asks for less each time it is told that is too long', () => {
    expect([0, 1, 2, 3].map((n) => Math.round(refitShare(n) * 100))).toEqual([75, 55, 39, 27]);
  });
});
