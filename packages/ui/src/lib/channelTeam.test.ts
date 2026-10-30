import { describe, expect, it } from 'vitest';
import type { ChannelMemberOverview } from '@harness/core';
import { channelLead, memberStatus, stripMembers } from './channelTeam.js';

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
    expect(memberStatus({ botId: 'b', activity: null, waiting: 0 })).toEqual({ tone: 'free', headline: 'Free', detail: null, threadId: null });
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
