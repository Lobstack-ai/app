import { describe, expect, it } from 'vitest';
import { meterReading } from './PlanUsage.js';

describe('Spend › Plan and usage meter', () => {
  it('shows a paid plan’s included usage as a share used, with when it resets', () => {
    const r = meterReading({ welcome: null, weekly: null, included: { usd: 10, usedUsd: 3.2, resetsAt: '2026-11-01T00:00:00Z' }, creditUsd: 25, topUps: true });
    expect(r).toMatchObject({ label: 'Included with your plan', detail: '$3.20 of $10', resets: 'Resets Nov 1' });
    expect(Math.round(r!.used * 100)).toBe(32);
  });

  it('falls back to the free credit, and to nothing', () => {
    expect(meterReading({ welcome: { remainingUsd: 4, expiresAt: null }, weekly: null, included: null, creditUsd: null, topUps: false })).toMatchObject({
      label: 'Free credit',
      detail: '$4 of $5 left',
    });
    expect(meterReading(null)).toBeNull();
    expect(meterReading({ welcome: null, weekly: null, included: null, creditUsd: 3, topUps: true })).toBeNull();
  });
});
