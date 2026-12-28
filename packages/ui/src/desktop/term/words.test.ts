import { describe, expect, it } from 'vitest';
import { homely, matches, pipe, plain, resolve, split, suggest, tokens, type Reply } from './words.js';

const table = (): Reply => ({ cols: ['name', 'status', 'can use'], rows: [{ name: 'Ledger', status: { text: 'working', dot: 'x' }, 'can use': 'files' }, { name: 'Inbox', status: 'idle', 'can use': 'mail, files' }, { name: 'Codex 10', status: 'idle', 'can use': '' }] });
const names = (r: Reply): string[] => ('rows' in r ? r.rows.map((x) => plain(x['name'])) : []);

describe('Lobstack Shell’s words', () => {
  it('keeps what is in quotes as one word, and a | in quotes as a letter', () => {
    expect(tokens('ask Ledger "pay the bill" now')).toEqual(['ask', 'Ledger', 'pay the bill', 'now']);
    expect(split('ask "a | b" | first 2')).toEqual(['ask "a | b"', 'first 2']);
    expect(split('agents')).toEqual(['agents']);
  });

  it('filters a table', () => {
    expect(names(pipe(table(), 'where status == working'))).toEqual(['Ledger']);
    expect(names(pipe(table(), 'where status != working'))).toEqual(['Inbox', 'Codex 10']);
    expect(names(pipe(table(), 'where can use contains mail'))).toEqual(['Inbox']);
    expect(names(pipe(table(), 'sort name'))).toEqual(['Codex 10', 'Inbox', 'Ledger']);
    expect(names(pipe(table(), 'first 2'))).toEqual(['Ledger', 'Inbox']);
    expect(pipe(table(), 'count')).toEqual({ text: '3' });
    expect(pipe(table(), 'select name, can use')).toMatchObject({ cols: ['name', 'can use'] });
  });

  it('says what is wrong with a filter, and never hides an earlier problem', () => {
    expect(pipe(table(), 'where colour == red')).toMatchObject({ tone: 'err', text: expect.stringContaining('name, status, can use') });
    expect(pipe(table(), 'select nope')).toMatchObject({ tone: 'err' });
    expect(pipe(table(), 'explode')).toMatchObject({ tone: 'err', text: 'Filters: where, select, sort, count, first' });
    expect(pipe({ text: 'Opened files.' }, 'count')).toMatchObject({ tone: 'err' });
    const first = { text: 'There’s no agent called Bob', tone: 'err' } as const;
    expect(pipe(first, 'count')).toBe(first);
  });

  it('finishes a word from what was typed before, then from what is here', () => {
    const known = { agents: ['Ledger', 'Research'], models: [], programs: ['ledger.astc'], here: ['Documents'] };
    expect(suggest('rec', [], known)).toBe('eipts');
    expect(suggest('receipts ', [], known)).toBe('');
    expect(suggest('agents', ['agents | count'], known)).toBe(' | count');
    expect(suggest('ask res', [], known)).toBe('earch');
    expect(suggest('astac run le', [], known)).toBe('dger.astc');
    expect(suggest('cd Do', [], known)).toBe('cuments');
    expect(matches('pause ', known)).toEqual(['Ledger', 'Research', 'all']);
  });

  it('works out a path as typed, on either kind of computer', () => {
    expect(resolve('~/Documents', '/tmp', '/home/dana')).toBe('/home/dana/Documents');
    expect(resolve('..', '/home/dana', '/home/dana')).toBe('/home');
    expect(resolve('../../..', '/home/dana', '/home/dana')).toBe('/');
    expect(resolve(undefined, '/home/dana', '/home/dana')).toBe('/home/dana');
    expect(resolve('My Files', 'C:\\Users\\dana', 'C:\\Users\\dana')).toBe('C:\\Users\\dana\\My Files');
    expect(resolve('D:/work/../x', 'C:\\Users\\dana', 'C:\\Users\\dana')).toBe('D:\\x');
    expect(homely('/home/dana/a', '/home/dana')).toBe('~/a');
    expect(homely('/home/danae', '/home/dana')).toBe('/home/danae');
  });
});
