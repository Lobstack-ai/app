import { describe, expect, it } from 'vitest';
import {
  TABLE_LIMITS,
  TableError,
  cleanOptions,
  coerceCell,
  coerceCells,
  csvField,
  csvToRows,
  parseCsv,
  queryRows,
  tableToCsv,
  type TableColumn,
  type TableRow,
} from './tables.js';

const col = (id: string, type: TableColumn['type'], options: string[] = []): TableColumn => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  type,
  options,
});

const COLS: TableColumn[] = [
  col('name', 'text'),
  col('value', 'number'),
  col('due', 'date'),
  col('stage', 'select', ['New', 'Won', 'Lost']),
  col('paid', 'checkbox'),
  col('site', 'url'),
  col('email', 'email'),
];

const row = (id: string, cells: TableRow['cells']): TableRow => ({
  id,
  tableId: 't',
  cells,
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
});

describe('cell types', () => {
  const c = (id: string) => COLS.find((x) => x.id === id)!;

  it('accepts what each type means, in the forms people and bots write it', () => {
    expect(coerceCell(c('name'), 'Acme')).toBe('Acme');
    expect(coerceCell(c('value'), '1,250.50')).toBe(1250.5);
    expect(coerceCell(c('value'), 7)).toBe(7);
    expect(coerceCell(c('due'), '2026-09-30')).toBe('2026-09-30');
    expect(coerceCell(c('due'), '2026-09-30T12:00:00Z')).toBe('2026-09-30');
    expect(coerceCell(c('stage'), 'won')).toBe('Won');
    expect(coerceCell(c('paid'), 'yes')).toBe(true);
    expect(coerceCell(c('paid'), false)).toBe(false);
    expect(coerceCell(c('site'), 'https://acme.example/pricing')).toBe('https://acme.example/pricing');
    expect(coerceCell(c('email'), ' dan@acme.example ')).toBe('dan@acme.example');
  });

  it('stores empty as null, for every type', () => {
    for (const column of COLS) {
      expect(coerceCell(column, '')).toBeNull();
      expect(coerceCell(column, null)).toBeNull();
      expect(coerceCell(column, undefined)).toBeNull();
    }
  });

  it('refuses what a type does not mean, naming the column', () => {
    const cases: Array<[string, unknown]> = [
      ['value', 'twelve'],
      ['value', true],
      ['due', '2026-02-30'],
      ['due', 'next tuesday'],
      ['stage', 'Maybe'],
      ['paid', 'perhaps'],
      ['site', 'javascript:alert(1)'],
      ['site', 'not a link'],
      ['email', 'dan at acme'],
      ['name', { nested: true }],
    ];
    for (const [id, value] of cases) {
      expect(() => coerceCell(c(id), value), `${id} ${String(value)}`).toThrow(TableError);
    }
    expect(() => coerceCell(c('value'), 'x')).toThrow(/"Value"/);
  });

  it('caps a cell at its length', () => {
    expect(() => coerceCell(c('name'), 'x'.repeat(TABLE_LIMITS.cellChars + 1))).toThrow(/at most/);
    expect(coerceCell(c('name'), 'x'.repeat(TABLE_LIMITS.cellChars))).toHaveLength(TABLE_LIMITS.cellChars);
  });

  it('addresses columns by name or id, and refuses one that is not there', () => {
    expect(coerceCells(COLS, { Name: 'Acme', value: 3 })).toEqual({ name: 'Acme', value: 3 });
    expect(() => coerceCells(COLS, { Status: 'won' })).toThrow(/no column called "Status".*Name, Value/);
  });

  it('tidies choices and caps them', () => {
    expect(cleanOptions([' New ', 'New', '', 'Won'])).toEqual(['New', 'Won']);
    expect(() => cleanOptions(Array.from({ length: 51 }, (_, i) => `o${i}`))).toThrow(TableError);
  });
});

describe('querying rows', () => {
  const rows = [
    row('r1', { name: 'Acme', value: 1200, stage: 'Won', paid: true }),
    row('r2', { name: 'Globex', value: 300, stage: 'New' }),
    row('r3', { name: 'Initech', value: 5000, stage: 'Lost', paid: false }),
    row('r4', { name: 'Hooli', stage: 'New' }),
  ];

  it('filters by type, not by text', () => {
    const ids = (q: Parameters<typeof queryRows>[2]) => queryRows(COLS, rows, q).rows.map((r) => r.id);
    expect(ids({ filters: [{ column: 'Value', op: 'gt', value: '1,000' }] })).toEqual(['r1', 'r3']);
    expect(ids({ filters: [{ column: 'stage', op: 'is', value: 'new' }] })).toEqual(['r2', 'r4']);
    expect(ids({ filters: [{ column: 'paid', op: 'is', value: 'yes' }] })).toEqual(['r1']);
    expect(ids({ filters: [{ column: 'value', op: 'empty' }] })).toEqual(['r4']);
    expect(ids({ filters: [{ column: 'name', op: 'contains', value: 'EX' }] })).toEqual(['r2']);
    expect(ids({ search: 'new hoo' })).toEqual(['r4']);
  });

  it('sorts with empties last either way, and pages', () => {
    const asc = queryRows(COLS, rows, { sort: { column: 'value', direction: 'asc' } });
    expect(asc.rows.map((r) => r.id)).toEqual(['r2', 'r1', 'r3', 'r4']);
    const desc = queryRows(COLS, rows, { sort: { column: 'value', direction: 'desc' }, limit: 2 });
    expect(desc.rows.map((r) => r.id)).toEqual(['r3', 'r1']);
    expect(desc.total).toBe(4);
  });

  it('refuses a filter on a column that does not exist', () => {
    expect(() => queryRows(COLS, rows, { filters: [{ column: 'Owner', op: 'is', value: 'x' }] })).toThrow(
      TableError,
    );
  });
});

describe('CSV', () => {
  it('round-trips a table, commas, quotes and line breaks included', () => {
    const rows = [
      row('r1', { name: 'Acme, Inc.', value: 1200, due: '2026-10-01', stage: 'Won', paid: true }),
      row('r2', { name: 'Say "hi"\nthen go', email: 'a@b.co' }),
    ];
    const csv = tableToCsv(COLS, rows);
    const back = csvToRows(COLS, csv);
    expect(back.unknownHeaders).toEqual([]);
    expect(back.rows).toEqual([
      { name: 'Acme, Inc.', value: 1200, due: '2026-10-01', stage: 'Won', paid: true, site: null, email: null },
      {
        name: 'Say "hi"\nthen go',
        value: null,
        due: null,
        stage: null,
        paid: null,
        site: null,
        email: 'a@b.co',
      },
    ]);
  });

  it('neutralises a cell a spreadsheet would run as a formula, and undoes it on import', () => {
    expect(csvField('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvField(-5)).toBe('-5');
    const csv = tableToCsv(COLS, [row('r', { name: '=1+1' })]);
    expect(csvToRows(COLS, csv).rows[0]!.name).toBe('=1+1');
  });

  it('names the line of a cell that does not fit', () => {
    expect(() => csvToRows(COLS, 'Name,Value\nAcme,12\nGlobex,lots\n')).toThrow(/Line 3: "Value"/);
  });

  it('reports headers the table does not have', () => {
    expect(csvToRows(COLS, 'Name,Owner\nAcme,Dan\n').unknownHeaders).toEqual(['Owner']);
  });

  it('reads CRLF, a byte-order mark and a missing final newline', () => {
    expect(parseCsv('﻿a,b\r\n1,"2\r\n3"\r\n4,5')).toEqual([
      ['a', 'b'],
      ['1', '2\r\n3'],
      ['4', '5'],
    ]);
  });
});
