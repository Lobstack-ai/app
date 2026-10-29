import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { EMPTY_SCHEDULE, type ScheduleDraft } from '../lib/cron.js';
import { ScheduleBuilder } from './ScheduleBuilder.js';

/** Simple mode offers no raw cron; one already written that way still shows. */
function render(draft: ScheduleDraft, simple: boolean): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', simple });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ScheduleBuilder draft={draft} onChange={() => {}} />
    </RuntimeProvider>,
  );
}

const daily: ScheduleDraft = { ...EMPTY_SCHEDULE, preset: 'daily', time: '09:00' };

describe('the schedule picker', () => {
  it('offers Custom cron and prints the expression in Advanced', () => {
    const html = render(daily, false);
    expect(html).toContain('Custom cron');
    expect(html).toContain('sched__cron');
  });

  it('hides Custom cron and the raw expression in Simple', () => {
    const html = render(daily, true);
    expect(html).not.toContain('Custom cron');
    expect(html).not.toContain('sched__cron');
    expect(html).toContain('Every day at');
  });

  it('still shows a schedule already written as cron in Simple', () => {
    const html = render({ ...EMPTY_SCHEDULE, preset: 'custom', custom: '30 6 * * 1-5' }, true);
    expect(html).toContain('Custom cron');
  });
});
