import { describe, expect, it } from 'vitest';
import type { ChannelMemberOverview } from '@harness/core';
import { teamTemplate } from '@harness/core';
import { channelLead, memberStatus, stripMembers, suggestedAsks, teamTemplateOf } from './channelTeam.js';

const working = (extra: Partial<NonNullable<ChannelMemberOverview['activity']>> = {}): ChannelMemberOverview => ({
  botId: 'bot_a',
  activity: { runId: 'r', threadId: 'th', threadTitle: 'Month-end check', state: 'working', label: 'gmail/read_email', call: { server: 'gmail', tool: 'read_email', argsJson: '{}' }, ...extra },
  waiting: 0,
});

describe("a member's live line", () => {
  it('working: where, and the step in plain words', () => {
    const s = memberStatus(working());
    expect(s).toMatchObject({ tone: 'working', headline: 'Working on “Month-end check”', threadId: 'th' });
    expect(s.detail).toBeTruthy();
    expect(s.detail).not.toContain('gmail/');
    expect(memberStatus(working({ label: '', call: null })).detail).toBeNull();
    expect(memberStatus(working({ threadTitle: ' ' })).headline).toBe('Working on a new conversation');
  });

  it('a run stopped on your yes beats work; an open question beats free', () => {
    expect(memberStatus({ ...working({ state: 'waiting' }), waiting: 1 })).toMatchObject({ tone: 'waiting', headline: 'Waiting on you', detail: 'In “Month-end check”' });
    expect(memberStatus({ ...working(), waiting: 2 }).tone).toBe('working');
    expect(memberStatus({ botId: 'b', activity: null, waiting: 2 }, 'th_q')).toEqual({ tone: 'waiting', headline: 'Waiting on you', detail: '2 things to answer', threadId: 'th_q' });
    expect(memberStatus({ botId: 'b', activity: null, waiting: 0 })).toEqual({ tone: 'ready', headline: 'Ready', detail: null, threadId: null });
  });
});

describe('the strip', () => {
  it('the lead first, and "+N" past four', () => {
    const m = ['a', 'b', 'c', 'd', 'e'].map((botId) => ({ botId }));
    expect(stripMembers(m.slice(0, 4), 'c').shown.map((x) => x.botId)).toEqual(['c', 'a', 'b', 'd']);
    const five = stripMembers(m, 'e');
    expect(five.shown.map((x) => x.botId)).toEqual(['e', 'a', 'b']);
    expect(five.more).toBe(2);
  });

  it('the lead is the chosen one while a member, else the first', () => {
    expect(channelLead({ leadBotId: 'b' }, ['a', 'b'])).toBe('b');
    expect(channelLead({ leadBotId: 'z' }, ['a', 'b'])).toBe('a');
    expect(channelLead({ leadBotId: null }, [])).toBeNull();
  });
});

describe('a team made from a template, recognised (UX 8)', () => {
  const base = { kind: 'channel' as const, name: 'ops', purpose: '' };

  it('by its purpose, word for word, or by its name (sales, sales-2)', () => {
    expect(teamTemplateOf({ ...base, purpose: teamTemplate('finance')!.purpose })?.id).toBe('finance');
    expect(teamTemplateOf({ ...base, name: 'support' })?.id).toBe('support');
    expect(teamTemplateOf({ ...base, name: 'sales-2' })?.id).toBe('sales');
    expect(teamTemplateOf({ ...base, name: 'salesforce' })).toBeNull();
    expect(teamTemplateOf(base)).toBeNull();
    expect(teamTemplateOf({ kind: 'dm', name: 'sales', purpose: '' })).toBeNull();
  });

  it('offers two or three next asks only while the team has no conversations', () => {
    const sales = { ...base, name: 'sales' };
    expect(suggestedAsks(sales, 0)).toEqual(teamTemplate('sales')!.next);
    expect(suggestedAsks(sales, 0).length).toBeGreaterThanOrEqual(2);
    expect(suggestedAsks(sales, 1)).toEqual([]);
    expect(suggestedAsks(sales, null)).toEqual([]);
    expect(suggestedAsks(base, 0)).toEqual([]);
  });
});

describe('an agent with nothing on is "Ready", never "Free" (UX 14)', () => {
  it('reads Ready, which cannot be mistaken for a price', () => {
    const s = memberStatus({ botId: 'b', activity: null, waiting: 0 });
    expect(s.headline).toBe('Ready');
    expect(s.tone).toBe('ready');
    expect(JSON.stringify(s)).not.toMatch(/free/i);
  });
});
