import { describe, expect, it } from 'vitest';
import { resolveToolName, unknownToolText } from './wire.js';

const local = ['add_rows', 'query_table', 'upsert_rows', 'list_tables', 'remember'];
const remote = [
  { wireName: 'browser__web_search', server: 'browser', tool: 'web_search' },
  { wireName: 'browser__web_fetch', server: 'browser', tool: 'web_fetch' },
  { wireName: 'github__search_issues', server: 'github', tool: 'search_issues' },
  { wireName: 'gitlab__search_issues', server: 'gitlab', tool: 'search_issues' },
];

describe('resolveToolName', () => {
  it('keeps an exact name', () => {
    expect(resolveToolName('add_rows', local, remote)).toBe('add_rows');
    expect(resolveToolName('browser__web_search', local, remote)).toBe('browser__web_search');
  });

  it('reads the prefixes models guess for the harness tools (Brandon, 2026-10-07)', () => {
    for (const guess of ['local_add_rows', 'local/add_rows', 'local__add_rows', 'harness/add_rows', 'harness_add_rows', 'functions.add_rows']) {
      expect(resolveToolName(guess, local, remote)).toBe('add_rows');
    }
  });

  it('reads a connector tool with another separator, or bare when only one server has it', () => {
    expect(resolveToolName('browser/web_search', local, remote)).toBe('browser__web_search');
    expect(resolveToolName('browser.web_fetch', local, remote)).toBe('browser__web_fetch');
    expect(resolveToolName('browser_web_search', local, remote)).toBe('browser__web_search');
    expect(resolveToolName('web_search', local, remote)).toBe('browser__web_search');
  });

  it('refuses to guess between two tools', () => {
    expect(resolveToolName('search_issues', local, remote)).toBeNull();
    expect(resolveToolName('delete_everything', local, remote)).toBeNull();
    expect(resolveToolName('', local, remote)).toBeNull();
  });

  it('ignores case only when one tool is left', () => {
    expect(resolveToolName('Add_Rows', local, remote)).toBe('add_rows');
  });
});

describe('unknownToolText', () => {
  it('says a Lobstack tool missing from this run is the run’s limit, and names the close ones', () => {
    const text = unknownToolText('delete_rows', local, remote);
    expect(text).toMatch(/^No tool named delete_rows in this session\./);
    expect(text).toMatch(/one of Lobstack's own tools, but this run was not given it/);
    expect(text).toMatch(/similar names: .*add_rows/);
  });

  it('never claims a stranger is ours', () => {
    const text = unknownToolText('frobnicate', local, remote);
    expect(text).not.toMatch(/Lobstack's own/);
    expect(text).toMatch(/exact name/);
  });
});
