import { describe, expect, it } from 'vitest';
import { FixtureTransport } from '../client/fixtures.js';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { SETTINGS_SECTION_IDS, settingsOpenFor, type SettingsTab } from './settingsSections.js';

async function booted() {
  const store = new Store();
  await new Actions(store, new FixtureTransport()).boot();
  return { store };
}

describe('opening Settings', () => {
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
});
