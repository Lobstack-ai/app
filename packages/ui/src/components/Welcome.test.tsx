import { CHANNEL_TEAM_DEFAULTS, TEAM_TEMPLATES, teamTemplate, type Channel } from '@harness/core';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { pickTeam, Welcome } from './Welcome.js';

/*
 * The independent review of 2026-11-01: the welcome could make a team twice.
 * Back or Skip while one was being made put the choice on screen again, and a
 * failed read of the workspace after `team.create` had answered said the team
 * was not made -- so the person picked again and got a second one.
 */

const channel: Channel = {
  id: 'ch_sales',
  workspaceId: 'ws',
  kind: 'channel',
  name: 'sales',
  ...CHANNEL_TEAM_DEFAULTS,
  memberBotIds: [],
  archived: false,
  createdAt: new Date().toISOString(),
};

function deps(onStartTeam: Parameters<typeof pickTeam>[1]['onStartTeam'], mounted = true) {
  return {
    busy: { current: false },
    onStartTeam,
    setMaking: vi.fn(),
    setError: vi.fn(),
    mounted: () => mounted,
    lost: vi.fn(),
  };
}

describe('picking a team on the welcome', () => {
  it('ignores a second pick while the first is being made', async () => {
    let finish: (r: { ok: true }) => void = () => undefined;
    const start = vi.fn(() => new Promise<{ ok: true }>((r) => (finish = r)));
    const d = deps(start);
    const first = pickTeam('sales', d);
    await pickTeam('finance', d);
    finish({ ok: true });
    await first;
    expect(start).toHaveBeenCalledTimes(1);
    expect(d.setMaking).toHaveBeenLastCalledWith('sales');
  });

  it('a failure on screen says so and lets the person pick again', async () => {
    const d = deps(async () => ({ ok: false, message: 'No connection.' }));
    await pickTeam('sales', d);
    expect(d.setError).toHaveBeenLastCalledWith('No connection.');
    expect(d.setMaking).toHaveBeenLastCalledWith(null);
    expect(d.busy.current).toBe(false);
    expect(d.lost).not.toHaveBeenCalled();
  });

  it('a failure after the welcome has gone is handed on, not dropped', async () => {
    const d = deps(async () => ({ ok: false, message: 'No connection.' }), false);
    await pickTeam('sales', d);
    expect(d.lost).toHaveBeenCalledWith('No connection.');
    expect(d.setError).not.toHaveBeenLastCalledWith('No connection.');
  });

  it('while one is being made, Skip, the other jobs and the way to a team are off', () => {
    const html = renderToStaticMarkup(
      <Welcome onDone={() => undefined} onStartJob={async () => ({ ok: true })} onTeams={() => undefined} initialMaking="answer-email" />,
    );
    expect(html).toMatch(/<button type="button" class="btn btn--quiet welcome__skip" disabled="">Skip<\/button>/);
    expect(html).toContain('Setting up your agent…');
    expect(html).not.toMatch(/class="welcome__job"(?![^>]*disabled)/);
    expect(html).toMatch(/class="welcome__teams" disabled=""/);
  });
});

describe('createTeam', () => {
  class FlakyBootstrap extends FixtureTransport {
    bootstraps = 0;
    override request(method: string, params: unknown): Promise<never> {
      if (method === 'team.create') return Promise.resolve({ channel }) as never;
      if (method === 'system.bootstrap') {
        this.bootstraps += 1;
        return Promise.reject(new Error('The daemon is busy.')) as never;
      }
      return (super.request as (m: string, p: unknown) => Promise<never>)(method, params);
    }
  }

  it('is made once team.create answers, even when reading the workspace after fails', async () => {
    vi.useFakeTimers();
    try {
      const store = new Store();
      const transport = new FlakyBootstrap();
      const made = await new Actions(store, transport).createTeam('sales');
      expect(made).toEqual({ ok: true, channel });
      expect(store.getSnapshot().channels.map((c) => c.id)).toContain('ch_sales');
      expect(store.getSnapshot().askFocus).toBe('ch_sales');
      // And reads it again a moment later.
      expect(transport.bootstraps).toBe(1);
      await vi.advanceTimersByTimeAsync(2500);
      expect(transport.bootstraps).toBe(2);
      transport.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("types the team's first question into its Ask the team box, for every team", async () => {
    class Answers extends FixtureTransport {
      override request(method: string, params: unknown): Promise<never> {
        if (method === 'team.create') return Promise.resolve({ channel }) as never;
        return (super.request as (m: string, p: unknown) => Promise<never>)(method, params);
      }
    }
    for (const team of TEAM_TEMPLATES) {
      const store = new Store();
      const transport = new Answers();
      await new Actions(store, transport).createTeam(team.id);
      expect(store.getSnapshot().askFocus).toBe('ch_sales');
      expect(store.getSnapshot().askDraft, team.id).toBe(team.starter);
      transport.close();
    }
    expect(teamTemplate('sales')!.starter).toBe('Get me ready for my next sales call');
  });

  it('says it failed when team.create itself fails', async () => {
    class Refuses extends FixtureTransport {
      override request(): Promise<never> {
        return Promise.reject(new Error('There is already a team called #sales.'));
      }
    }
    const transport = new Refuses();
    expect(await new Actions(new Store(), transport).createTeam('sales')).toEqual({
      ok: false,
      message: 'There is already a team called #sales.',
    });
    transport.close();
  });
});
