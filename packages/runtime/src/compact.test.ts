import { describe, expect, it } from 'vitest';
import { estimateTokens } from '@harness/core';
import {
  EARLIER_REMOVED,
  MAX_RESULT_CHARS,
  REMOVED_RESULT,
  capToolResult,
  fitTranscript,
  isContextRefusal,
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
