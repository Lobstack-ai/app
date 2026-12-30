import { describe, expect, it } from 'vitest';
import { joinNames, teamWording, worksTogether } from './teamRun.js';

describe('teamWording: ordered, parallel, or not sure', () => {
  it('reads "then", "after", "once … is done" and "first" as ordered', () => {
    expect(teamWording('find 50 businesses, then plan what we build')).toBe('ordered');
    expect(teamWording('review the draft after it is written')).toBe('ordered');
    expect(teamWording('once the list is done, write the emails')).toBe('ordered');
    expect(teamWording('first pull the invoices and reconcile them')).toBe('ordered');
  });

  it('reads "both", "each", "together" as parallel, and beats nothing ordered', () => {
    expect(teamWording('can you both look at the pricing page')).toBe('parallel');
    expect(teamWording('each give me your top three risks')).toBe('parallel');
    expect(teamWording('work on this together')).toBe('parallel');
    expect(teamWording('both of you, then tell me')).toBe('ordered');
  });

  it('reads "and" as parallel only when nothing after it points back at a result', () => {
    expect(teamWording('check the books and check the open deals')).toBe('parallel');
    /* The relay bug: the second part builds on "them". */
    expect(teamWording('source 50 businesses and plan what we build for them')).toBe('unclear');
    expect(teamWording('write the summary to notes.md, and review it')).toBe('unclear');
  });

  it('is unclear with no connective at all', () => {
    expect(teamWording('what do you two make of this?')).toBe('unclear');
  });
});

describe('worksTogether: ordered wording wins, then the model, then the wording', () => {
  it('relays ordered wording whatever the model says', () => {
    expect(worksTogether('do this, then that', true)).toBe(false);
  });
  it('takes the model’s word when the wording is not ordered', () => {
    expect(worksTogether('what do you two make of this?', true)).toBe(true);
    expect(worksTogether('check the books and check the deals', false)).toBe(false);
  });
  it('without the model, only clearly parallel wording is a team', () => {
    expect(worksTogether('check the books and check the deals', null)).toBe(true);
    expect(worksTogether('what do you two make of this?', null)).toBe(false);
  });
});

describe('joinNames', () => {
  it('says names the way a person would', () => {
    expect(joinNames(['Ledger'])).toBe('Ledger');
    expect(joinNames(['Ledger', 'Pipeline'])).toBe('Ledger and Pipeline');
    expect(joinNames(['Ledger', 'Pipeline', 'Triage'])).toBe('Ledger, Pipeline and Triage');
  });
});
