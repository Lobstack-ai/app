import { describe, expect, it } from 'vitest';
import type { ToolCall } from '@harness/core';
import { clockOf, took, whatRead } from './whatRead.js';

const call = (args: unknown, result: unknown, ok: boolean | null = true): ToolCall => ({ argsJson: JSON.stringify(args), resultJson: result === null ? null : JSON.stringify(result), ok }) as ToolCall;

describe('what a step read', () => {
  it('names pages, files, emails and events from the call itself', () => {
    expect(whatRead(call({ url: 'https://www.oakline.example/quote' }, null))).toMatchObject([{ kind: 'web', text: 'oakline.example' }]);
    expect(whatRead(call({ path: 'src/routes/health.ts' }, 'text'))).toMatchObject([{ kind: 'file', text: 'health.ts', full: 'src/routes/health.ts' }]);
    expect(whatRead(call({ query: 'x' }, { messages: [{ from: 'Priya Nair <p@acme.example>', subject: 'Thursday' }] }))).toMatchObject([{ kind: 'mail', text: 'Priya Nair: Thursday' }]);
    expect(whatRead(call({}, { events: [{ title: 'Stand-up', start: '2026-12-28T09:00:00Z' }] }))).toMatchObject([{ kind: 'event', text: 'Stand-up' }]);
  });
  it('reads a connector’s answer when it is JSON inside text, and says nothing for the rest', () => {
    expect(whatRead(call({}, JSON.stringify({ results: [{ title: 'A page', url: 'https://a.example/' }] })))).toMatchObject([{ kind: 'web', text: 'A page', url: 'https://a.example/' }]);
    expect(whatRead(call({}, 'Done'))).toEqual([]);
    expect(whatRead(call({ url: 'https://a.example' }, null, false))).toEqual([]);
    expect(whatRead(call({ url: 'javascript:alert(1)' }, null))).toEqual([]);
  });
  it('lists each thing once', () => {
    expect(whatRead(call({}, { results: [{ url: 'https://a.example/', title: 'A' }, { url: 'https://a.example/', title: 'A' }] }))).toHaveLength(1);
  });
  it('says how long in words', () => {
    expect([took(400), took(52_000), took(74_000), took(120_000)]).toEqual(['1 second', '52 seconds', '1 min 14 s', '2 min']);
    expect([clockOf(900), clockOf(74_000)]).toEqual(['0s', '1m 14s']);
  });
});
