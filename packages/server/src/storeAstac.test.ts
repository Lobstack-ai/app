import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { filled, PremiumRefused, PremiumStore, putBooks } from './storeAstac.js';

const answer = (status: number, body: unknown): typeof fetch => vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch;
const store = (f: typeof fetch, apiKey: string | null = 'k'): PremiumStore => new PremiumStore(async () => ({ origin: 'https://lobstack.test', apiKey }), f);
const PACK = { version: '1.0.0', program: 'agent A { }', settings: [], files: { 'cookbook/01-a.astc': 'x', '../../evil.astc': 'no', 'cookbook/a.sh': 'no' } };

describe('getting a premium package', () => {
  it('asks nobody without a log-in, and says which plan has it', async () => {
    const f = answer(200, PACK);
    expect(await store(f, null).get('front-desk')).toMatchObject({ locked: 'login' });
    expect(f).not.toHaveBeenCalled();
    expect(await store(answer(402, { error: { message: 'Premium packages come with Team.' } })).get('front-desk')).toEqual({ locked: 'team', says: 'Premium packages come with Team.' });
    expect(await store(answer(401, {})).get('front-desk')).toMatchObject({ locked: 'login' });
  });
  it('keeps only the books it knows, and asks once', async () => {
    const f = answer(200, PACK);
    const s = store(f);
    expect(await s.get('front-desk')).toMatchObject({ locked: null, pack: { files: { 'cookbook/01-a.astc': 'x' } } });
    await s.get('front-desk');
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('refuses a name that isn’t one, half an answer, and a site that has none yet', async () => {
    await expect(store(answer(200, PACK)).get('../x')).rejects.toBeInstanceOf(PremiumRefused);
    await expect(store(answer(200, { version: '1' })).get('front-desk')).rejects.toThrow(/whole/);
    await expect(store(answer(404, null)).get('front-desk')).rejects.toThrow(/yet/);
  });
});

describe('filling in the blanks', () => {
  const one = (kind: string, more = {}): Parameters<typeof filled>[0] => ({ program: '<{{x}}>', settings: [{ id: 'x', ask: 'What?', kind, default: '5', ...more }] });
  it('never lets what was typed become code', () => {
    for (const evil of ['a" + pay("x', 'a{model.ask("x")}', 'a\nuses pay', 'a\\', '`']) expect(() => filled(one('text'), { x: evil })).toThrow(PremiumRefused);
    expect(filled(one('text'), { x: 'The $1 & Co. team' })).toBe('<The $1 & Co. team>');
  });
  it('checks each kind', () => {
    expect(filled(one('number', { min: 2, max: 60 }), { x: '07' })).toBe('<7>');
    expect(() => filled(one('number', { min: 2, max: 60 }), { x: '61' })).toThrow(/2 to 60/);
    expect(filled(one('money'), { x: '2500' })).toBe('<$2,500>');
    expect(() => filled(one('money'), { x: '-5' })).toThrow();
    expect(() => filled(one('money'), { x: '0' })).toThrow();
    expect(() => filled(one('mystery'))).toThrow(/newer/);
  });
  it('opens the page’s own website and no other', () => {
    const p = { program: '{{page}} {{site}}', settings: [{ id: 'page', ask: 'Which page?', kind: 'page', default: '' }] };
    expect(filled(p, { page: 'acme.example/prices' })).toBe('https://acme.example/prices acme.example');
    for (const evil of ['http://acme.example', 'https://a:b@acme.example', 'https://localhost', 'https://127.0.0.1', 'https://acme.example:8443', 'file:///etc/passwd']) expect(() => filled(p, { page: evil })).toThrow(PremiumRefused);
  });
  it('doesn’t run a program with a blank nobody filled', () => {
    expect(() => filled({ program: '{{who}}', settings: [] })).toThrow(PremiumRefused);
  });
});

it('puts the books in the agent’s folder, and leaves a page you changed alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'books-'));
  expect(putBooks(dir, { 'skillbook/checklist.md': 'one', 'cookbook/01-a.astc': 'a', '../x.md': 'no' })).toBe(2);
  writeFileSync(join(dir, 'skillbook/checklist.md'), 'mine');
  expect(putBooks(dir, { 'skillbook/checklist.md': 'two' })).toBe(0);
  expect(readFileSync(join(dir, 'skillbook/checklist.md'), 'utf8')).toBe('mine');
});
