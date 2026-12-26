import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MODEL_CATALOG, type Bot, type ModelDescriptor, type ProviderView } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { OUTSIDE_AGENT_MODELS } from '../client/fixtures/outsideAgents.js';
import { accountRows, agentRows, initials, runtimeLabel, settleDefault, withCopilotMerged } from '../lib/runtimes.js';
import { RuntimeList } from './RuntimeList.js';
import { Drawer } from './Drawer.js';

/*
 * Settings › Runtime and the Brain tab's Runtime
 * (docs/design/run-any-agent.md): Lobstack first and set apart, the others
 * one plain line each, a status only when it matters, and agent programs
 * never offered as models.
 */

const PROVIDER = {
  engine: 'lobstack',
  configured: 'lobstack',
  locked: false,
  lobstack: { hasKey: true, keyHint: '7c1e', baseUrl: '' },
  byok: { hasKey: false, keyHint: '', baseUrl: '', vendor: 'openai' },
} as unknown as ProviderView;

const CATALOGUE: ModelDescriptor[] = [...MODEL_CATALOG, ...OUTSIDE_AGENT_MODELS];

function bot(patch: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_a',
    workspaceId: 'ws',
    name: 'Ada',
    role: '',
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

function mount(node: JSX.Element, set: Parameters<Store['set']>[0] = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    engine: 'lobstack',
    auth: { authenticated: true, method: 'lobstack', detail: 'Using your Lobstack key ending 7c1e.' },
    provider: PROVIDER,
    models: CATALOGUE,
    bots: [bot()],
    ...set,
  });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

/** What a person reads: the markup without tags. */
const words = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the runtime rows', () => {
  it('lists Lobstack first, then GitHub Copilot and your own key, with the one in use as the default', () => {
    const rows = accountRows({ engine: 'lobstack', auth: { authenticated: true, method: 'lobstack', detail: '' }, provider: PROVIDER });
    expect(rows.map((r) => r.name)).toEqual(['Lobstack', 'GitHub Copilot', 'Your own API key']);
    expect(rows.map((r) => r.isDefault)).toEqual([true, false, false]);
    expect(rows[0]!.status).toBe('signed_in');
    expect(rows[2]!.status).toBe('not_set_up');
  });

  it('says the runtime in use needs signing in, with what it said kept for Details', () => {
    const rows = accountRows({ engine: 'copilot', auth: { authenticated: false, method: 'none', detail: 'Not signed in to GitHub.' }, provider: PROVIDER });
    expect(rows[1]).toMatchObject({ isDefault: true, status: 'needs_sign_in', reason: 'Not signed in to GitHub.' });
  });

  it('gives every agent program one plain line and the status that matters: ready says nothing', () => {
    const rows = agentRows(CATALOGUE);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by['acp:claude-code']).toMatchObject({ name: 'Claude Code', line: 'Uses your Claude subscription', status: null, mark: { kind: 'brand', slug: 'claude' } });
    expect(by['acp:codex']).toMatchObject({ line: 'Uses your ChatGPT plan', status: 'needs_sign_in' });
    expect(by['acp:gemini']).toMatchObject({ name: 'Gemini', status: 'not_installed', installSizeMb: 100 });
    expect(by['acp:hermes']).toMatchObject({ name: 'Hermes', line: 'Runs on your own model account', preview: true, status: 'not_installed', installSizeMb: 165, mark: { kind: 'brand', slug: 'hermes' } });
    expect(by['acp:opencode']).toMatchObject({ mark: { kind: 'brand', slug: 'opencode' } });
    expect(by['acp:cursor']).toMatchObject({ status: 'error', reason: expect.stringContaining('exited') });
    for (const r of rows) expect(r.isDefault).toBe(false);
  });

  it('never makes a runtime that isn’t installed or set up the default: it is marked as picked, for its setup', () => {
    // The demo engine, with GitHub Copilot picked and its program not on this computer (the fixtures' own state).
    const rows = accountRows({ engine: 'mock', auth: null, provider: { ...PROVIDER, configured: 'copilot' } as ProviderView });
    const merged = settleDefault(withCopilotMerged(rows, agentRows(CATALOGUE)).accounts);
    const copilot = merged.find((r) => r.id === 'copilot')!;
    expect(copilot).toMatchObject({ status: 'not_installed', isDefault: false, pickedNotReady: true });
    expect(merged.filter((r) => r.isDefault)).toEqual([]);

    const byok = settleDefault(accountRows({ engine: 'mock', auth: null, provider: { ...PROVIDER, configured: 'byok' } as ProviderView }));
    expect(byok.find((r) => r.id === 'byok')).toMatchObject({ status: 'not_set_up', isDefault: false, pickedNotReady: true });

    // One that can run keeps it.
    const ok = settleDefault(accountRows({ engine: 'lobstack', auth: { authenticated: true, method: 'lobstack', detail: '' }, provider: PROVIDER }));
    expect(ok.map((r) => r.isDefault)).toEqual([true, false, false]);
  });

  it('makes a two-letter tile for a runtime with no clean-licensed mark', () => {
    expect(initials('Qwen Code')).toBe('QC');
    expect(initials('pi')).toBe('PI');
  });

  it('names an agent’s runtime, or the workspace’s', () => {
    expect(runtimeLabel(null, CATALOGUE, 'lobstack')).toBe('Workspace default (Lobstack)');
    expect(runtimeLabel('acp:claude-code', CATALOGUE, 'lobstack')).toBe('Claude Code');
  });
});

describe('Settings › Runtime', () => {
  it('sets Lobstack apart, says in a sentence which runtime is the default and how to switch, with the others folded', () => {
    const html = mount(<RuntimeList />);
    const text = words(html);
    expect(html).toContain('rt-row--featured');
    // No badge to contradict the default: one plain sentence.
    expect(text).not.toMatch(/Recommended/i);
    expect(text).toContain('Your agents run on Lobstack. To change that, open another one below and press Use as default.');
    // Lobstack's own guarantees, said once over the list rather than on every row.
    expect(html.split('aria-label="Asks before acting: yes, Receipts: yes"').length - 1).toBe(1);
    expect(text).toContain('On every runtime:');
    // Hermes is in preview: the promise over the list says preview agents ask before edits only.
    expect(text).toContain('Preview agents ask before edits only');
    expect(text).toContain('Your Lobstack account — free credit to start');
    expect(text).toContain('Default');
    expect(text).toContain('Other runtimes');
    expect(text).toContain('Have an API key instead?');
    expect(text).not.toContain('Claude Code');
  });

  /** Each row's markup, by the name on it. */
  const rowsOf = (html: string): Record<string, string> =>
    Object.fromEntries(
      (html.match(/<button type="button" class="rt-row[^"]*"[\s\S]*?<\/button>/g) ?? []).map((b) => [/rt-row__name">([^<]+)</.exec(b)?.[1] ?? '?', b]),
    );

  it('highlights the default, wherever it is, and not the Lobstack card when Lobstack isn’t it', () => {
    const rows = rowsOf(mount(<RuntimeList />, { engine: 'copilot', provider: { ...PROVIDER, engine: 'copilot', configured: 'copilot' } as ProviderView }));
    expect(rows['GitHub Copilot']).toContain('rt-row--featured');
    expect(words(rows['GitHub Copilot']!)).toContain('Default');
    expect(rows['Lobstack']).not.toContain('rt-row--featured');
    expect(words(rows['Lobstack']!)).not.toContain('Default');
    expect(Object.values(rows).filter((b) => b.includes('rt-row--featured'))).toHaveLength(1);
  });

  it('ROOT CAUSE ("Not installed" and "Default" on one row): a picked runtime that isn’t installed is not the default, and opens on its setup', () => {
    const html = mount(<RuntimeList />, { engine: 'mock', auth: null, provider: { ...PROVIDER, engine: 'mock', configured: 'copilot' } as ProviderView });
    const rows = rowsOf(html);
    const copilot = words(rows['GitHub Copilot']!);
    expect(copilot).toContain('Not installed');
    expect(copilot).not.toContain('Default');
    for (const b of Object.values(rows)) expect(/Not installed|Not set up/.test(words(b)) && /Default/.test(words(b))).toBe(false);
    // No row is highlighted: none is the default.
    expect(html).not.toContain('rt-row--featured');
    const text = words(html);
    expect(text).toContain('GitHub Copilot is picked to run your agents, but it isn’t installed on this computer yet. Install it below, or open another one and press Use as default.');
    expect(text).not.toContain('Your agents run on GitHub Copilot');
    // Its setup is open: the install, behind a yes.
    expect(text).toContain('Install…');
  });

  it('says the guarantees once for every runtime, not on each row', () => {
    const html = mount(<RuntimeList />, { engine: 'copilot', provider: { ...PROVIDER, engine: 'copilot', configured: 'copilot' } as ProviderView });
    const rows = (html.match(/class="rt-row[ "]/g) ?? []).length;
    expect(rows).toBeGreaterThan(3);
    expect(html.split('rt-row__promise"').length - 1).toBe(1);
    expect(words(html)).toContain('On every runtime:');
  });

  it('opens the others when the runtime in use is not Lobstack', () => {
    const text = words(mount(<RuntimeList />, { engine: 'copilot', provider: { ...PROVIDER, engine: 'copilot', configured: 'copilot' } as ProviderView }));
    expect(text).toContain('Collapse');
    expect(text).toContain('Uses your GitHub Copilot plan');
    expect(text).toContain('Claude Code');
    expect(text).toContain('Needs you to log in');
    expect(text).toContain('Not installed');
    expect(text).toContain('Error');
  });

  it('says nothing a person would read as jargon', () => {
    const text = words(mount(<RuntimeList />, { engine: 'copilot', provider: { ...PROVIDER, engine: 'copilot', configured: 'copilot' } as ProviderView }));
    for (const jargon of [/\bCLI\b/, /\bACP\b/, /\bengine\b/i, /outside agent/i, /\(your login\)/]) expect(text).not.toMatch(jargon);
  });
});

describe('the Brain tab’s Runtime', () => {
  const brain = (patch: Partial<Bot>): string =>
    mount(<Drawer />, { bots: [bot(patch)], drawer: { kind: 'bot', botId: 'bot_a', focus: 'model' } });

  it('starts on the workspace’s runtime and lists only real models', () => {
    const html = brain({});
    const text = words(html);
    expect(html).toContain('id="bot-runtime"');
    expect(text).toContain('Workspace default (Lobstack)');
    expect(html).toContain('aria-label="How this agent picks its model"');
    expect(text).not.toContain('own model setting');
    expect(text).not.toContain('Runs on your own');
    expect(text).not.toContain('(your login)');
  });

  it('on an agent program, says it uses that program’s own model setting and offers no models or limits', () => {
    const html = brain({ runtime: 'acp:claude-code' });
    const text = words(html);
    expect(text).toContain('Claude Code');
    expect(text).toContain('Uses Claude Code’s own model setting.');
    expect(text).toContain('It asks before it changes anything, like every agent.');
    expect(html).not.toContain('aria-label="How this agent picks its model"');
    expect(html).not.toContain('id="bot-limits"');
  });

  it('reads an agent saved the old way, with the agent program as its model, as that runtime', () => {
    const text = words(brain({ modelPolicy: { primary: 'acp:codex', light: 'gpt-5.6-luna' } }));
    expect(text).toContain('Uses Codex’s own model setting.');
    expect(text).toContain('Log in from Settings › Runtime, or it asks you in the conversation.');
  });
});
