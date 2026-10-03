import { describe, expect, it, vi } from 'vitest';

vi.mock('./openUrl.js', () => ({ openUrl: vi.fn(async () => undefined) }));

import { accelLabel, accelNative, buildMenus, commandIds, titleCase, type MenuContext, type MenuItemSpec } from './menu.js';
import { runMenuCommand } from './menuCommands.js';
import { shortcutLabel, type ShortcutId } from './shortcuts.js';

const base: MenuContext = {
  mac: false,
  version: '0.10.1',
  workspaces: [
    { id: 'w1', name: 'brandon’s workspace' },
    { id: 'w2', name: 'Acme' },
  ],
  activeWorkspaceId: 'w1',
  theme: 'system',
  signedIn: true,
  inThread: true,
  railCollapsed: false,
  desktop: true,
};

function labels(items: MenuItemSpec[], out: string[] = []): string[] {
  for (const i of items) {
    if (i.kind === 'item' || i.kind === 'role') out.push(i.label);
    if (i.kind === 'sub') {
      out.push(i.label);
      labels(i.items, out);
    }
  }
  return out;
}

function fakeActions() {
  const calls: string[] = [];
  const note = (name: string) => (...args: unknown[]) => {
    calls.push(`${name}${args.length ? ' ' + JSON.stringify(args[0]) : ''}`);
    return Promise.resolve({ ok: true });
  };
  const actions = {
    setView: note('setView'),
    setDrawer: note('setDrawer'),
    switchWorkspace: note('switchWorkspace'),
    startThread: note('startThread'),
    engineSignIn: note('engineSignIn'),
    engineSignOut: note('engineSignOut'),
    store: {
      getSnapshot: () => ({
        activeWorkspaceId: 'w1',
        daemonVersion: '0.10.1',
        thread: { channelId: 'c1', botId: 'b1' },
      }),
      setPalette: note('setPalette'),
      toast: note('toast'),
      openReport: note('openReport'),
    },
  };
  return { actions, calls };
}

describe('the menu bar', () => {
  it('has the seven menus a desktop app has, Lobstack first', () => {
    expect(buildMenus(base).map((m) => m.label)).toEqual(['Lobstack', 'File', 'Edit', 'View', 'Go', 'Window', 'Help']);
  });

  it('capitalises every word of every label, and never a workspace name', () => {
    for (const ctx of [base, { ...base, mac: true }, { ...base, signedIn: false }]) {
      const menus = buildMenus(ctx);
      const all = menus.flatMap((m) => labels(m.items));
      const names = new Set(ctx.workspaces.map((w) => w.name));
      for (const l of all) {
        if (names.has(l)) continue;
        expect(l, l).toBe(titleCase(l));
      }
      // Brandon's examples, verbatim.
      expect(all).toContain('Check For Updates…');
      expect(all).toContain('Create Workspace…');
      // The user's own words stay theirs.
      expect(all).toContain('brandon’s workspace');
    }
    expect(labels(buildMenus(base)[0]!.items)).toContain('Sign Out');
    expect(labels(buildMenus({ ...base, signedIn: false })[0]!.items)).toContain('Sign In With Lobstack…');
  });

  it('shows the same keys the shortcut table dispatches', () => {
    const pairs: Array<[string, ShortcutId | 'palette']> = [
      ['go.home', 'home'],
      ['go.approvals', 'approvals'],
      ['go.library', 'library'],
      ['view.rail', 'rail'],
      ['go.back', 'back'],
      ['go.forward', 'forward'],
      ['app.settings', 'settings'],
      ['view.palette', 'palette'],
      ['view.canvas', 'canvas'],
    ];
    for (const mac of [false, true]) {
      const flat: MenuItemSpec[] = [];
      const walk = (items: MenuItemSpec[]): void =>
        items.forEach((i) => (i.kind === 'sub' ? walk(i.items) : flat.push(i)));
      buildMenus({ ...base, mac }).forEach((m) => walk(m.items));
      for (const [id, sc] of pairs) {
        const it = flat.find((i) => i.kind === 'item' && i.id === id);
        expect(it && it.kind === 'item' && it.accel, id).toBeTruthy();
        if (it?.kind === 'item' && it.accel) expect(accelLabel(it.accel, mac), id).toBe(shortcutLabel(sc, mac));
      }
    }
  });

  it('runs every command it offers, on every platform', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const ctx of [base, { ...base, mac: true }, { ...base, signedIn: false }]) {
      for (const id of commandIds(buildMenus(ctx))) {
        const { actions } = fakeActions();
        await runMenuCommand(id, { actions: actions as never });
      }
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('goes where the rail goes', async () => {
    const { actions, calls } = fakeActions();
    await runMenuCommand('go.approvals', { actions: actions as never });
    await runMenuCommand('file.newWorkspace', { actions: actions as never });
    await runMenuCommand('file.workspace.w2', { actions: actions as never });
    await runMenuCommand('file.newThread', { actions: actions as never });
    expect(calls).toEqual([
      'setView {"kind":"approvals"}',
      'setView {"kind":"new_workspace"}',
      'switchWorkspace "w2"',
      'startThread "c1"',
    ]);
  });

  it('asks before signing out', async () => {
    const { actions, calls } = fakeActions();
    await runMenuCommand('app.signOut', { actions: actions as never });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^toast "warn"/);
  });

  it('leaves Quit and the window to the Mac itself', () => {
    const mac = buildMenus({ ...base, mac: true });
    const roles = mac.flatMap((m) => m.items).filter((i) => i.kind === 'role').map((i) => i.kind === 'role' && i.role);
    expect(roles).toEqual(expect.arrayContaining(['quit', 'hide', 'copy', 'paste', 'minimize']));
    expect(commandIds(mac)).not.toContain('app.quit');
    expect(commandIds(buildMenus(base))).toContain('app.quit');
  });

  it('writes accelerators the way the shell reads them', () => {
    expect(accelNative('Mod+Shift+Z')).toBe('CmdOrCtrl+Shift+Z');
    expect(accelLabel('Mod+Shift+Z', true)).toBe('⌘⇧Z');
    expect(accelLabel('Mod+,', false)).toBe('Ctrl+,');
  });
});
