import { describe, expect, it } from 'vitest';
import type { WorkflowStep } from '@harness/core';
import {
  approvalSentence,
  CATCH_UP,
  catchUpWords,
  firstLine,
  postsTo,
  routineAsks,
  routineWhen,
  stepTitle,
  triggerAsks,
  triggerWhen,
} from './recipe.js';
import { blankStep } from './steps.js';

const step = (over: Partial<WorkflowStep>): WorkflowStep => ({ ...blankStep('s'), ...over });

describe('the recipe says when', () => {
  const now = new Date(2026, 9, 2, 10, 0); // a Friday

  it('a routine with no schedule runs only when run', () => {
    expect(routineWhen({ scheduleCron: null, timezone: null, enabled: true, nextRunAt: null }, now)).toEqual({
      headline: 'Only when you run it',
      detail: 'No schedule. It waits for Run now.',
    });
  });

  it('a schedule in words, with when it next goes', () => {
    const next = new Date(2026, 9, 5, 8, 0).toISOString();
    const w = routineWhen({ scheduleCron: '0 8 * * 1', timezone: null, enabled: true, nextRunAt: next }, now);
    expect(w.headline).toBe('Every Monday at 08:00');
    expect(w.detail).toBe('Next Monday at 08:00');
  });

  it('an off routine says it will not run, rather than a next time it will not keep', () => {
    const w = routineWhen({ scheduleCron: '30 6 * * 1-5', timezone: null, enabled: false, nextRunAt: new Date(2026, 9, 5, 6, 30).toISOString() }, now);
    expect(w.headline).toBe('Weekdays at 06:30');
    expect(w.detail).toBe('Off, so it will not run until it is turned on');
  });

  it('names the zone only when it is not this window’s', () => {
    const r = { scheduleCron: '0 9 * * *', timezone: 'America/New_York', enabled: true, nextRunAt: null };
    expect(routineWhen(r, now, 'America/New_York').detail).toBeNull();
    expect(routineWhen(r, now, 'America/Chicago').detail).toBe('America/New York time');
  });

  it('a trigger’s source and filter, in words', () => {
    const w = triggerWhen({
      source: 'folder',
      config: { path: '/Invoices', glob: '**/*.pdf', change: 'added' },
      filter: { match: 'all', conditions: [] },
      repoFilter: null,
      actorLogin: null,
    });
    expect(w).toEqual({ headline: 'A file matching **/*.pdf is added in /Invoices', detail: 'Every event, up to its limits' });

    const f = triggerWhen({
      source: 'webhook',
      config: { signature: 'stripe' },
      filter: { match: 'any', conditions: [{ field: 'json.type', op: 'equals', value: 'charge.failed' }, { field: 'json.live', op: 'exists' }] },
      repoFilter: null,
      actorLogin: null,
    });
    expect(f.headline).toBe('A webhook sent to its own lobstack.ai address, signed by Stripe');
    expect(f.detail).toMatch(/^Only when json\.type .+“charge\.failed”, or json\.live /);
  });

  it('a GitHub trigger names its event, its repository and whose it is', () => {
    const w = triggerWhen(
      { source: 'github', config: {}, filter: { match: 'all', conditions: [] }, repoFilter: 'acme/api', actorLogin: 'sam' },
      {},
      'An issue is assigned',
    );
    expect(w.headline).toBe('An issue is assigned on acme/api, for sam');
  });
});

describe('the recipe says what it asks before', () => {
  it('each policy is one plain line', () => {
    expect(approvalSentence('ask_always')).toBe('Asks about everything, reads included');
    expect(approvalSentence('ask_on_write')).toBe('Asks before it changes anything');
    expect(approvalSentence('auto')).toBe('Never asks');
  });

  it('lists only the steps that differ from the bot’s own setting', () => {
    const bots: Record<string, { name: string; approvalPolicy: 'ask_always' | 'ask_on_write' | 'auto' }> = {
      bot_ledger: { name: 'Ledger', approvalPolicy: 'ask_always' },
      bot_same: { name: 'Same', approvalPolicy: 'ask_on_write' },
    };
    const out = routineAsks(
      'Inbox Triage',
      'ask_on_write',
      [
        step({ id: 'a', title: 'Research' }),
        step({ id: 'b', title: 'Add rows', botId: 'bot_ledger' }),
        step({ id: 'c', title: '', approval: 'auto' }),
        step({ id: 'd', title: 'Same policy, other bot', botId: 'bot_same' }),
      ],
      (id) => bots[id],
    );
    expect(out.headline).toBe('Asks before it changes anything');
    expect(out.detail).toBe('Inbox Triage’s own setting');
    expect(out.overrides).toEqual([
      { n: 2, title: 'Add rows', words: 'Asks about everything, reads included, as Ledger does' },
      { n: 3, title: 'Step 3', words: 'Never asks' },
    ]);
  });

  it('a trigger is unattended, and says so with its limits', () => {
    expect(triggerAsks({ maxPerMinute: 6, maxPerDay: 40 })).toEqual({
      headline: 'Nobody is watching, so it only reads and reports',
      detail: 'Anything that would change something is refused and noted. At most 6 a minute and 40 a day.',
    });
  });
});

describe('the recipe says where it posts and what it does about a miss', () => {
  it('a team by its plain name, or the bot’s direct messages', () => {
    expect(postsTo('#sales', 'Ledger').headline).toBe('Sales');
    expect(postsTo('sales', 'Ledger').headline).toBe('Sales');
    expect(postsTo(null, 'Ledger')).toEqual({ headline: 'Ledger’s direct messages', detail: 'A new thread for each run' });
  });

  it('each catch-up policy has a label, a headline and a line; none reads as ask', () => {
    expect(CATCH_UP.map((c) => c.label)).toEqual(['Ask', 'Run once', 'Run all', 'Skip']);
    expect(catchUpWords(undefined)).toEqual(catchUpWords('ask'));
    expect(catchUpWords('once').headline).toBe('Runs once when the computer wakes');
    expect(catchUpWords('all').headline).toBe('Runs every one it missed');
    expect(catchUpWords('skip').headline).toBe('Skips what it missed');
    for (const c of CATCH_UP) expect(c.line.length).toBeGreaterThan(20);
  });
});

describe('steps in words', () => {
  it('a step without a title is named by its place', () => {
    expect(stepTitle({ title: '  ' }, 2)).toBe('Step 3');
    expect(stepTitle({ title: 'Draft emails' }, 2)).toBe('Draft emails');
  });

  it('the first line of an instruction, shortened with an ellipsis', () => {
    expect(firstLine('\n\n  Read the inbox.\nThen file.')).toBe('Read the inbox.');
    expect(firstLine('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});
