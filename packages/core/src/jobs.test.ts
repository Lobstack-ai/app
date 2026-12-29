import { describe, expect, it } from 'vitest';
import { cleanPlan } from './jobs.js';

describe('a plan from a small model', () => {
  it('keeps the steps, and not the title, the question or the time among them', () => {
    const plan = cleanPlan({ summary: 'A draft', steps: ['**Proposed plan:**', '1. Read the notes', '- [ ] Draft the `email`', 'Estimate: 5 minutes.', 'Approve?'] });
    expect(plan.steps.map((s) => s.text)).toEqual(['Read the notes', 'Draft the email']);
    expect(plan.estimate).toBe('5 minutes');
  });
  it('leaves a real step that only sounds like one', () => {
    expect(cleanPlan({ steps: ['Approve the invoices over $500', '2026 totals by month', 'Time each query'] }).steps).toHaveLength(3);
  });
});
