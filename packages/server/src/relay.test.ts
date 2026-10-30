import { describe, expect, it } from 'vitest';
import type { Relay } from '@harness/core';
import { openStore } from '@harness/store';
import { mentionSpans, parsePlan, planByOrder, relayPrompt, teamPrompt, waitingStepFor, withoutMentions } from './relay.js';

const bots = [
  { id: 'b_pro', name: 'Prospecting' },
  { id: 'b_eng', name: 'Product Engineer' },
  { id: 'b_ana', name: 'Ana' },
];

describe('planByOrder: each agent gets the stretch of the message after its name', () => {
  it('reads the message from the report that found this (2026-10-24)', () => {
    const body =
      '@Prospecting Can you source 50 local businesses in Chicago that need AI, and @Product Engineer ' +
      'determine a problem we can solve for those 50 businesses then plan out the automations/agents ' +
      'by implementing Lobstack.';
    const plan = planByOrder(body, bots, ['b_pro', 'b_eng']);
    expect(plan.plannedBy).toBe('order');
    expect(plan.steps.map((s) => s.botId)).toEqual(['b_pro', 'b_eng']);
    expect(plan.steps[0]!.part).toBe('Can you source 50 local businesses in Chicago that need AI');
    expect(plan.steps[1]!.part).toMatch(/^determine a problem we can solve for those 50 businesses/);
  });

  it('gives everyone the whole request when their stretch says nothing', () => {
    const plan = planByOrder('@Ana @Prospecting what do you two make of this pricing page?', bots, ['b_ana', 'b_pro']);
    expect(plan.steps.map((s) => s.part)).toEqual([
      'what do you two make of this pricing page?',
      'what do you two make of this pricing page?',
    ]);
  });

  it('keeps an agent addressed without an @ in the text, after the named ones', () => {
    const plan = planByOrder('@Ana please read the brief carefully', bots, ['b_eng', 'b_ana']);
    expect(plan.steps.map((s) => s.botId)).toEqual(['b_ana', 'b_eng']);
  });

  it('matches a name with a space in it, and not past it', () => {
    const spans = mentionSpans('hi @Product Engineer please look', bots);
    expect(spans).toHaveLength(1);
    expect(withoutMentions('hi @Product Engineer please look', spans)).toBe('hi please look');
  });
});

describe('parsePlan: the light model is trusted only with exactly one step per agent', () => {
  const two = bots.slice(0, 2);
  it('reads the order and the parts', () => {
    const plan = parsePlan(
      'Sure: {"steps":[{"agent":"Prospecting","part":"find the leads"},{"agent":"Product Engineer","part":"plan for them"}],"why":"Leads first."}',
      two,
    );
    expect(plan?.steps.map((s) => s.botId)).toEqual(['b_pro', 'b_eng']);
    expect(plan?.why).toBe('Leads first.');
    expect(plan?.plannedBy).toBe('model');
  });

  it('can put second the agent named first', () => {
    const plan = parsePlan('{"steps":[{"agent":"@product engineer","part":"a"},{"agent":"prospecting","part":"b"}]}', two);
    expect(plan?.steps.map((s) => s.botId)).toEqual(['b_eng', 'b_pro']);
  });

  it('refuses a missing agent, a stranger, a repeat, or no JSON', () => {
    expect(parsePlan('{"steps":[{"agent":"Prospecting","part":"a"}]}', two)).toBeNull();
    expect(parsePlan('{"steps":[{"agent":"Prospecting"},{"agent":"Somebody","part":"b"}]}', two)).toBeNull();
    expect(parsePlan('{"steps":[{"agent":"Prospecting"},{"agent":"Prospecting"}]}', two)).toBeNull();
    expect(parsePlan('I would start with prospecting.', two)).toBeNull();
  });
});

describe('together: a team run or a relay (agent channels, step 2)', () => {
  it('without the model, the report that found relays stays a relay', () => {
    const body =
      '@Prospecting Can you source 50 local businesses in Chicago that need AI, and @Product Engineer ' +
      'determine a problem we can solve for those 50 businesses then plan out the automations.';
    expect(planByOrder(body, bots, ['b_pro', 'b_eng']).together).toBe(false);
  });

  it('without the model, clearly parallel wording is a team, led by the first named', () => {
    const plan = planByOrder('@Ana check the pricing page and @Prospecting check the competitors', bots, ['b_pro', 'b_ana']);
    expect(plan.together).toBe(true);
    expect(plan.firstNamed).toBe('b_ana');
  });

  it('reads the model’s "together", and leaves it unsaid when the model did not say', () => {
    const two = bots.slice(0, 2);
    const steps = '"steps":[{"agent":"Prospecting","part":"a"},{"agent":"Product Engineer","part":"b"}]';
    expect(parsePlan(`{"together":true,${steps}}`, two)?.together).toBe(true);
    expect(parsePlan(`{"together":false,${steps}}`, two)?.together).toBe(false);
    expect(parsePlan(`{${steps}}`, two)?.together).toBeNull();
  });

  it('tells the lead who is on it, to split the work, and to answer once', () => {
    const text = teamPrompt({ ask: 'Check the books and the deals', teammates: ['Pipeline'], person: 'Brandon' });
    expect(text.startsWith('Check the books and the deals')).toBe(true);
    expect(text).toMatch(/Brandon wants Pipeline and you on this together/);
    expect(text).toMatch(/split_work: one task for Pipeline/);
    expect(text).toMatch(/ONE combined answer/);
    expect(text).toMatch(/folded under your answer/);
    expect(teamPrompt({ ask: 'x', teammates: ['A', 'B'], person: 'The person' })).toMatch(/one task for each of A and B/);
  });
});

describe('relayPrompt: what each agent is told', () => {
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const pro = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
  const eng = store.bots.create({ name: 'Product Engineer', role: '', systemPrompt: '' });
  const channel = store.channels.create({ kind: 'channel', name: 'dev', memberBotIds: [pro.id, eng.id] });
  const thread = store.threads.create({ channelId: channel.id, botId: pro.id });
  const asked = store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: '@Prospecting find leads and @Product Engineer plan' });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: pro.id, bodyMd: '| Business | Phone |\n|---|---|\n| Acme Dental | 312 |' });
  const relay: Relay = {
    state: 'running',
    plannedBy: 'order',
    steps: [
      { botId: pro.id, part: 'find leads', status: 'done', runId: 'r1', messageId: reply.id },
      { botId: eng.id, part: 'plan', status: 'waiting', runId: null, messageId: null },
    ],
  };

  it('tells the first agent who comes next, and not to ask them to start', () => {
    const text = relayPrompt({ store, message: asked, relay: { ...relay, steps: [{ ...relay.steps[0]!, status: 'waiting' }, relay.steps[1]!] }, index: 0, person: 'Brandon' });
    expect(text).toMatch(/step 1 of 2/);
    expect(text).toMatch(/Product Engineer goes after you/);
    expect(text).toMatch(/Do not ask them to start/);
  });

  it('hands the second agent what the first posted', () => {
    const text = relayPrompt({ store, message: asked, relay, index: 1, person: 'Brandon' });
    expect(text).toMatch(/step 2 of 2/);
    expect(text).toMatch(/Prospecting went before you/);
    expect(text).toContain('Acme Dental');
    expect(text).toMatch(/You are last/);
  });

  it('says plainly when the one before did not finish', () => {
    const failed: Relay = { ...relay, steps: [{ ...relay.steps[0]!, status: 'failed' }, relay.steps[1]!] };
    expect(relayPrompt({ store, message: asked, relay: failed, index: 1, person: 'Brandon' })).toMatch(/did not finish/);
  });

  it('knows who is waiting for a turn', () => {
    expect(waitingStepFor(relay, eng.id)?.botId).toBe(eng.id);
    expect(waitingStepFor(relay, pro.id)).toBeNull();
    expect(waitingStepFor({ ...relay, state: 'held' }, eng.id)).toBeNull();
  });
});
