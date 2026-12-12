import { describe, expect, it } from 'vitest';
import { parseJsonLoose } from './jsonRepair.js';

/* Damage seen from real models: fenced output, a stray comma, a dropped last brace, an object as a string. */

describe('parseJsonLoose', () => {
  it('reads valid JSON as it is, with no repairs', () => {
    expect(parseJsonLoose('{"q":"lobstack","limit":5}')).toEqual({ ok: true, value: { q: 'lobstack', limit: 5 }, repairs: [] });
    expect(parseJsonLoose('  [1, 2]\n')).toEqual({ ok: true, value: [1, 2], repairs: [] });
  });

  it('strips a Markdown code fence, closed or not', () => {
    const fenced = '```json\n{"title": "Q3 plan", "markdown": "# Plan"}\n```';
    expect(parseJsonLoose(fenced)).toEqual({ ok: true, value: { title: 'Q3 plan', markdown: '# Plan' }, repairs: ['fence'] });
    expect(parseJsonLoose('```\n{"a":1}')).toMatchObject({ ok: true, value: { a: 1 } });
    expect(parseJsonLoose('```json\n{"a":1}\n\n  ```  ')).toMatchObject({ ok: true, value: { a: 1 } });
    // A long run of newlines must not make the fence strip slow (CodeQL: polynomial regex).
    const started = Date.now();
    parseJsonLoose('```' + '\n'.repeat(200_000) + 'x');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('drops trailing commas, but never one inside a string', () => {
    expect(parseJsonLoose('{"rows": [{"name": "Acme",}, {"name": "Beta"},],}')).toEqual({
      ok: true,
      value: { rows: [{ name: 'Acme' }, { name: 'Beta' }] },
      repairs: ['trailing_comma'],
    });
    expect(parseJsonLoose('{"text": "a, }", "n": 1,}')).toMatchObject({ ok: true, value: { text: 'a, }', n: 1 } });
  });

  it('handles a fence and a trailing comma together', () => {
    expect(parseJsonLoose('```json\n{"a": [1, 2,],}\n```')).toEqual({ ok: true, value: { a: [1, 2] }, repairs: ['fence', 'trailing_comma'] });
  });

  it('closes a missing last bracket only when asked, and only after a complete value', () => {
    expect(parseJsonLoose('{"path": "notes.md", "content": "hi"')).toMatchObject({ ok: false, truncated: true });
    expect(parseJsonLoose('{"path": "notes.md", "content": "hi"', { closeTail: true })).toEqual({
      ok: true,
      value: { path: 'notes.md', content: 'hi' },
      repairs: ['closed_tail'],
    });
    expect(parseJsonLoose('{"a": {"b": [1, 2]', { closeTail: true })).toMatchObject({ ok: true, value: { a: { b: [1, 2] } } });
  });

  it('never closes a tail where closing would invent something', () => {
    const unsafe = [
      '{"title": "Q3", "markdown": "# Plan\\n\\nWe will', // inside a string
      '{"title": "Q3", "markdown"', // a key with no value
      '{"title": "Q3", "markdown":', // a colon with no value
      '{"title": "Q3",', // a comma
      '{"rows": [', // an open array: closing invents []
      '{"rows": {', // an open object
      '{"ok": tru', // half a literal
    ];
    for (const raw of unsafe) expect(parseJsonLoose(raw, { closeTail: true }).ok, raw).toBe(false);
  });

  it('unwraps an object that was sent as a JSON string of itself', () => {
    expect(parseJsonLoose('"{\\"query\\": \\"weather\\"}"')).toEqual({ ok: true, value: { query: 'weather' }, repairs: ['double_encoded'] });
    // A plain string stays a string.
    expect(parseJsonLoose('"hello"')).toEqual({ ok: true, value: 'hello', repairs: [] });
  });

  it('does not guess at JSON5 or prose', () => {
    for (const raw of ["{'a': 1}", '{a: 1}', '{"a": 1 // note\n}', 'Sure! Here are the arguments.', '']) {
      expect(parseJsonLoose(raw).ok, raw).toBe(false);
    }
  });

  it('says when the text stopped inside something, so the caller can call it cut off', () => {
    expect(parseJsonLoose('{"a": "b')).toMatchObject({ ok: false, truncated: true });
    expect(parseJsonLoose('not json')).toMatchObject({ ok: false, truncated: false });
  });
});
