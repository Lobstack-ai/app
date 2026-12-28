import { describe, expect, it } from 'vitest';
import type { AstacTried, CodePackage, ModelChoice, ModelsView } from '@harness/core';
import { askLines, scan } from './astac.js';
import { judge } from './bench.js';
import { ideas, theirWords, wordsWith } from './words.js';
import { modelShown } from './coder.js';
import { diffLines, near, places } from './diff.js';
import { hasPackage, withPackage } from './packages.js';

describe('what changed in a file', () => {
  const show = (a: string, b: string): string => diffLines(a, b).map((l) => l.mark + l.text).join('|');
  it('says which lines stayed, went and came', () => {
    expect(show('a\nb\nc\n', 'a\nx\nc\n')).toBe(' a|-b|+x| c');
    expect(show('', 'a\nb')).toBe('+a|+b');
    expect(show('a\nb\n', '')).toBe('-a|-b');
    expect(show('a\n', 'a\n')).toBe(' a');
  });
  it('shows a change with a few lines around it, and a gap for the rest', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const lines = diffLines(before, before.replace('line 3', 'new').replace('line 15', 'new'));
    expect(places(lines)).toBe(2);
    const seen = near(lines, 1);
    expect(seen.filter((l) => l === null)).toHaveLength(3);
    expect(seen.filter((l) => l?.mark === ' ')).toHaveLength(4);
  });
  it('stays quick when nearly every line is different', () => {
    const many = (x: string): string => Array.from({ length: 4_000 }, (_, i) => `${x}${i}`).join('\n');
    expect(diffLines(many('a'), many('b'))).toHaveLength(8_000);
  });
});

describe('a package in the project’s own list', () => {
  const x = (lang: CodePackage['lang'], name: string, version = '1.2.0'): CodePackage => ({ lang, name, version, about: '' });
  it('goes in and comes out of each language’s file', () => {
    for (const [pkg, was] of [
      [x('TypeScript', 'zod'), '{\n  "name": "a",\n  "dependencies": {\n    "react": "^18.0.0"\n  }\n}\n'],
      [x('Python', 'requests'), 'flask==3.0.0\n'],
      [x('Rust', 'serde'), '[package]\nname = "a"\n\n[dependencies]\nrand = "0.8"\n'],
    ] as const) {
      expect(hasPackage(pkg, was)).toBe(false);
      const on = withPackage(pkg, was, true)!;
      expect(hasPackage(pkg, on)).toBe(true);
      expect(withPackage(pkg, on, false)).toBe(was);
    }
  });
  it('is not taken for another with a longer name', () => {
    expect(hasPackage(x('Python', 'requests'), 'requests-toolbelt==1.0.0\n')).toBe(false);
    expect(withPackage(x('Python', 'requests'), 'requests-toolbelt==1.0.0\n', false)).toBe('requests-toolbelt==1.0.0\n');
  });
  it('leaves a list it can’t read alone', () => {
    expect(withPackage(x('TypeScript', 'zod'), '{ not json', true)).toBeNull();
    expect(withPackage(x('Go', 'github.com/a/b', 'v1.0.0'), '', true)).toBeNull();
  });
});

describe('reading an Astac file', () => {
  const text = 'type Bill {\n}\nagent Ledger {\n  uses files, pay\n  fn main() {\n    // pay.send!("no")\n    ask "Pay it?" {\n      pay.send!("a", $1, "b")\n    }\n  }\n}\n';
  it('finds what it is made of, what it reaches and where it asks', () => {
    expect(scan(text).outline.map((o) => [o.kind, o.name, o.line])).toEqual([['type', 'Bill', 1], ['agent', 'Ledger', 3], ['fn', 'main', 5]]);
    expect(scan(text).calls).toEqual([{ does: 'pay.send!', line: 8 }]);
    expect(askLines(text)).toEqual([{ line: 7 }]);
  });
  const tried = (over: Partial<AstacTried>): AstacTried => ({ ok: true, problems: [], agents: [], who: 'Ledger', out: [], receipts: [], ask: null, stopped: null, ...over });
  const pays = (status: string): AstacTried['receipts'][number] => ({ time: '09:00', who: 'Ledger', action: 'pay.send', detail: '$1', status });
  it('fails a program that did something permanent with no yes', () => {
    expect(judge('No', 'nnn', tried({ receipts: [pays('Declined')] })).ok).toBe(true);
    expect(judge('No', 'nnn', tried({ receipts: [pays('You approved')] })).ok).toBe(false);
    expect(judge('Yes', 'yyy', tried({ receipts: [pays('Allowed')] })).ok).toBe(false);
  });
  it('counts stopping at the limit as the limit working', () => {
    expect(judge('Yes', 'yyy', tried({ stopped: { msg: 'Over its spending limit', line: 8 } })).ok).toBe(true);
    expect(judge('Yes', 'yyy', tried({ stopped: { msg: 'Tried to read outside its folder', line: 8 } })).ok).toBe(false);
  });
});

describe('asking the agent beside the code', () => {
  it('tells it where it is, and shows the person only their own words', () => {
    const body = wordsWith('Fix the total', 'Northwind', 'Ask', { open: { path: 'a.ts', text: 'let total' }, about: [{ path: 'b.ts', from: 2, to: 3, text: 'x\ny' }] });
    expect(body).toContain('`a.ts`');
    expect(body).toContain('Don’t change any file');
    expect(body).toContain('lines 2 to 3 of `b.ts`');
    expect(theirWords(body)).toBe('Fix the total');
  });
  it('sends the file in front and what is wrong with it, and says to learn Astac before writing any', () => {
    const body = wordsWith('Fix it', 'First', 'Agent', { open: { path: 'a.astc', text: 'agent A' }, astac: true, problems: [{ path: 'a.astc', line: 3, col: 1, text: 'No such action', bad: true }, { path: 'a.astc', line: 4, col: 1, text: 'Only a hint', bad: false }] });
    expect(body).toContain('agent A');
    expect(body).toContain('`a.astc` line 3: No such action');
    expect(body).not.toContain('Only a hint');
    expect(body).toMatch(/astac_guide before you read or write any/);
    expect(wordsWith('Fix it', 'Web', 'Agent', { open: { path: 'a.ts', text: 'x'.repeat(9_000) } })).not.toMatch(/xxxx|astac/i);
  });
  it('offers what fits what is there, and nothing generic once you have begun', () => {
    const at = { open: null, astac: false, empty: false, problems: 0, begun: false };
    expect(ideas({ ...at, empty: true })[0]).toMatch(/Astac/);
    expect(ideas({ ...at, open: 'x/a.astc', astac: true, problems: 2 })[0]).toBe('Fix the 2 problems it found');
    expect(ideas({ ...at, open: 'x/a.ts' })[0]).toBe('Explain a.ts');
    expect(ideas({ ...at, open: 'x/a.ts', begun: true })).toEqual([]);
  });
  it('never shows a coding agent on a model it can’t run', () => {
    const m = (id: string, maker: string, name: string, pays = false): ModelChoice => ({ id, maker, name, note: '', tag: null, inUsd: null, outUsd: null, ctx: null, pays: pays ? ({ label: 'Claude Max' } as ModelChoice['pays']) : null });
    const v = { default: 'auto', agents: {}, makers: [], models: [m('auto', 'lobstack', 'Astacor'), m('pick:openai/gpt', 'openai', 'GPT'), m('pick:anthropic/opus', 'anthropic', 'Claude Opus', true), m('pick:anthropic/sonnet', 'anthropic', 'Claude Sonnet', true)] } as unknown as ModelsView;
    const claude = { id: 'claude-code', makers: ['anthropic'] };
    expect(modelShown(v, claude, 'auto')).toBe('pick:anthropic/sonnet');
    expect(modelShown(v, claude, 'pick:anthropic/opus')).toBe('pick:anthropic/opus');
  });
});
