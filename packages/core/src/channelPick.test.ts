import { describe, expect, it } from 'vitest';
import { isFollowUp, parsePickAnswer, pickByRules, pickPrompt, scoreMembers, stemWord, teamOfPick, topicWords, type PickMember } from './channelPick.js';

const ledger: PickMember = {
  id: 'b_ledger',
  name: 'Ledger',
  role: 'keeps the books: invoices, payments and spend',
  systemPrompt: 'You look after the accounts. Reconcile payments, chase unpaid invoices, and report what changed.',
  apps: ['quickbooks', 'Stripe'],
};
const pipeline: PickMember = {
  id: 'b_pipe',
  name: 'Pipeline',
  role: 'finds leads and keeps the CRM up to date',
  systemPrompt: 'You do prospecting and follow up with leads. Report what changed in the pipeline.',
  apps: ['hubspot'],
};
const inbox: PickMember = {
  id: 'b_inbox',
  name: 'Inbox',
  role: 'answers customer emails and escalates what needs a person',
  systemPrompt: 'You triage the support inbox and draft replies.',
  apps: ['gmail'],
};
const team = [ledger, pipeline, inbox];

describe('words', () => {
  it('stems far enough that plurals and -ing meet', () => {
    expect(stemWord('invoices')).toBe('invoice');
    expect(stemWord('emailing')).toBe('email');
    expect(stemWord('companies')).toBe('company');
    expect(stemWord('business')).toBe('business');
  });
  it('drops the words that carry no topic', () => {
    expect([...topicWords('Can you please look at the unpaid invoices?')]).toEqual(['unpaid', 'invoice']);
  });
});

describe('pickByRules: a clear winner or nobody', () => {
  it('picks by role and apps', () => {
    expect(pickByRules('Which invoices are still unpaid this month?', team)?.botId).toBe('b_ledger');
    expect(pickByRules('Add the three new leads from the conference to hubspot', team)?.botId).toBe('b_pipe');
    expect(pickByRules('A customer emailed asking for a refund on their order', team)?.botId).toBe('b_inbox');
  });

  it('says why in a few words', () => {
    expect(pickByRules('Which invoices are still unpaid?', team)?.why).toMatch(/^Mentions (unpaid|invoice)/);
  });

  it('picks by name without an @', () => {
    expect(pickByRules('Ledger, what do you make of last quarter?', team)?.botId).toBe('b_ledger');
  });

  it('is not sure when nothing matches or two match as well', () => {
    expect(pickByRules('What should we do about the offsite?', team)).toBeNull();
    /* Both report "what changed": a shared word decides nothing. */
    expect(pickByRules('report what changed', team)).toBeNull();
    expect(pickByRules('invoice the new leads', team)).toBeNull();
  });

  it('weighs a shared word less than a word only one member has', () => {
    const [top] = scoreMembers('report on unpaid invoices', team);
    expect(top!.botId).toBe('b_ledger');
  });
});

describe('isFollowUp: the agent who answered last keeps it', () => {
  it('a short message, or an answer to its question', () => {
    expect(isFollowUp({ text: 'and the second one?', lastBotId: 'b_pipe', repliesToAsk: false, members: team })).toBe(true);
    expect(
      isFollowUp({ text: 'The one from Acme about the invoices we sent', lastBotId: 'b_pipe', repliesToAsk: true, members: team }),
    ).toBe(true);
  });
  it('a longer message about nobody else', () => {
    expect(
      isFollowUp({ text: 'Great, can you do the same thing for the ones we spoke to last Tuesday as well', lastBotId: 'b_pipe', repliesToAsk: false, members: team }),
    ).toBe(true);
  });
  it('not when it is plainly a teammate’s job', () => {
    expect(
      isFollowUp({ text: 'Now check which of their invoices are still unpaid in quickbooks', lastBotId: 'b_pipe', repliesToAsk: false, members: team }),
    ).toBe(false);
  });
});

describe('the light model', () => {
  it('is told each member with its role and apps', () => {
    const p = pickPrompt('who can help with the offsite?', team, ['Person: hi']);
    expect(p).toContain('- Ledger — keeps the books: invoices, payments and spend — apps: quickbooks, Stripe');
    expect(p).toContain('- Inbox — answers customer emails');
    expect(p).toContain('{"agent":"<name>","why":"<at most 12 words>"}');
    expect(p).toContain('Recent messages:\n- Person: hi');
    expect(p.endsWith('who can help with the offsite?')).toBe(true);
  });

  it('reads one agent, by name in any case, with an @', () => {
    expect(parsePickAnswer('{"agent":"@ledger","why":"Money question"}', team)).toEqual({ botId: 'b_ledger', source: 'model', why: 'Money question' });
  });

  it('reads several together, the first being the pick', () => {
    expect(parsePickAnswer('Sure: {"agents":["Pipeline","Ledger"],"together":true,"why":"Leads and billing"}', team)).toEqual({
      botId: 'b_pipe',
      source: 'model',
      why: 'Leads and billing',
      together: true,
      agents: ['b_pipe', 'b_ledger'],
    });
  });

  it('says "Seemed the best fit" when the model gave no reason', () => {
    expect(parsePickAnswer('{"agent":"Ledger"}', team)?.why).toBe('Seemed the best fit');
  });

  it('a team pick is the lead and at most as many teammates as split_work takes', () => {
    const picked = { botId: 'a', source: 'model' as const, why: 'x', together: true, agents: ['a', 'b', 'c', 'd', 'e'] };
    expect(teamOfPick(picked, 'c', 3)).toEqual({ lead: 'c', agents: ['c', 'a', 'b', 'd'] });
    expect(teamOfPick(picked, null, 3)).toEqual({ lead: 'a', agents: ['a', 'b', 'c', 'd'] });
    expect(teamOfPick({ ...picked, together: false }, null, 3)).toBeNull();
  });

  it('refuses a stranger, no JSON, or broken JSON', () => {
    expect(parsePickAnswer('{"agent":"Somebody"}', team)).toBeNull();
    expect(parsePickAnswer('I would ask Ledger.', team)).toBeNull();
    expect(parsePickAnswer('{"agent":"Ledger"', team)).toBeNull();
  });
});
