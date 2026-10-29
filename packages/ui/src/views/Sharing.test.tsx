import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PackImportSummary } from '@harness/core';
import { PackPreview, afterLines, countWords } from './Sharing.js';

const summary: PackImportSummary = {
  source: { name: 'Lobstack Eng', exportedBy: 'Maaz', exportedAt: '2026-09-29T12:00:00.000Z' },
  entries: [
    { itemId: 'shr_1', kind: 'bot', name: 'Coder', action: 'add', detail: null },
    { itemId: 'shr_2', kind: 'bot', name: 'Reviewer', action: 'add', detail: null },
    { itemId: 'shr_3', kind: 'skill', name: 'Code review', action: 'unchanged', detail: 'Already here.' },
    { itemId: 'shr_4', kind: 'routine', name: 'Daily report', action: 'add', detail: 'Arrives switched off.' },
  ],
  suggestions: [
    {
      id: 'shr_1@1:approvalPolicy',
      itemId: 'shr_1',
      itemKind: 'bot',
      itemName: 'Coder',
      version: 1,
      field: 'approvalPolicy',
      from: 'ask_on_write',
      to: 'auto',
      patch: { approvalPolicy: 'auto' },
      message: 'Maaz set Coder to Never ask.',
      applyLabel: 'Apply here',
      keepLabel: 'Keep asking',
    },
  ],
  accepted: [],
  needs: [{ key: 'github', label: 'GitHub', bots: ['Coder', 'Reviewer'], line: '2 bots need GitHub: connect yours' }],
  missingSkills: [],
  fromLibrary: [],
  repoBots: ['Coder'],
  switchedOff: ['Daily report'],
};

describe('the import preview', () => {
  const html = renderToStaticMarkup(
    <PackPreview
      filename="lobstack-eng.lobstack.json"
      summary={summary}
      yes={new Set()}
      onChoose={() => undefined}
      busy={false}
      onImport={() => undefined}
      onCancel={() => undefined}
    />,
  );

  it('says where the file came from and what will be added', () => {
    expect(html).toContain('From “Lobstack Eng” · exported by Maaz');
    expect(html).toContain('Will be added');
    expect(html).toContain('Coder');
    expect(html).toContain('Already here and unchanged: 1 skill.');
  });

  it('puts loosening to the person, starting on keep', () => {
    expect(html).toContain('Maaz set Coder to Never ask.');
    expect(html).toMatch(/aria-checked="true"[^>]*>Keep asking</);
    expect(html).toMatch(/aria-checked="false"[^>]*>Apply here</);
  });

  it('lists what needs connecting', () => {
    expect(html).toContain('2 bots need GitHub: connect yours');
    expect(html).toContain('Coder works on a repository: pick yours');
    expect(html).toContain('Daily report arrives switched off.');
  });
});

describe('the words', () => {
  it('counts by kind', () => {
    expect(countWords(summary.entries)).toBe('2 agents, 1 skill and 1 schedule');
    expect(countWords([])).toBe('nothing');
  });

  it('says what is left to do', () => {
    expect(afterLines({ ...summary, switchedOff: ['a', 'b'], missingSkills: ['x'] })).toEqual([
      '2 bots need GitHub: connect yours',
      'Coder works on a repository: pick yours',
      '2 schedules and events arrive switched off. Turn them on when you want them to run here.',
      'No skill called x is here or in the library',
    ]);
  });
});
