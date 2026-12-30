import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, MethodName, MethodParams, MethodResults } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { BotIntro, BotStarters, ReadinessList } from './Readiness.js';
import { repoChipLabel } from './RepoPanel.js';

const bot: Bot = {
  id: 'bot_a',
  workspaceId: 'ws',
  name: 'Ada',
  role: 'reviews pull requests',
  systemPrompt: '',
  profileMd: '',
  modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
  connectorIds: [],
  skillIds: [],
  approvalPolicy: 'ask_on_write',
  budgetUsd: 0,
  repoId: null,
  billTo: null,
  avatar: null,
  archived: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function render(node: JSX.Element, authenticated: boolean): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [bot],
    auth: { authenticated, method: authenticated ? 'byok' : 'none', detail: authenticated ? 'OpenAI' : 'No key is set.' },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>,
  );
}

describe('the readiness list', () => {
  it('names a signed-out engine as the block, with a button to fix it', () => {
    const html = render(<ReadinessList bot={bot} />, false);
    expect(html).toContain('ready--block');
    expect(html).toContain('No key is set.');
    expect(html).toContain('Choose an AI account');
  });

  it('reads as ready when nothing is wrong, and the compact form then shows nothing', () => {
    expect(render(<ReadinessList bot={bot} />, true)).toContain('Ada is ready to work');
    expect(render(<ReadinessList bot={bot} compact />, true)).toBe('');
  });
});

describe('a new conversation', () => {
  it('opens on the agent’s Lob and one question, by its name (the conversation design, 2026-12-15)', () => {
    const html = render(<BotIntro bot={bot} />, true);
    expect(html).toContain('What should Ada do?');
    // A team's new conversation asks the team.
    expect(render(<BotIntro />, true)).toContain('What should your team do today?');
    expect(html).toContain('<h1 class="intro__greeting">');
    // Ready, so nothing stands in the way.
    expect(html).not.toContain('class="ready');
  });

  it('has things to ask under the box, the promise, and in Advanced what it can do', () => {
    const html = render(<BotStarters bot={bot} />, true);
    expect(html).toContain('class="starter"');
    expect(html.match(/class="starter"/g)!.length).toBeLessThanOrEqual(3);
    expect(html).toContain('Your agents ask before they change anything, and every reply ends with a receipt.');
    expect(html).toContain('Reviews pull requests'); // the stored role is lower-case; its own line starts with a capital (roleLine)
    expect(html).toContain('What Ada can do');
    // Nothing bound, so it says so and offers the way to change that.
    expect(html).toContain('can search and read the web, but can&#x27;t touch your tools yet');
  });
});

/*
 * THE COLD START.
 *
 * A bot with a repository, and a window that has just opened. The list used to
 * arrive only when Connectors or the repository panel was opened, so until
 * then the bot's chip read "Repository" and its readiness said, in red, that
 * the repository "has been removed". It had not. It had not been asked for.
 */
describe('a bound repository after a cold start', () => {
  const bound = (): Bot => ({ ...bot, repoId: 'repo_gateway' });

  /** The fixture daemon, with one bot bound to its repository, counting `repo.list`. */
  class Daemon extends FixtureTransport {
    repoListCalls = 0;
    constructor(private readonly sendsRepos = true) {
      super();
    }
    override async request<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]> {
      if (method === 'repo.list') this.repoListCalls += 1;
      const result = await super.request(method, params);
      if (method !== 'system.bootstrap') return result;
      const boot = result as MethodResults['system.bootstrap'];
      const bots = boot.bots.map((b, i) => (i === 0 ? { ...b, repoId: 'repo_gateway' } : b));
      const out: MethodResults['system.bootstrap'] = { ...boot, bots };
      if (!this.sendsRepos) delete out.repos;
      return out as MethodResults[M];
    }
  }

  function renderWith(store: Store, transport: FixtureTransport, node: JSX.Element): string {
    const actions = new Actions(store, transport);
    return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
  }

  it('never says "removed" while the list has not arrived', () => {
    const store = new Store();
    store.set({ ready: true, bots: [bound()], auth: { authenticated: true, method: 'byok', detail: 'OpenAI' } });
    const html = renderWith(store, new FixtureTransport(), <ReadinessList bot={bound()} />);
    expect(html).not.toContain('has been removed');
    expect(html).toContain('Still checking the repository.');
  });

  it('knows the repository straight after boot, without opening Connectors or the panel', async () => {
    const store = new Store();
    const daemon = new Daemon();
    await new Actions(store, daemon).boot();

    const state = store.getSnapshot();
    expect(state.reposLoaded).toBe(true);
    // It came with the bootstrap; nothing had to go and fetch it.
    expect(daemon.repoListCalls).toBe(0);
    const first = state.bots[0]!;
    expect(first.repoId).toBe('repo_gateway');

    const html = renderWith(store, daemon, <ReadinessList bot={first} />);
    expect(html).not.toContain('has been removed');
    expect(html).toContain('Works in api-gateway (main).');
    // And the thread's chip names it.
    expect(repoChipLabel(state.repos.find((r) => r.id === first.repoId))).toEqual({ text: 'api-gateway', bad: false });
  });

  it('asks an older daemon, whose bootstrap has no repositories, for the list at boot', async () => {
    const store = new Store();
    const daemon = new Daemon(false);
    await new Actions(store, daemon).boot();

    expect(daemon.repoListCalls).toBe(1);
    const state = store.getSnapshot();
    expect(state.reposLoaded).toBe(true);
    expect(renderWith(store, daemon, <ReadinessList bot={state.bots[0]!} />)).not.toContain('has been removed');
  });

  it('still says "removed" once the list is in and the repository is not in it', () => {
    const store = new Store();
    store.set({ ready: true, bots: [bound()], auth: { authenticated: true, method: 'byok', detail: 'OpenAI' } });
    store.setRepos([]);
    expect(renderWith(store, new FixtureTransport(), <ReadinessList bot={bound()} />)).toContain('has been removed');
  });
});
