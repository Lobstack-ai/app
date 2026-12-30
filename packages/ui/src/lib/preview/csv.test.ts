import { describe, expect, it } from 'vitest';
import { guessDelimiter, isNumericColumn, parseCsv, parseTable, sortRows } from './csv.js';

describe('parsing CSV', () => {
  it('reads plain rows', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps a delimiter, a doubled quote and a line break inside a quoted cell', () => {
    const rows = parseCsv('name,note\n"Smith, J","said ""hi""\nthen left"\nx,y');
    expect(rows).toEqual([
      ['name', 'note'],
      ['Smith, J', 'said "hi"\nthen left'],
      ['x', 'y'],
    ]);
  });

  it('handles CRLF, a byte-order mark and no trailing newline', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('keeps empty cells and a quoted empty string', () => {
    expect(parseCsv('a,,c\n"",x,')).toEqual([
      ['a', '', 'c'],
      ['', 'x', ''],
    ]);
  });

  it('reads TSV and guesses the delimiter', () => {
    expect(guessDelimiter('a\tb\tc', 'data.tsv')).toBe('\t');
    expect(guessDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(parseTable('a\tb\n1\t"x\ty"', 'data.tsv').rows).toEqual([['1', 'x\ty']]);
  });

  it('stops at the row cap and says so', () => {
    const t = parseTable('h\n1\n2\n3\n4\n', 'x.csv', 2);
    expect(t.rows).toEqual([['1'], ['2']]);
    expect(t.truncated).toBe(true);
  });

  it('sorts numbers as numbers and puts blanks last', () => {
    const rows = [['10'], ['$9'], [''], ['1,200'], ['-3']];
    expect(isNumericColumn(rows, 0)).toBe(true);
    expect(sortRows(rows, 0, 'asc').map((r) => r[0])).toEqual(['-3', '$9', '10', '1,200', '']);
    expect(sortRows(rows, 0, 'desc').map((r) => r[0])).toEqual(['1,200', '10', '$9', '-3', '']);
    expect(sortRows([['b'], ['A'], ['c']], 0, 'asc').map((r) => r[0])).toEqual(['A', 'b', 'c']);
  });
});
