import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SkillVersion } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { changeLine, versionWho } from './SkillHistory.js';
import { ReplayReportView } from './ReplayReport.js';
import { DiffView } from './DiffView.js';

const v = (n: number, body: string, o: Partial<SkillVersion> = {}): SkillVersion => ({
  id: `skv_${n}`,
  skillId: 'skl',
  n,
  title: 'Notes',
  description: 'd',
  body,
  createdAt: '2026-10-11T12:00:00.000Z',
  createdBy: null,
  source: 'user',
  improvementId: null,
  ...o,
});

describe('a skill\'s history', () => {
  it('says who or what made each version', () => {
    const bots = [{ id: 'bot_ops', name: 'Ops' }];
    expect(versionWho(v(1, ''), bots)).toBe('You');
    expect(versionWho(v(1, '', { createdBy: 'Sam' }), bots)).toBe('Sam');
    expect(versionWho(v(1, '', { createdBy: 'Owner' }), bots, 'Owner')).toBe('You');
    expect(versionWho(v(1, '', { source: 'distill', createdBy: 'bot_ops' }), bots)).toBe('Distilled by Ops');
    expect(versionWho(v(1, '', { source: 'restore' }), bots)).toBe('Restored');
    expect(versionWho(v(1, '', { source: 'improvement' }), bots)).toBe('Improvement');
    expect(versionWho(v(1, '', { source: 'import' }), bots)).toBe('Imported');
  });

  it('names a change by its first line', () => {
    expect(changeLine(undefined, v(1, '# Notes\nKeep it short.'))).toBe('Notes');
    expect(changeLine(v(1, 'Keep it short.'), v(2, 'Keep it short.\nSign off with "Best, Brandon"'))).toBe('Sign off with "Best, Brandon"');
    expect(changeLine(v(1, 'a\nb'), v(2, 'a'))).toBe('Removed: b');
    expect(changeLine(v(1, 'a'), v(2, 'a', { description: 'new' }))).toBe('Changed when to use it');
  });

  it('a quiet diff draws a removed line without red', () => {
    const html = renderToStaticMarkup(<DiffView detail={'--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n'} tone="quiet" />);
    expect(html).toContain('diff--quiet');
  });
});

describe('the replay report', () => {
  it('shows the totals, each case side by side, the checks and the judge, and no red', async () => {
    const t = new FixtureTransport();
    const report = await t.request('replay.run', {
      botId: 'bot_repo',
      change: { kind: 'skill', skillId: 'skl_release_notes', body: 'Sign off with "Thanks, team"' },
    });
    const html = renderToStaticMarkup(<ReplayReportView report={report} candidateLabel="With your edit" />);
    expect(html).toContain('Better in 2 of 3 · $0.03');
    expect(html.match(/class="replay__case"/g)).toHaveLength(3);
    expect(html).toContain('As it was');
    expect(html).toContain('With your edit');
    expect(html).toContain('Includes “thanks, team”');
    expect(html).toContain('B follows the correction');
    expect(html).not.toMatch(/danger/);
  });

  it('says plainly when there was nothing to test against', () => {
    const html = renderToStaticMarkup(
      <ReplayReportView
        report={{ id: 'r', botId: 'b', change: { kind: 'memory', scope: 'bot', scopeId: null, text: 'x' }, cases: [], better: 0, worse: 0, ties: 0, costUsd: 0, note: 'No past runs to test against.', createdAt: 0 }}
      />,
    );
    expect(html).toContain('No past runs to test against');
    expect(html).not.toContain('replay__case"');
  });

  it('the fixture answers history and diff', async () => {
    const t = new FixtureTransport();
    const { versions } = await t.request('skill.versions', { skillId: 'skl_release_notes' });
    expect(versions.map((x) => x.n)).toEqual([3, 2, 1]);
    const { diff } = await t.request('skill.diff', { skillId: 'skl_release_notes', a: 1, b: 3 });
    expect(diff).toMatch(/^\+/m);
  });
});
