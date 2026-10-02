import { describe, expect, it } from 'vitest';
import {
  LOCAL_SERVER,
  LOOKUP_TOOLS,
  PERSON_ONLY,
  TOOL_FAMILIES,
  allowedUnder,
  familyOf,
  restrictionSection,
  toolsSection,
  widenAllowlist,
} from './toolFamilies.js';
import { composeSystemPrompt } from './prompt.js';

const h = (t: string): string => `${LOCAL_SERVER}/${t}`;

describe('the families', () => {
  it('puts every tool in exactly one family', () => {
    const all = TOOL_FAMILIES.flatMap((f) => f.tools);
    expect(new Set(all).size).toBe(all.length);
    expect(familyOf('upsert_rows')?.id).toBe('tables');
    expect(familyOf('nope')).toBeUndefined();
  });

  it('keeps job tools out of the lookups, so a planning run cannot submit work', () => {
    expect(LOOKUP_TOOLS).not.toContain('submit_for_review');
    expect(LOOKUP_TOOLS).not.toContain('plan_progress');
    // Every lookup is a listed tool.
    for (const t of LOOKUP_TOOLS) expect(familyOf(t), t).toBeDefined();
  });
});

describe('widenAllowlist', () => {
  it('gives a routine that read a table the row writes, and nothing destructive', () => {
    const out = widenAllowlist([h('query_table'), 'browser/web_search']);
    expect(out).toEqual([h('query_table'), 'browser/web_search', h('add_rows'), h('upsert_rows'), h('update_rows')]);
    expect(out).not.toContain(h('delete_rows'));
    expect(out).not.toContain(h('create_table'));
    expect(out).not.toContain(h('remove_column'));
  });

  it('gives a routine that posted a file add_part, so a long one can be posted', () => {
    expect(widenAllowlist([h('post_document')])).toEqual([h('post_document'), h('add_part')]);
  });

  it('adds nothing to a run that used no family with siblings', () => {
    expect(widenAllowlist([h('recall_memory'), 'github/list_issues'])).toEqual([h('recall_memory'), 'github/list_issues']);
  });

  it('only reads its own server: a connector tool called query_table brings nothing', () => {
    expect(widenAllowlist(['postgres/query_table'])).toEqual(['postgres/query_table']);
  });

  it('withholds a sibling the thread tried and did not get', () => {
    expect(widenAllowlist([h('query_table')], [h('add_rows')])).toEqual([h('query_table'), h('upsert_rows'), h('update_rows')]);
  });
});

describe('allowedUnder', () => {
  it('lets every run look things up, and nothing else it was not given', () => {
    const list = [h('post_document')];
    expect(allowedUnder(list, 'list_tables')).toBe(true);
    expect(allowedUnder(list, 'ask_human')).toBe(true);
    expect(allowedUnder(list, 'post_document')).toBe(true);
    expect(allowedUnder(list, 'add_rows')).toBe(false);
    expect(allowedUnder(list, 'submit_for_review')).toBe(false);
  });
});

describe('toolsSection', () => {
  it('names only the families and tools this session has, and says to do the work', () => {
    const text = toolsSection(['query_table', 'add_rows', 'upsert_rows', 'recall_memory']);
    expect(text).toMatch(/^## Your tools/);
    expect(text).toContain('**Tables** (query_table, add_rows, upsert_rows)');
    expect(text).toContain('never ask the person to paste rows in');
    expect(text).toContain('upsert_rows');
    expect(text).toContain('**Memory** (recall_memory)');
    expect(text).not.toContain('**Skills**');
    expect(text).not.toContain('delete_table');
    expect(text).toContain(PERSON_ONLY);
  });

  it('is empty when the session has none of them', () => {
    expect(toolsSection([])).toBe('');
  });
});

describe('restrictionSection', () => {
  it('names what a routine lacks, by family, and how the person gets it', () => {
    const text = restrictionSection({ why: 'routine', name: 'Morning leads', missing: ['add_rows', 'post_to_channel'] });
    expect(text).toContain('the routine "Morning leads"');
    expect(text).toContain('Tables: add_rows');
    expect(text).toContain('People and channels: post_to_channel');
    expect(text).toContain('in an ordinary conversation');
    expect(text).toContain('save the routine again');
  });

  it('tells a planning run the tools come with the approved plan, not from the person', () => {
    const text = restrictionSection({ why: 'planning', missing: ['add_rows'] });
    expect(text).toContain('once the person approves your plan');
    expect(text).toContain('do not ask the person to do those steps themselves');
  });

  it('says nothing when nothing is missing', () => {
    expect(restrictionSection({ why: 'routine', missing: [] })).toBe('');
  });
});

describe('composeSystemPrompt', () => {
  const base = {
    bot: { name: 'Prospecting', role: 'Finds leads', systemPrompt: '', profileMd: '' },
    workspace: { name: 'Acme', knowledgeMd: '' },
    teammates: [],
  };

  it('tells the bot what its tools are for, after how it delivers', () => {
    const prompt = composeSystemPrompt({ ...base, tools: ['post_document', 'add_rows', 'query_table'] });
    expect(prompt).toContain('## Your tools');
    expect(prompt.indexOf('## How you deliver')).toBeLessThan(prompt.indexOf('## Your tools'));
    expect(prompt).not.toContain("## This run's limits");
  });

  it("adds the run's limits when the session has fewer tools", () => {
    const prompt = composeSystemPrompt({
      ...base,
      tools: ['query_table'],
      restriction: { why: 'planning', missing: ['add_rows'] },
    });
    expect(prompt).toContain("## This run's limits");
    expect(prompt).toContain('Not available in this run: Tables: add_rows.');
    expect(prompt.indexOf('## Your tools')).toBeLessThan(prompt.indexOf("## This run's limits"));
  });
});
