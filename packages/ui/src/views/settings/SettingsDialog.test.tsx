import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { SETTINGS_SECTION_IDS, settingsOpenFor, type SettingsTab } from '../../lib/settingsSections.js';
import { SettingsDialog } from './SettingsDialog.js';
import { SETTINGS_SECTIONS } from './sections.js';
import { SettingsSectionView } from '../Settings.js';
import { meterReading } from '../PlanUsage.js';
import { updateLine } from './Updates.js';

async function booted() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, actions, transport };
}

describe('Settings, as a dialog', () => {
  it('is a modal dialog with a name, the nine parts with icons, and a close button', () => {
    const html = renderToStaticMarkup(
      <SettingsDialog open={{ section: 'vault' }} onPick={() => undefined} onClose={() => undefined}>
        <p>body</p>
      </SettingsDialog>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Settings"');
    expect(html).toContain('aria-label="Close settings"');
    const tabs = [...html.matchAll(/class="sx__tab[^"]*"[^>]*>(.*?)<\/button>/g)];
    expect(tabs).toHaveLength(9);
    for (const t of tabs) expect(t[1]).toContain('<svg');
    // Organised around trust: what agents can do, what they know, what runs them. One word each.
    expect(SETTINGS_SECTIONS.map((s) => s.label)).toEqual([
      'General',
      'Permissions',
      'Memory',
      'Runtime',
      'Vault',
      'Devices',
      'Sharing',
      'Advanced',
      'About',
    ]);
    // Sentence case: no label capitalises a word after the first.
    for (const s of SETTINGS_SECTIONS) expect(s.label.split(' ').slice(1).join(' '), s.label).toBe(s.label.split(' ').slice(1).join(' ').toLowerCase());
    // The open part is the one marked current.
    expect(html).toMatch(/class="sx__tab is-on" aria-current="page"><svg[^]*?<span>Vault<\/span>/);
  });

  it('opens over the view instead of replacing it, and closes back to it', async () => {
    const { store } = await booted();
    store.setView({ kind: 'library' });
    store.setView({ kind: 'settings', tab: 'engine' });
    expect(store.getSnapshot().view).toEqual({ kind: 'library' });
    expect(store.getSnapshot().settings).toEqual({ section: 'runtime' });
    store.closeSettings();
    expect(store.getSnapshot().settings).toBeNull();
    expect(store.getSnapshot().view).toEqual({ kind: 'library' });
  });

  it('closes when something in it goes somewhere: a view, or an agent’s drawer', async () => {
    const { store } = await booted();
    store.openSettings('permissions');
    store.setDrawer({ kind: 'bot', botId: 'bot_ledger', focus: 'approvals' });
    expect(store.getSnapshot().settings).toBeNull();
    store.openSettings('runtime');
    store.setView({ kind: 'spend' });
    expect(store.getSnapshot().settings).toBeNull();
    expect(store.getSnapshot().view).toEqual({ kind: 'spend' });
  });

  it('closes when the palette opens over it', async () => {
    const { store } = await booted();
    store.openSettings('general');
    store.setPalette(true);
    expect(store.getSnapshot().settings).toBeNull();
    expect(store.getSnapshot().paletteOpen).toBe(true);
  });

  it('lands every old tab id on the part that holds it now', () => {
    const old: Record<string, ReturnType<typeof settingsOpenFor>> = {
      general: { section: 'general' },
      engine: { section: 'runtime' },
      ai: { section: 'runtime' },
      'what-agents-cost': { section: 'runtime' },
      'what-agents-can-do': { section: 'permissions' },
      'what-agents-know': { section: 'memory' },
      memory: { section: 'memory' },
      permissions: { section: 'permissions' },
      logins: { section: 'vault' },
      runs: { section: 'advanced', anchor: 'runs-on' },
      phone: { section: 'devices', anchor: 'phone' },
      sharing: { section: 'sharing' },
      labs: { section: 'advanced', anchor: 'early' },
      about: { section: 'about' },
      computer: { section: 'devices' },
      updates: { section: 'about' },
      data: { section: 'advanced', anchor: 'data' },
      routing: { section: 'advanced', anchor: 'model-routing' },
      desktop: { section: 'permissions', anchor: 'desktop' },
    };
    for (const [tab, to] of Object.entries(old)) expect(settingsOpenFor(tab as SettingsTab), tab).toEqual(to);
    for (const id of SETTINGS_SECTION_IDS) expect(settingsOpenFor(id)).toEqual({ section: id });
    expect(settingsOpenFor()).toEqual({ section: 'general' });
    expect(settingsOpenFor('nonsense' as SettingsTab)).toEqual({ section: 'general' });
  });

  it('every anchor an old id names exists in the part it opens', async () => {
    const { store, actions, transport } = await booted();
    for (const tab of ['labs', 'phone', 'runs', 'data', 'routing', 'desktop'] as const) {
      const open = settingsOpenFor(tab);
      const html = renderToStaticMarkup(
        <RuntimeProvider runtime={{ store, actions, transport }}>
          <SettingsSectionView section={open.section} />
        </RuntimeProvider>,
      );
      expect(html, tab).toContain(`id="sx-${open.anchor}"`);
    }
  });

  it('renders every part, each with its title and no section paragraph', async () => {
    const { store, actions, transport } = await booted();
    for (const s of SETTINGS_SECTIONS) {
      const html = renderToStaticMarkup(
        <RuntimeProvider runtime={{ store, actions, transport }}>
          <SettingsSectionView section={s.id} />
        </RuntimeProvider>,
      );
      expect(html, s.id).toContain(`id="sx-title">${s.label.replace('&', '&amp;')}</h2>`);
      expect(html, s.id).not.toContain('settings__blurb');
    }
  });

  it('shows the account row in General only', async () => {
    const { store, actions, transport } = await booted();
    for (const s of SETTINGS_SECTIONS) {
      const html = renderToStaticMarkup(
        <RuntimeProvider runtime={{ store, actions, transport }}>
          <SettingsSectionView section={s.id} />
        </RuntimeProvider>,
      );
      expect(html.includes('lsi-row'), s.id).toBe(s.id === 'general');
    }
  });

  it('says no codename or plumbing word where a person reads it, with Show advanced off', async () => {
    const { store, actions, transport } = await booted();
    store.set({ simple: true });
    for (const s of SETTINGS_SECTIONS) {
      if (s.id === 'advanced') continue;
      const html = renderToStaticMarkup(
        <RuntimeProvider runtime={{ store, actions, transport }}>
          <SettingsSectionView section={s.id} />
        </RuntimeProvider>,
      );
      const text = html.replace(/<[^>]+>/g, ' ');
      expect(text, s.id).not.toMatch(/\bNex\b|\bGateway\b|\bConsole\b|90th percentile|[Cc]ache (read|write)|RECOMMENDED|Recommended|BotFather/);
    }
  });

  it('has no memory budget, no learning budget and no "Let Nex route messages"', async () => {
    const { store, actions, transport } = await booted();
    for (const s of SETTINGS_SECTIONS) {
      const html = renderToStaticMarkup(
        <RuntimeProvider runtime={{ store, actions, transport }}>
          <SettingsSectionView section={s.id} />
        </RuntimeProvider>,
      );
      expect(html, s.id).not.toMatch(/Memory budget|learning budget|route messages/i);
    }
  });

  it('keeps Log In and Log Out in the brand casing on the account row', async () => {
    const src = readFileSync(new URL('../../components/LobstackSignIn.tsx', import.meta.url), 'utf8');
    const row = src.slice(src.indexOf('function AccountRow('), src.indexOf('function LobstackGlyph('));
    expect(row).toContain("'Log In'");
    expect(row).toContain('Log Out');
  });

  it('General has no Skin row while only one skin is offered', async () => {
    const { store, actions, transport } = await booted();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <SettingsSectionView section="general" />
      </RuntimeProvider>,
    );
    expect(html).toContain('>Theme<');
    expect(html).not.toContain('>Skin<');
    expect(html).not.toContain('Cyber Deck');
    expect(html).not.toContain('skinpick');
  });

  it('Runtime is only what runs your agents: usage and the plan are in Spend', async () => {
    const { store, actions, transport } = await booted();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <SettingsSectionView section="runtime" />
      </RuntimeProvider>,
    );
    expect(html).toContain('id="sx-title">Runtime</h2>');
    expect(html).not.toMatch(/Manage plan|Additional credit|All agents this month|Open Spend|role="meter"/);
  });

  it('draws no red and no gold of its own', () => {
    const css = readFileSync(new URL('./settings.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/--yes\b|--danger\b/);
    expect(css).toMatch(/:focus-visible/);
    expect(css).not.toMatch(/:focus\s*[{,]/);
    expect(css).toMatch(/prefers-reduced-motion/);
  });
});

describe('Spend › Plan and usage meter', () => {
  it('shows a paid plan’s included usage as a share used, with when it resets', () => {
    const r = meterReading({ welcome: null, weekly: null, included: { usd: 10, usedUsd: 3.2, resetsAt: '2026-11-01T00:00:00Z' }, creditUsd: 25, topUps: true });
    expect(r).toMatchObject({ label: 'Included with your plan', detail: '$3.20 of $10', resets: 'Resets Nov 1' });
    expect(Math.round(r!.used * 100)).toBe(32);
  });

  it('falls back to the free credit, and to nothing', () => {
    expect(meterReading({ welcome: { remainingUsd: 4, expiresAt: null }, weekly: null, included: null, creditUsd: null, topUps: false })).toMatchObject({
      label: 'Free credit',
      detail: '$4 of $5 left',
    });
    expect(meterReading(null)).toBeNull();
    expect(meterReading({ welcome: null, weekly: null, included: null, creditUsd: 3, topUps: true })).toBeNull();
  });
});

describe('About', () => {
  it('says what the updater is doing in one line', () => {
    expect(updateLine({ kind: 'idle' }, false)).toMatch(/no update channel/);
    expect(updateLine({ kind: 'current' }, true)).toBe('You are on the latest version.');
    expect(updateLine({ kind: 'restart' }, true)).toBe('Installed. Close and reopen the app to finish.');
    expect(updateLine({ kind: 'failed', phase: 'downloading', message: 'offline' }, true)).toBe('Could not download the update: offline');
  });

  it('links to the open-source licences the build ships, once, under the version card', async () => {
    const { store, actions, transport } = await booted();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <SettingsSectionView section="about" />
      </RuntimeProvider>,
    );
    const links = [...html.matchAll(/<a [^>]*href="\/THIRD_PARTY_LICENSES\.txt"[^>]*>([^<]*)<\/a>/g)];
    expect(links).toHaveLength(1);
    expect(links[0]![1]).toBe('Open-source licences');
    expect(links[0]![0]).toContain('class="linkish"');
    expect(html).toMatch(/<p class="sx-note"><a [^>]*THIRD_PARTY_LICENSES/);
  });
});
