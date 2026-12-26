import { describe, expect, it } from 'vitest';
import { isSeveral, planByRules, splitJob, stepSends } from './planSteps.js';

describe('a job as steps', () => {
  it('splits what is several things to do', () => {
    expect(splitJob('Find a venue for the offsite, book caterers and invite the team')).toEqual(['Find a venue for the offsite', 'Book caterers', 'Invite the team']);
    expect(splitJob('research the vendors then write a summary.')).toEqual(['Research the vendors', 'Write a summary']);
  });
  it('leaves one thing alone, whatever words are in it', () => {
    for (const t of ['Pay the invoice from Smith and Sons', 'Reply to Priya about Thursday', 'What is due, and when?', 'Compare Fly.io and Railway on price']) expect(isSeveral(t)).toBe(false);
  });
  it('knows a step that sends or pays', () => {
    expect(stepSends('Invite the team')).toBe(true);
    expect(stepSends('Compare the quotes')).toBe(false);
  });
  it('gives each step to the agent whose job it is', () => {
    const m = (id: string, role: string) => ({ id, name: id, role, systemPrompt: '', apps: [] });
    const steps = planByRules('Match the invoices to card spend, research caterers', [m('ledger', 'Bookkeeping, invoices and card spend'), m('scout', 'Research of vendors, caterers and venues')]);
    expect(steps.map((s) => s.botId)).toEqual(['ledger', 'scout']);
  });
});
