import { describe, expect, it } from 'vitest';
import type { Bot, Connector, Repo } from '@harness/core';
import { starterPrompts } from './starters.js';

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
});
