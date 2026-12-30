import { describe, expect, it } from 'vitest';
import { ruleAgainst, workspaceRuleOf } from './workspaceRule.js';

describe('a rule for every agent, on a card', () => {
  it('is read off the row, and nothing else is taken for one', () => {
    expect(workspaceRuleOf({ detailJson: '{"workspaceRule":"No email"}' })).toBe('No email');
    for (const detailJson of [null, '', '{', 'null', '{"ruleId":"x"}', '{"workspaceRule":3}']) expect(workspaceRuleOf({ detailJson })).toBeNull();
  });
  it('is named in the refusal of a yes', () => {
    expect(ruleAgainst('Your rule "No "big" payments" doesn\'t allow this')).toBe('No "big" payments');
    expect(ruleAgainst('Your rule "X" couldn\'t be worked out for this, so it wasn\'t done.')).toBe('X');
    expect(ruleAgainst('That approval has already been decided')).toBeNull();
  });
});
