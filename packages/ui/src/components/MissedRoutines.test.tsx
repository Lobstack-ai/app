import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Routine, RoutineMiss } from '@harness/core';
import { MISSED_COUNT_CAP } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { MissedRoutines, describeMiss } from './MissedRoutines.js';

const miss = (patch: Partial<RoutineMiss> = {}): RoutineMiss => ({
  id: 'rms_1',
  routineId: 'rtn_1',
  occurrences: 5,
  firstAt: new Date(2026, 8, 20, 9).toISOString(),
  lastAt: new Date(2026, 8, 20, 13).toISOString(),
  detectedAt: new Date(2026, 8, 20, 13, 15).toISOString(),
  resolvedAt: null,
  resolution: null,
  ...patch,
});

function render(misses: RoutineMiss[]): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    routines: [{ id: 'rtn_1', name: 'Hourly digest' } as Routine],
    missedRoutines: misses,
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <MissedRoutines />
    </RuntimeProvider>,
  );
}

describe('the missed-routines notice', () => {
  it('names each routine, how many times it was missed, and when', () => {
    const html = render([miss()]);
    expect(html).toContain('1 schedule was missed while the app was closed');
    expect(html).toContain('Hourly digest');
    expect(html).toContain('Missed 5 times');
    expect(html).toContain('Run now');
    // It says plainly that nothing ran behind the person's back.
    expect(html).toContain('Nothing was run for them');
  });

  it('shows nothing when nothing was missed', () => {
    expect(render([])).toBe('');
  });

  it('says "or more" at the cap rather than a precise-looking number', () => {
    expect(describeMiss(miss({ occurrences: MISSED_COUNT_CAP }))).toMatch(/or more times/);
    expect(describeMiss(miss({ occurrences: 1, lastAt: miss().firstAt }))).toMatch(/^Missed once, /);
  });
});
