import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AstacRule, AstacRulesView } from '@harness/core';
import { COMMANDS_RULE, RuleList, Unseen } from './AstacRules.js';

const rule = (x: Partial<AstacRule>): AstacRule => ({ name: 'Quiet', about: 'send email', lines: [{ refuse: true, words: 'always', code: '' }], code: '', over: [], unseen: [], stopped: 0, ...x });
const draw = (v: Partial<AstacRulesView>): string => renderToStaticMarkup(<RuleList view={{ rules: [], problem: null, holds: [], ...v }} onOpen={() => undefined} onClear={() => undefined} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

describe('Rules for Every Agent', () => {
  it('says what each does and how often it did', () => {
    expect(draw({ rules: [rule({ stopped: 3 })] })).toBe('|Quiet|Send email · Stopped 3 this month|Stops|');
    expect(draw({ rules: [rule({ lines: [{ refuse: false, words: null, code: '' }], over: ['A', 'B'] })] })).toBe('|Quiet|Send email · Over A and B|Asks First|');
    expect(draw({ rules: [rule({ lines: [{ refuse: false, words: null, code: '' }, { refuse: true, words: null, code: '' }] })] })).toContain('Nothing stopped this month|Stops or Asks');
  });
  it('has something to say when there are none, and when they can’t be read', () => {
    expect(draw({})).toContain('No rules yet');
    expect(draw({ problem: 'Line 1: what?' })).toContain('your agents can’t do much until they’re fixed|Line 1: what?|Delete Them All');
  });
  it('says what a rule can’t see, until every command asks', () => {
    const said = (rules: AstacRule[]): string => renderToStaticMarkup(<Unseen view={{ rules, problem: null, holds: [] }} onAsk={() => undefined} />).replace(/<[^>]+>/g, '|');
    expect(said([rule({ unseen: ['Claude', 'Codex'] })])).toContain('Claude and Codex can run commands');
    expect(said([rule({})])).toBe('');
    expect(said([rule({ unseen: ['Claude'] }), rule({ code: COMMANDS_RULE, lines: [{ refuse: false, words: 'always', code: 'ask always' }] })])).toBe('');
    expect(said([rule({ unseen: ['Claude'] }), rule({ code: 'rule "x" {\n  on code.run(c)\n  ask when c == "ls"\n}', lines: [{ refuse: false, words: 'x', code: '' }] })])).not.toBe('');
  });
});
