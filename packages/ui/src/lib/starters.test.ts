import { describe, expect, it } from 'vitest';
import type { Bot, Connector, Repo } from '@harness/core';
import { jobStarters, starterPrompts } from './starters.js';

const NOW = '2026-09-27T00:00:00.000Z';
const bot = (over: Partial<Bot> = {}): Bot => ({
  id: 'bot_1',
  workspaceId: 'ws',
  name: 'Ada',
  role: '',
  systemPrompt: '',
  profileMd: '',
  modelPolicy: { primary: 'm', light: 'm' },
  connectorIds: [],
  skillIds: [],
  approvalPolicy: 'ask_on_write',
  budgetUsd: 0,
  repoId: null,
  billTo: null,
  avatar: null,
  archived: false,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

describe('starterPrompts', () => {
  it('always offers something a bare bot can do, and never more than four', () => {
    const out = starterPrompts({ bot: bot(), repo: undefined, connectors: [], skills: [] });
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThanOrEqual(4);
    expect(out.join(' ')).not.toMatch(/tests|pull request/i);
  });

  it('suggests repository work only when the repository is ready', () => {
    const repo = { id: 'r', name: 'app', state: 'ready' } as Repo;
    const ready = starterPrompts({ bot: bot({ repoId: 'r' }), repo, connectors: [], skills: [] });
    expect(ready.join(' ')).toContain('app');
    const cloning = starterPrompts({
      bot: bot({ repoId: 'r' }),
      repo: { ...repo, state: 'cloning' },
      connectors: [],
      skills: [],
    });
    expect(cloning.join(' ')).not.toContain('app');
  });

  it('suggests connector work only for connectors this bot was given', () => {
    const gh = { id: 'c1', kind: 'github' } as Connector;
    expect(
      starterPrompts({ bot: bot(), repo: undefined, connectors: [gh], skills: [] }).join(' '),
    ).not.toMatch(/pull request/i);
    expect(
      starterPrompts({ bot: bot({ connectorIds: ['c1'] }), repo: undefined, connectors: [gh], skills: [] }).join(' '),
    ).toMatch(/pull request/i);
  });

  /* The conversation design (2026-12-15): chips are a few words, and fit the agent's job. */
  it('is short: under seven words each, whatever is bound', () => {
    const repo = { id: 'r', name: 'app', state: 'ready' } as Repo;
    const kinds = ['github', 'sentry', 'slack', 'linear', 'notion', 'postgres', 'stripe'].map((kind, i) => ({ id: `c${i}`, kind }) as Connector);
    const all = starterPrompts({ bot: bot({ repoId: 'r', connectorIds: kinds.map((c) => c.id) }), repo, connectors: kinds, skills: [] });
    for (const s of [...all, ...starterPrompts({ bot: bot(), repo: undefined, connectors: [], skills: [] })]) {
      expect(s.split(' ').length, s).toBeLessThan(7);
    }
  });

  it('leads with the job an agent was made for', () => {
    expect(starterPrompts({ bot: bot({ name: 'Ledger' }), repo: undefined, connectors: [], skills: [] }).slice(0, 3)).toEqual([
      'Make a monthly budget',
      'Chase unpaid invoices',
      'Summarise this week’s spend',
    ]);
    expect(jobStarters({ name: 'Help Desk' })[0]).toBe('Reply to a late-order customer');
    expect(jobStarters({ name: 'Ada' })).toEqual([]);
  });
});
