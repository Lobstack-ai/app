import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, BotPresence, Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { readFileSync } from 'node:fs';
import { unread } from '../lib/unread.js';
import { nearestScroll, PresencePip, Rail } from './Rail.js';

/**
 * Rendered, not mounted -- the same trick ProviderPanel.test.tsx uses, and for
 * the same reason: this package has no DOM, and the properties worth asserting
 * here are all in the markup.
 */
function render(channels: Channel[], bots: Bot[] = [], reposLoaded = true, presence: Record<string, BotPresence> = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels, bots, repos: [], reposLoaded, presence });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Rail />
    </RuntimeProvider>,
  );
}

function channel(patch: Partial<Channel> = {}): Channel {
  return {
    id: 'ch_eng',
    workspaceId: 'ws',
    kind: 'channel',
    name: '#eng',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_repo'],
    archived: false,
    createdAt: new Date().toISOString(),
    ...patch,
  };
}

function bot(patch: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_repo',
    workspaceId: 'ws',
    name: 'Repo Watcher',
    role: 'Watches the repo',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 20,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...patch,
  };
}


describe('the rail, channels', () => {
  /*
   * The section used to be hidden when the workspace had none, which made the
   * existence of channels something you could only learn by already having
   * one. Now that one can be made from here, empty is a state worth showing.
   */
  it('shows the section, and the way to make one, with no channels at all', () => {
    const html = render([]);
    expect(html).toContain('>Teams<');
    expect(html).toContain('No teams yet');
    // The heading's own `+`, named for anything that cannot see a glyph.
    expect(html).toContain('aria-label="Start a team"');
  });

  /*
   * The add button is in the heading, not under the list.
   *
   * Under the list its position depended on how many channels you had, and
   * past about eight it was below the fold -- so the way to make the ninth was
   * the one control you had to scroll to find.
   */
  it('keeps the way to add one in the heading, whatever the list is doing', () => {
    const withMany = render([
      channel({ id: 'ch_1', name: 'one' }),
      channel({ id: 'ch_2', name: 'two' }),
      channel({ id: 'ch_3', name: 'three' }),
    ]);
    expect(withMany).toContain('aria-label="Start a team"');
    // And it sits inside the heading row rather than after the rows.
    expect(withMany.indexOf('aria-label="Start a team"')).toBeLessThan(withMany.indexOf('>one<'));
  });

  it('lists a channel without repeating the hash the glyph already draws', () => {
    const html = render([channel()]);
    expect(html).toContain('>eng<');
    expect(html).not.toContain('#eng');
    expect(html).not.toContain('No teams yet');
  });

  /* A DM is a bot row, not a channel row; it must not appear in both. */
  it('leaves DMs out of the channel list', () => {
    const html = render([channel({ id: 'ch_dm', kind: 'dm', name: 'Repo Watcher' })]);
    expect(html).toContain('No teams yet');
  });

  /*
   * A deleted channel is flagged, not dropped -- its threads and messages
   * stay in the store for anyone who still has them open -- so the rail has
   * to filter it out itself rather than trusting an empty list back.
   */
  it('leaves an archived channel out of the rail', () => {
    const html = render([channel({ archived: true })]);
    expect(html).toContain('No teams yet');
    expect(html).not.toContain('>eng<');
  });
});

describe('the rail, bots', () => {
  /*
   * Same story as channels: `bot.archive` flags the row so its threads stay
   * readable, so the rail is what has to know an archived bot no longer
   * belongs in the list a right-click "Delete" was chosen from.
   */
  it('leaves an archived bot out of the rail', () => {
    const html = render([], [bot({ archived: true })]);
    expect(html).not.toContain('Repo Watcher');
    expect(html).toContain('No agents yet');
  });

  it('lists an active bot', () => {
    const html = render([], [bot()]);
    expect(html).toContain('Repo Watcher');
  });
});

/*
 * 2026-11-01: Lob replaced the orb. A live agent's own face says what it is
 * doing (eyes glancing, looking up, flat), in place of the dot, and nothing
 * else is drawn beside it -- one face, never a face and an orb.
 */
describe('an agent at work, in the rail', () => {
  const at = (state: BotPresence['state'], pendingApprovals = 0): Record<string, BotPresence> => ({
    bot_repo: { botId: 'bot_repo', state, pendingApprovals, activeRuns: 1, spendMtdUsd: 0, budgetPaused: false },
  });

  it.each([
    ['working', 0, 'working', 'working'],
    ['needs_you', 1, 'waiting', 'waiting on you'],
    ['stuck', 0, 'stuck', 'stuck'],
  ] as const)('%s: its own face, with the words, and no dot', (state, pending, lob, words) => {
    const html = render([], [bot()], true, at(state, pending));
    expect(html).toContain(`data-lob="${lob}"`);
    expect(html).toContain(`aria-label="Repo Watcher, ${words}"`);
    expect(html).not.toMatch(/class="pip /);
    expect(html).not.toContain('<canvas');
  });

  it('paused over its budget: looking up, waiting on you, though its presence says idle', () => {
    const html = render([], [bot()], true, {
      bot_repo: { botId: 'bot_repo', state: 'idle', pendingApprovals: 0, activeRuns: 0, spendMtdUsd: 25, budgetPaused: true },
    });
    expect(html).toContain('data-lob="waiting"');
  });

  it('at rest: a still face and no mark at all (UX 18)', () => {
    const html = render([], [bot()], true, at('idle'));
    expect(html).not.toContain('data-lob=');
    expect(html).not.toContain('pip--idle');
    expect(html).not.toContain('rail-working');
    expect(html).not.toContain('badge');
  });

  /* The face's dot stands down where the row already says it, so nothing is said twice. */
  it('says waiting once: the count, not also a ring on the face', () => {
    const waiting = render([], [bot()], true, at('needs_you', 2));
    expect(waiting).toContain('badge--needs');
    expect(waiting).toMatch(/class="sigil sigil--lob is-compact sigil--told"/);
    const working = render([], [bot()], true, at('working'));
    expect(working).toContain('rail-working');
    // Only while the name shows: on the narrow rail the face says it again (rail.css).
    expect(working).toMatch(/class="sigil sigil--lob is-compact sigil--told sigil--told-wide"/);
    const stuck = render([], [bot()], true, at('stuck'));
    expect(stuck).not.toContain('sigil--told');
    const rail = readFileSync(new URL('./rail.css', import.meta.url), 'utf8');
    expect(rail).toContain('.rail:not(.is-collapsed) .rail-row .sigil--told-wide .sigil__pip');
  });
});

/* UX 18: what each row says, beside the name. */
describe('sidebar states (UX 18)', () => {
  const at = (state: BotPresence['state'], pendingApprovals = 0): Record<string, BotPresence> => ({
    bot_repo: { botId: 'bot_repo', state, pendingApprovals, activeRuns: 1, spendMtdUsd: 0, budgetPaused: false },
  });

  it('working: a small mark beside the name, said in words', () => {
    const html = render([], [bot()], true, at('working'));
    const label = html.slice(html.indexOf('rail-row__label'), html.indexOf('rail-row__label') + 400);
    expect(label).toContain('Repo Watcher');
    expect(label).toContain('class="rail-working" role="img" aria-label="Working"');
  });

  it('needs you: a count in ink, not gold, and no working mark beside it', () => {
    const html = render([], [bot()], true, at('needs_you', 2));
    expect(html).toContain('class="badge badge--needs" title="2 waiting on you">2<');
    expect(html).not.toContain('rail-working');
  });

  it('unread: a bold name, said to a screen reader too', () => {
    unread.reset();
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', bots: [bot()], repos: [], reposLoaded: true, activeWorkspaceId: 'ws_t' });
    unread.mark('ws_t', 'bot_repo');
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Rail />
      </RuntimeProvider>,
    );
    expect(html).toContain('class="rail-row__name is-unread">Repo Watcher<');
    expect(html).toContain(', unread');
    unread.reset();
  });
});

describe('the needs-you count stays neutral (UX 18)', () => {
  const css = readFileSync(new URL('./rail.css', import.meta.url), 'utf8');
  it('is ink on paper, never the gold of a yes', () => {
    const rule = css.slice(css.indexOf('.badge--needs {'), css.indexOf('}', css.indexOf('.badge--needs {')));
    expect(rule).toContain('background: var(--text)');
    expect(rule).not.toMatch(/gold|#d9b779|--yes|--success/i);
  });

  it('the working mark is still under reduced motion', () => {
    const reduced = css.slice(css.indexOf('Still under reduced motion'));
    expect(reduced).toMatch(/\.rail-working > i \{\s*animation: none;/);
  });
});

describe('a bot that is not ready', () => {
  /* Bound to a repository that is gone: it cannot run the commands it was set
     up for, and the rail says so before anybody asks it to. */
  it('shows a not-ready ring in the rail instead of the idle dot', () => {
    const html = render([], [bot({ repoId: 'repo_gone' })]);
    expect(html).toContain('pip--blocked');
    expect(html).toContain('Not ready');
  });

  /* The same bot before the repository list has arrived is unknown, not
     broken: the cold-start bug marked every bound bot "Not ready" here. */
  it('does not call a bound bot not ready before the repository list has arrived', () => {
    const html = render([], [bot({ repoId: 'repo_gone' })], false);
    expect(html).not.toContain('pip--blocked');
    expect(html).not.toContain('Not ready');
  });

  it('shows no ring for a bot with nothing wrong', () => {
    const html = render([], [bot()]);
    expect(html).not.toContain('pip--blocked');
  });
});

describe('which row is lit', () => {
  it('in a channel conversation only the channel, not the agent it was opened with', () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    const ISO = new Date().toISOString();
    store.set({ ready: true, status: 'open', channels: [channel()], bots: [bot()], repos: [], reposLoaded: true });
    store.openThreadView({
      thread: { id: 'th_1', channelId: 'ch_eng', title: 'Deploy', runtimeSessionId: null, botId: 'bot_repo', status: 'open', createdAt: ISO, lastActiveAt: ISO, skillHintDismissedAt: null },
      messages: [],
      runs: [],
      steps: [],
      toolCalls: [],
      approvals: [],
      artifacts: [],
      attachments: [],
    });
    store.set({ view: { kind: 'thread', threadId: 'th_1' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Rail />
      </RuntimeProvider>,
    );
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="true"[^>]*>(?:(?!<\/button>).)*eng/s);
  });
});

describe('keeping the open channel in sight', () => {
  const box = { top: 100, bottom: 600 };
  it('does not move when the row is in view', () => {
    expect(nearestScroll(40, box, { top: 300, bottom: 340 })).toBe(40);
  });
  it('moves just enough, never past the top', () => {
    expect(nearestScroll(200, box, { top: 640, bottom: 680 })).toBe(200 + 80 + 8);
    expect(nearestScroll(200, box, { top: 60, bottom: 100 })).toBe(200 - 40 - 8);
    expect(nearestScroll(10, box, { top: 20, bottom: 60 })).toBe(0);
  });
  it('the channel rows carry their id to be found by', () => {
    expect(render([channel()])).toContain('data-rail-channel="ch_eng"');
  });
});

describe('an agent with nothing on (UX 14)', () => {
  it('its tooltip says Ready, the word the team cards use, not Idle or Free', () => {
    const html = renderToStaticMarkup(<PresencePip state="idle" />);
    expect(html).toContain('title="Ready"');
    expect(html).not.toMatch(/Idle|Free/);
  });
});

describe('the sidebar is one Tab stop (UX 22)', () => {
  const stops = (html: string): string[] => [...html.matchAll(/data-rove="([^"]+)" tabindex="0"/g)].map((m) => m[1]!);

  it('every row is reached by the arrow keys, and only one is a Tab stop', () => {
    const html = render([channel()], [bot(), bot({ id: 'bot_ledger', name: 'Ledger' })]);
    const rows = [...html.matchAll(/data-rove="([^"]+)"/g)].map((m) => m[1]);
    expect(rows).toEqual([
      'home',
      'approvals',
      'library',
      'add:agents',
      'bot:bot_repo',
      'bot:bot_ledger',
      'add:teams',
      'channel:ch_eng',
      'apps',
      'room:automations',
      'room:activity',
      'settings',
    ]);
    expect(stops(html)).toHaveLength(1);
    expect(html.match(/data-rove="[^"]+" tabindex="-1"/g)).toHaveLength(rows.length - 1);
  });

  it('the stop is the row for where you are', () => {
    expect(stops(render([], [bot()]))).toEqual(['home']);
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', channels: [], bots: [bot()], repos: [], reposLoaded: true, view: { kind: 'approvals' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Rail />
      </RuntimeProvider>,
    );
    expect(stops(html)).toEqual(['approvals']);
  });

  it('an empty list’s way in is a row like the others', () => {
    const html = render([], []);
    expect(html).toContain('data-rove="empty:agents"');
    expect(html).toContain('data-rove="empty:teams"');
    expect(stops(html)).toEqual(['home']);
  });
});

/* UX sweep A-30 to A-32: the narrow rail, told apart without colour. */
describe('the narrow rail', () => {
  const at = (state: BotPresence['state'], pendingApprovals = 0, budgetPaused = false): Record<string, BotPresence> => ({
    bot_repo: { botId: 'bot_repo', state, pendingApprovals, activeRuns: 1, spendMtdUsd: 0, budgetPaused },
  });

  it("gives an agent its two letters, and a team its own tile instead of the same #", () => {
    const html = render([channel({ name: '#sales-ops' })], [bot()]);
    expect(html).toContain('class="rail-initials" aria-hidden="true">RW<');
    expect(html).toContain('class="rail-tile" aria-hidden="true">SO<');
  });

  it("an agent's count is its approvals only, so the counts add up to Approvals'", () => {
    // Stuck and paused over budget: waiting on you, but not an approval.
    const stuck = render([], [bot()], true, at('stuck', 0, true));
    expect(stuck).not.toContain('badge--needs');
    expect(stuck).not.toContain('rail-count');
    const asks = render([], [bot()], true, at('needs_you', 3, true));
    expect(asks).toContain('title="3 waiting on you">3<');
    expect(asks).toContain('class="rail-count" aria-hidden="true">3<');
  });
});

describe('two letters for a name', () => {
  it('takes the first two words, or the first two letters of one', async () => {
    const { initials } = await import('./Sigil.js');
    expect(initials('Repo Watcher')).toBe('RW');
    expect(initials('Ledger')).toBe('Le');
    expect(initials('sales-ops')).toBe('SO');
    expect(initials('')).toBe('');
  });
});
