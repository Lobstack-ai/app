import { describe, expect, it } from 'vitest';
import type { Step, ToolCall } from '@harness/core';
import { callDetail, describeBrowserCall, glyphFor, shortAgo, shotsOf, stepTo } from './browserSteps.js';

const call = (tool: string, args: Record<string, unknown>, result: string | null, ok: boolean | null = true) => ({
  tool,
  argsJson: JSON.stringify(args),
  resultJson: result === null ? null : JSON.stringify({ content: [{ type: 'text', text: result }] }),
  ok,
});

describe('a browser step, in words', () => {
  it('names what was clicked from the browser’s own sentence', () => {
    expect(describeBrowserCall(call('browser_click', { ref: 7 }, 'Clicked [7] button "Sign in". Now at https://x.example/home.'))).toBe('Clicked “Sign in”');
    expect(describeBrowserCall(call('browser_click', { ref: 7 }, null))).toBe('Clicked on the page');
  });

  it('says what was typed and where, as it was stored', () => {
    expect(describeBrowserCall(call('browser_type', { ref: 3, text: 'Sep 29' }, 'Typed "Sep 29" into [3] textbox "Date".'))).toBe('Typed “Sep 29” into Date');
    // The daemon withheld a secret-looking value; the label says so by not quoting it.
    expect(describeBrowserCall(call('browser_type', { ref: 3, text: '[withheld]' }, 'Typed [withheld] into [3] textbox "Card note".'))).toBe('Typed “[withheld]” into Card note');
  });

  it('opens, chooses, goes back and reloads', () => {
    expect(describeBrowserCall(call('browser_navigate', { url: 'https://www.example.com/a' }, 'ok'))).toBe('Opened example.com');
    expect(describeBrowserCall(call('browser_navigate', { url: 'example.com' }, 'ok'))).toBe('Opened example.com');
    expect(describeBrowserCall(call('browser_select', { ref: 4, value: 'Settled' }, 'ok'))).toBe('Chose “Settled”');
    expect(describeBrowserCall(call('browser_back', {}, 'Went back.'))).toBe('Went back');
    expect(describeBrowserCall(call('browser_reload', {}, 'Reloaded.'))).toBe('Reloaded the page');
  });

  it('accepts the tool however the engine named it, and says when it failed', () => {
    expect(describeBrowserCall(call('mcp__browser__browser_back', {}, null))).toBe('Went back');
    expect(describeBrowserCall(call('browser/browser_navigate', { url: 'https://a.example' }, 'Refused', false))).toBe('Opened a.example · did not work');
  });

  it('has a glyph for each kind of step', () => {
    expect(glyphFor('browser_click')).toBe('click');
    expect(glyphFor('browser/browser_type')).toBe('type');
    expect(glyphFor('browser_new_tab')).toBe('open');
    expect(glyphFor('browser_find')).toBe('look');
    expect(glyphFor('browser_signin_required')).toBe('ask');
    expect(glyphFor('something_else')).toBe('other');
  });
});

describe('the detail under a picture', () => {
  it('names the element, shows what was sent, and leaves the bot’s element numbers out', () => {
    const d = callDetail(call('browser_select', { ref: 12, value: 'Settled' }, 'Chose "Settled" in [12] combobox "Status".'));
    expect(d).toEqual([
      { name: 'Element', value: 'dropdown “Status”', code: false },
      { name: 'Choice', value: 'Settled', code: true },
      { name: 'Result', value: 'Chose "Settled" in combobox "Status".', code: false },
    ]);
    expect(JSON.stringify(d)).not.toContain('12');
  });

  it('says Enter was pressed when it was', () => {
    const d = callDetail(call('browser_type', { ref: 2, text: 'q3 revenue', submit: true }, 'Typed "q3 revenue" into [2] searchbox "Search" and pressed Enter.'));
    expect(d.map((x) => x.name)).toEqual(['Element', 'Typed', 'Then', 'Result']);
    expect(d[0]?.value).toBe('search field “Search”');
  });
});

describe('a run’s pictures', () => {
  const step = (id: string, ordinal: number, sha: string | null): Step =>
    ({ id, runId: 'r', ordinal, kind: 'tool', summary: 'browser/browser_click', screenshotSha: sha }) as Step;
  const tc = (stepId: string, label: string): ToolCall =>
    ({ id: `tc_${stepId}`, stepId, runId: 'r', server: 'browser', tool: 'browser_click', argsJson: '{"ref":1}', resultJson: JSON.stringify(`Clicked [1] button "${label}".`), ok: true }) as ToolCall;

  it('keeps only steps with a picture, in order, each with its label', () => {
    const shots = shotsOf([step('c', 3, 'sha3'), step('a', 1, 'sha1'), step('b', 2, null)], [tc('a', 'One'), tc('c', 'Three')]);
    expect(shots.map((s) => [s.sha, s.label])).toEqual([
      ['sha1', 'Clicked “One”'],
      ['sha3', 'Clicked “Three”'],
    ]);
  });

  it('steps through and stops at either end', () => {
    expect(stepTo(0, -1, 6)).toBe(0);
    expect(stepTo(2, 1, 6)).toBe(3);
    expect(stepTo(5, 1, 6)).toBe(5);
    expect(stepTo(3, -1, 6)).toBe(2);
    expect(stepTo(0, 1, 0)).toBe(0);
  });
});

describe('the step strip’s ages', () => {
  const now = Date.parse('2026-10-02T12:00:00Z');
  it('says now, then seconds, minutes, hours', () => {
    expect(shortAgo('2026-10-02T11:59:58Z', now)).toBe('now');
    expect(shortAgo('2026-10-02T11:59:48Z', now)).toBe('12s');
    expect(shortAgo('2026-10-02T11:56:00Z', now)).toBe('4m');
    expect(shortAgo('2026-10-02T09:30:00Z', now)).toBe('2h');
  });
});
