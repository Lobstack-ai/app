import { describe, expect, it } from 'vitest';
import { BOT_TEMPLATES, botTemplate } from './templates.js';
import { checkedBy, freeChannelName, playProblem, playsFor, PLAY_STEPS_MAX, TEAM_TEMPLATES, teamAgentNames, teamTemplate } from './teams.js';

/* Words a person running a shop should never have to read on a card or in the brief. */
const JARGON = /\b(bots?|crm|llm|ai|api|mcp|workflow|pipeline stage|kpi|roi|sla|saas|leverage|synergy|orchestrat\w*|automat\w*)\b/i;

describe('team templates', () => {
  it('has its teams, each with a unique id', () => {
    expect(TEAM_TEMPLATES.map((t) => t.id)).toEqual([
      'sales', 'finance', 'support', 'marketing', 'engineering', 'security-team', 'operations', 'people', 'legal', 'product', 'research', 'leadership', 'robotics',
    ]);
    expect(new Set(TEAM_TEMPLATES.map((t) => t.id)).size).toBe(TEAM_TEMPLATES.length);
  });

  for (const team of TEAM_TEMPLATES) {
    describe(team.name, () => {
      it('names agents that exist, 2-6 of them, no repeats', () => {
        expect(team.agents.length).toBeGreaterThanOrEqual(2);
        expect(team.agents.length).toBeLessThanOrEqual(6);
        expect(new Set(team.agents).size).toBe(team.agents.length);
        for (const id of team.agents) expect(botTemplate(id), id).toBeDefined();
      });

      it('has a lead who is on the team', () => {
        expect(team.agents).toContain(team.lead);
      });

      it('has a first question to ask, short and plain, that needs no app connected', () => {
        expect(team.starter.length).toBeGreaterThan(10);
        expect(team.starter.length).toBeLessThanOrEqual(60);
        expect(team.starter).not.toMatch(JARGON);
        expect(team.starter).not.toMatch(/[?.!…]$/);
        expect(team.starter).not.toMatch(/\b(gmail|slack|stripe|hubspot|quickbooks|notion)\b/i);
      });

      it('has 2-3 next questions, plain like the starter and never the starter again (UX 8)', () => {
        expect(team.next.length).toBeGreaterThanOrEqual(2);
        expect(team.next.length).toBeLessThanOrEqual(3);
        expect(new Set(team.next).size).toBe(team.next.length);
        for (const q of team.next) {
          expect(q).not.toBe(team.starter);
          expect(q.length).toBeGreaterThan(10);
          expect(q.length).toBeLessThanOrEqual(60);
          expect(q).not.toMatch(JARGON);
          expect(q).not.toMatch(/[?.!…]$/);
          expect(q).not.toMatch(/\b(gmail|slack|stripe|hubspot|quickbooks|notion)\b/i);
        }
      });

      it('has 2-3 short starter facts, one sentence each, with no numbers', () => {
        expect(team.facts.length).toBeGreaterThanOrEqual(2);
        expect(team.facts.length).toBeLessThanOrEqual(3);
        for (const f of team.facts) {
          expect(f.length).toBeLessThanOrEqual(280);
          expect(f).toMatch(/\.$/);
          expect(f).not.toMatch(/\d/);
        }
      });

      it('says what it is for in one plain sentence', () => {
        expect(team.purpose.split(/[.!?](\s|$)/).filter((s) => s.trim()).length).toBe(1);
        expect(team.purpose.length).toBeLessThanOrEqual(140);
        expect(team.blurb.length).toBeLessThanOrEqual(110);
      });

      it('knows at least one job, each one able to run, checked by somebody else and signed off by a person', () => {
        expect(team.plays.length).toBeGreaterThanOrEqual(1);
        expect(new Set(team.plays.map((x) => x.id)).size).toBe(team.plays.length);
        for (const play of team.plays) {
          expect(play.steps.length, play.name).toBeGreaterThanOrEqual(3);
          expect(play.steps.length, play.name).toBeLessThanOrEqual(PLAY_STEPS_MAX);
          expect(play.steps.every((s) => team.agents.includes(s.agent)), play.name).toBe(true);
          expect(playProblem(play.steps.map((s) => ({ botId: s.agent, part: s.part, check: s.check }))), play.name).toBeNull();
          expect(play.steps.some((s) => s.check), `${play.name} is checked`).toBe(true);
          expect(play.steps.some((s) => s.ask), `${play.name} asks a person`).toBe(true);
          expect(play.line.length, play.name).toBeLessThanOrEqual(110);
          expect(play.about, play.name).not.toMatch(/!/);
          for (const s of play.steps) expect(s.part.length, s.part).toBeLessThanOrEqual(140);
        }
      });

      it('is written in plain words', () => {
        for (const text of [team.name, team.blurb, team.purpose, ...team.facts, ...team.plays.flatMap((x) => [x.name, x.line, x.about, ...x.steps.map((s) => s.part)])]) {
          expect(text, text).not.toMatch(JARGON);
        }
      });
    });
  }

  it('looks up by id, and lists the agents lead first', () => {
    expect(teamTemplate('finance')?.lead).toBe('ledger');
    expect(teamTemplate('nope')).toBeUndefined();
    expect(teamAgentNames(teamTemplate('finance')!)[0]).toBe('Ledger');
  });
});

describe('a team’s jobs', () => {
  it('put the real agents in, and never let the lead check itself when somebody is missing', () => {
    const finance = teamTemplate('finance')!;
    const all = playsFor(finance, (a) => `bot-${a}`);
    expect(all[0]!.steps.map((s) => s.botId)).toEqual(finance.plays[0]!.steps.map((s) => `bot-${s.agent}`));
    const alone = playsFor(finance, (a) => (a === 'ledger' ? 'bot-ledger' : undefined));
    for (const play of alone) expect(playProblem(play.steps), play.name).toBeNull();
    expect(alone[0]!.steps.some((s) => s.check)).toBe(false);
    expect(playsFor(finance, () => undefined)).toEqual([]);
  });
  it('say whose work a check looks at, past any check in between', () => {
    expect(checkedBy([{ botId: 'a' }, { botId: 'b', check: true }])).toBe('a');
    expect(checkedBy([{ botId: 'b', check: true }])).toBeNull();
    expect(playProblem([])).toMatch(/at least one step/);
    expect(playProblem(Array.from({ length: PLAY_STEPS_MAX + 1 }, () => ({ botId: 'a', part: 'Look' })))).toMatch(/can have 8 steps/);
  });
});

describe('agent template names', () => {
  it('are Title Case, like the agents people already have ("Email Sequences", "Creative Director")', () => {
    for (const t of BOT_TEMPLATES) {
      for (const word of t.name.split(' ')) expect(word[0] === word[0]!.toUpperCase() || /^x\d/.test(word), t.name).toBe(true);
    }
  });
});

describe('freeChannelName', () => {
  it('uses the team name when free, else counts up', () => {
    expect(freeChannelName('Sales', [])).toBe('sales');
    expect(freeChannelName('Sales', ['general', 'SALES'])).toBe('sales-2');
    expect(freeChannelName('Sales', ['sales', '#sales-2'])).toBe('sales-3');
  });

  it('makes a typed name a channel name', () => {
    expect(freeChannelName('#Our Sales Team!', [])).toBe('our-sales-team');
    expect(freeChannelName('  ', [])).toBe('team');
    expect(freeChannelName('x'.repeat(60), []).length).toBeLessThanOrEqual(44);
  });
});
