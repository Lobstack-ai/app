import { describe, expect, it } from 'vitest';
import { BOT_TEMPLATES, botTemplate } from './templates.js';
import { freeChannelName, TEAM_TEMPLATES, teamAgentNames, teamTemplate } from './teams.js';

/* Words a person running a shop should never have to read on a card or in the brief. */
const JARGON = /\b(bots?|crm|llm|ai|api|mcp|workflow|pipeline stage|kpi|roi|sla|saas|leverage|synergy|orchestrat\w*|automat\w*)\b/i;

describe('team templates', () => {
  it('has the four teams, each with a unique id', () => {
    expect(TEAM_TEMPLATES.map((t) => t.id)).toEqual(['sales', 'finance', 'support', 'marketing']);
    expect(new Set(TEAM_TEMPLATES.map((t) => t.id)).size).toBe(TEAM_TEMPLATES.length);
  });

  for (const team of TEAM_TEMPLATES) {
    describe(team.name, () => {
      it('names agents that exist, 2-4 of them, no repeats', () => {
        expect(team.agents.length).toBeGreaterThanOrEqual(2);
        expect(team.agents.length).toBeLessThanOrEqual(4);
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

      it('is written in plain words', () => {
        for (const text of [team.name, team.blurb, team.purpose, ...team.facts]) {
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
