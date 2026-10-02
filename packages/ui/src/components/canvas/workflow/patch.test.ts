import { describe, expect, it } from 'vitest';
import type { Routine, Trigger } from '@harness/core';
import { routineDraft, routinePatch, triggerFields, triggerPatch } from './patch.js';
import { splitIntoSteps } from './steps.js';

const routine: Routine = {
  id: 'rtn_1',
  botId: 'bot_a',
  name: 'Sweep',
  instructionMd: 'Read the inbox.',
  toolAllowlist: [],
  sourceThreadId: null,
  scheduleCron: '30 6 * * 1-5',
  timezone: 'Europe/London',
  postChannelId: null,
  enabled: true,
  lastRunAt: null,
  nextRunAt: null,
  createdAt: '2026-09-01T00:00:00.000Z',
};

describe('saving a routine sends only what changed', () => {
  it('an untouched draft is an empty patch, including a routine from before steps and catch-up existed', () => {
    expect(routinePatch(routine, routineDraft(routine), 'Europe/Paris')).toEqual({});
    expect(routinePatch({ ...routine, steps: [], catchUp: 'ask' }, routineDraft(routine), null)).toEqual({});
  });

  it('one field changed is one field sent', () => {
    expect(routinePatch(routine, { ...routineDraft(routine), catchUp: 'once' }, null)).toEqual({ catchUp: 'once' });
    expect(routinePatch(routine, { ...routineDraft(routine), postChannelId: 'ch_sales' }, null)).toEqual({ postChannelId: 'ch_sales' });
    expect(routinePatch(routine, { ...routineDraft(routine), botId: 'bot_b' }, null)).toEqual({ botId: 'bot_b' });
  });

  it('a new schedule carries the saving window’s zone; an untouched one keeps its own', () => {
    expect(routinePatch(routine, { ...routineDraft(routine), scheduleCron: '0 8 * * 1' }, 'America/Chicago')).toEqual({
      scheduleCron: '0 8 * * 1',
      timezone: 'America/Chicago',
    });
    expect(routinePatch(routine, { ...routineDraft(routine), name: 'Morning sweep' }, 'America/Chicago')).not.toHaveProperty('timezone');
  });

  it('a blank name is not a rename', () => {
    expect(routinePatch(routine, { ...routineDraft(routine), name: '   ' }, null)).toEqual({});
    expect(routinePatch(routine, { ...routineDraft(routine), name: ' Morning sweep ' }, null)).toEqual({ name: 'Morning sweep' });
  });

  it('split into steps sends the steps and leaves the instruction alone', () => {
    const steps = splitIntoSteps(routine.instructionMd, ['a', 'b']);
    steps[1] = { ...steps[1]!, instructionMd: 'File the bugs.' };
    expect(routinePatch(routine, { ...routineDraft(routine), steps }, null)).toEqual({ steps });
  });

  it('a reorder is a change; removing every step goes back to one instruction', () => {
    const steps = splitIntoSteps('one', ['a', 'b']);
    const wf = { ...routine, steps };
    expect(routinePatch(wf, { ...routineDraft(wf), steps: [steps[1]!, steps[0]!] }, null)).toEqual({ steps: [steps[1], steps[0]] });
    expect(routinePatch(wf, { ...routineDraft(wf), steps: null }, null)).toEqual({ steps: null });
  });

  /*
   * The reason for diffing at all: a bot (save_routine) or another window
   * changes the instruction while this person edits the catch-up policy.
   * Their Save must carry the policy and nothing else, or it puts the old
   * instruction back. The canvas diffs against the routine as it was when
   * editing began (AutomationTab keeps it as `base`).
   */
  it('does not undo a change made elsewhere while this one was being edited', () => {
    const base = routine;
    const draft = { ...routineDraft(base), catchUp: 'skip' as const };
    const meanwhile = { ...base, instructionMd: 'Read the inbox, then the shared inbox.' };
    const patch = routinePatch(base, draft, null);
    expect(patch).toEqual({ catchUp: 'skip' });
    expect({ ...meanwhile, ...patch }.instructionMd).toBe('Read the inbox, then the shared inbox.');
  });

  it('the draft is a copy: editing a step in it does not edit the routine', () => {
    const wf = { ...routine, steps: splitIntoSteps('one', ['a', 'b']) };
    const d = routineDraft(wf);
    d.steps![0]!.title = 'Changed';
    expect(wf.steps[0]!.title).toBe('');
  });
});

const trigger: Trigger = {
  id: 'trg_1',
  botId: 'bot_a',
  name: 'Orders',
  kind: 'custom',
  source: 'webhook',
  instructionMd: 'An order: {{body}}',
  toolAllowlist: [],
  sourceThreadId: null,
  repoFilter: null,
  actorLogin: null,
  secretRef: 'x',
  enabled: true,
  lastEventAt: null,
  lastRunAt: null,
  lastRefusalAt: null,
  lastRefusal: null,
  runsToday: 0,
  runsTodayDate: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  config: { signature: 'none' },
  filter: { match: 'all', conditions: [] },
  postChannelId: null,
  maxPerMinute: 6,
  maxPerDay: 100,
  createdBy: 'person',
  inboxId: null,
  lastCheckAt: null,
  nextCheckAt: null,
};

describe('saving a trigger sends only what changed', () => {
  it('nothing touched, nothing sent', () => {
    expect(triggerPatch(trigger, triggerFields(trigger))).toEqual({});
  });

  it('the limits, the filter and where it posts, each on its own', () => {
    const d = triggerFields(trigger);
    expect(triggerPatch(trigger, { ...d, maxPerDay: 40 })).toEqual({ maxPerDay: 40 });
    const filter = { match: 'all' as const, conditions: [{ field: 'json.type', op: 'equals' as const, value: 'order' }] };
    expect(triggerPatch(trigger, { ...d, filter })).toEqual({ filter });
    expect(triggerPatch(trigger, { ...d, postChannelId: 'ch_ops', template: 'New: {{body}}' })).toEqual({ postChannelId: 'ch_ops', instructionMd: 'New: {{body}}' });
  });

  it('a GitHub trigger’s settings are its repository and login, not a config', () => {
    const gh = { ...trigger, source: 'github' as const, config: {} };
    const d = { ...triggerFields(gh), repoFilter: ' acme/api ', config: { stray: true } };
    expect(triggerPatch(gh, d)).toEqual({ repoFilter: 'acme/api' });
  });

  it('a signing secret travels only when one was typed', () => {
    expect(triggerPatch(trigger, { ...triggerFields(trigger), signingSecret: '  whsec_1 ' })).toEqual({ signingSecret: 'whsec_1' });
  });
});
