import type { CatchUpPolicy, Id, MethodParams, Routine, Trigger, TriggerFilter, WorkflowStep } from '@harness/core';

/*
 * Save sends only what changed.
 *
 * Two windows can have the same routine open, and a bot can edit it with
 * `save_routine` while a person reads it. A patch that resent every field
 * would put back whatever the person's draft had for fields they never
 * touched, silently undoing the other edit. So the draft is compared with the
 * routine it was made from and only the differences travel.
 */

export interface RoutineDraft {
  name: string;
  botId: Id;
  instructionMd: string;
  scheduleCron: string | null;
  postChannelId: Id | null;
  catchUp: CatchUpPolicy;
  /** Null for a one-step routine. */
  steps: WorkflowStep[] | null;
}

export function routineDraft(r: Routine): RoutineDraft {
  return {
    name: r.name,
    botId: r.botId,
    instructionMd: r.instructionMd,
    scheduleCron: r.scheduleCron,
    postChannelId: r.postChannelId ?? null,
    catchUp: r.catchUp ?? 'ask',
    steps: r.steps && r.steps.length > 0 ? r.steps.map((s) => ({ ...s })) : null,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Empty and null both mean "one step" (domain.ts), so they are the same value here. */
const stepsOf = (s: WorkflowStep[] | null | undefined): WorkflowStep[] | null => (s && s.length > 0 ? s : null);

export function routinePatch(r: Routine, d: RoutineDraft, zone: string | null): Partial<Omit<Routine, 'id'>> {
  const patch: Partial<Omit<Routine, 'id'>> = {};
  const name = d.name.trim();
  if (name && name !== r.name) patch.name = name;
  if (d.botId !== r.botId) patch.botId = d.botId;
  if (d.instructionMd !== r.instructionMd) patch.instructionMd = d.instructionMd;
  if ((d.scheduleCron ?? null) !== (r.scheduleCron ?? null)) {
    patch.scheduleCron = d.scheduleCron;
    // Whoever saves the schedule is whose clock it is read on (as the drawer does).
    patch.timezone = zone;
  }
  if ((d.postChannelId ?? null) !== (r.postChannelId ?? null)) patch.postChannelId = d.postChannelId;
  if (d.catchUp !== (r.catchUp ?? 'ask')) patch.catchUp = d.catchUp;
  if (!same(stepsOf(d.steps), stepsOf(r.steps))) patch.steps = stepsOf(d.steps);
  return patch;
}

/**
 * The trigger fields the canvas edits. The Triggers page's own draft has
 * these and more (it is a wizard); this is the shape both satisfy.
 */
export interface TriggerFields {
  name: string;
  botId: Id;
  template: string;
  postChannelId: Id | null;
  maxPerMinute: number;
  maxPerDay: number;
  filter: TriggerFilter;
  config: Record<string, unknown>;
  repoFilter: string;
  actorLogin: string;
  signingSecret: string;
}

export function triggerFields(t: Trigger): TriggerFields {
  return {
    name: t.name,
    botId: t.botId,
    template: t.instructionMd,
    postChannelId: t.postChannelId,
    maxPerMinute: t.maxPerMinute,
    maxPerDay: t.maxPerDay,
    filter: t.filter,
    config: { ...(t.config ?? {}) },
    repoFilter: t.repoFilter ?? '',
    actorLogin: t.actorLogin ?? '',
    signingSecret: '',
  };
}

export function triggerPatch(t: Trigger, d: TriggerFields): Omit<MethodParams['trigger.update'], 'triggerId'> {
  const patch: Omit<MethodParams['trigger.update'], 'triggerId'> = {};
  const name = d.name.trim();
  if (name && name !== t.name) patch.name = name;
  if (d.botId !== t.botId) patch.botId = d.botId;
  if (d.template !== t.instructionMd) patch.instructionMd = d.template;
  if ((d.postChannelId ?? null) !== (t.postChannelId ?? null)) patch.postChannelId = d.postChannelId;
  if (d.maxPerMinute !== t.maxPerMinute) patch.maxPerMinute = d.maxPerMinute;
  if (d.maxPerDay !== t.maxPerDay) patch.maxPerDay = d.maxPerDay;
  if (!same(d.filter, t.filter)) patch.filter = d.filter;
  if (t.source === 'github') {
    const repo = d.repoFilter.trim() || null;
    const actor = d.actorLogin.trim() || null;
    if (repo !== (t.repoFilter ?? null)) patch.repoFilter = repo;
    if (actor !== (t.actorLogin ?? null)) patch.actorLogin = actor;
  } else if (!same(d.config, t.config ?? {})) {
    patch.config = d.config;
  }
  // A secret is never read back, so typing one is the only way it changes.
  if (d.signingSecret.trim()) patch.signingSecret = d.signingSecret.trim();
  return patch;
}
