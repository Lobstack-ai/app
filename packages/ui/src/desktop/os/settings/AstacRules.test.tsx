import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AstacRule, AstacRulesView } from '@harness/core';
import { RuleList } from './AstacRules.js';

const rule = (x: Partial<AstacRule>): AstacRule => ({ name: 'Quiet', about: 'send email', lines: [{ refuse: true, words: 'always', code: '' }], code: '', over: [], unseen: [], stopped: 0, ...x });
const draw = (v: Partial<AstacRulesView>): string => renderToStaticMarkup(<RuleList view={{ rules: [], problem: null, holds: [], ...v }} onOpen={() => undefined} onClear={() => undefined} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

describe('Rules for Your Astac Agents', () => {
  it('says what each does and how often it did', () => {
    expect(draw({ rules: [rule({ stopped: 3 })] })).toBe('|Quiet|Send email · Stopped 3 this month|Stops|');
    expect(draw({ rules: [rule({ lines: [{ refuse: false, words: null, code: '' }], over: ['A', 'B'] })] })).toBe('|Quiet|Send email · Over A and B|Asks First|');
    expect(draw({ rules: [rule({ lines: [{ refuse: false, words: null, code: '' }, { refuse: true, words: null, code: '' }] })] })).toContain('Nothing stopped this month|Stops or Asks');
  });
  it('has something to say when there are none, and when they can’t be read', () => {
    expect(draw({})).toContain('No rules yet');
    expect(draw({ problem: 'Line 1: what?' })).toContain('your Astac agents won’t run|Line 1: what?|Delete Them All');
  });
});
