/**
 * What each menu item does.
 *
 * The menu bar (lib/menu.ts) is data; this is the one switch it runs through,
 * on every platform. The in-window bar calls it on click, and the Mac shell
 * calls it through `window.__lobstackMenu(id)` when a native item is chosen.
 * Keyboard shortcuts keep their own dispatch in App.tsx (they existed first
 * and fire while no menu is open); both go to the same actions.
 */
import type { Actions } from '../state/app.js';
import { applyTheme, type ThemeChoice } from '../state/app.js';
import { goToPlace } from '../components/TopBar.js';
import { navHistory } from './navHistory.js';
import { railState } from './railState.js';
import { openUrl } from './openUrl.js';
import { CONSOLE_URL, DOCS_URL } from './menu.js';
import { checkForUpdate, isDesktopShell, quitApp, windowAction } from './platform.js';
import { sectionEntry, type SectionId } from './sections.js';
import { zoomIn, zoomOut, zoomReset } from './zoom.js';
import { shortcutsSheet } from './shortcutsSheet.js';
import { terminalState } from './terminalState.js';
import { toggleCanvas } from './codeContext.js';

export interface MenuDeps {
  actions: Actions;
  /** The theme changed from the menu; the caller re-reads it for the checkmark. */
  onTheme?: (t: ThemeChoice) => void;
}

export async function runMenuCommand(id: string, { actions, onTheme }: MenuDeps): Promise<void> {
  const state = actions.store.getSnapshot();

  if (id.startsWith('file.workspace.')) {
    const ws = id.slice('file.workspace.'.length);
    if (ws !== state.activeWorkspaceId) await actions.switchWorkspace(ws);
    return;
  }
  /* Apps & Skills is a window now; the Tools room it replaced still opens it from an older native menu. */
  if (id === 'go.apps' || id === 'go.section.tools') {
    actions.setView({ kind: 'connectors' });
    return;
  }
  if (id.startsWith('go.section.')) {
    actions.setView(sectionEntry(id.slice('go.section.'.length) as SectionId));
    return;
  }
  if (id.startsWith('view.theme.')) {
    const t = id.slice('view.theme.'.length) as ThemeChoice;
    applyTheme(t);
    onTheme?.(t);
    return;
  }

  switch (id) {
    /* ── Lobstack ── */
    case 'app.about':
      actions.setView({ kind: 'settings', tab: 'updates' });
      return;
    case 'app.update': {
      if (!isDesktopShell()) {
        actions.store.toast('info', 'Updates come with the desktop app.');
        return;
      }
      actions.store.toast('info', 'Checking for updates…');
      const found = await checkForUpdate();
      if (found) {
        actions.store.toast('info', `Lobstack ${found.version} is ready to install.`, {
          label: 'Install',
          run: () => actions.setView({ kind: 'settings', tab: 'updates' }),
        });
      } else {
        const v = state.daemonVersion ? ` (${state.daemonVersion})` : '';
        actions.store.toast('info', `You have the latest version${v}.`);
      }
      return;
    }
    case 'app.settings':
      actions.setView({ kind: 'settings' });
      return;
    case 'app.account':
      actions.setView({ kind: 'settings', tab: 'ai' });
      return;
    case 'app.signIn':
      actions.setView({ kind: 'settings', tab: 'ai' });
      void actions.engineSignIn();
      return;
    case 'app.signOut':
      // Signing out removes the key the bots run on, so it asks first -- in a
      // toast, because a menu has nowhere to hold a confirmation.
      actions.store.toast('warn', 'Log out of Lobstack? Agents stop until you log in again.', {
        label: 'Log Out',
        run: () =>
          void actions.engineSignOut().then((r) => {
            if (!r.ok) actions.store.toast('error', r.message);
          }),
      });
      return;
    case 'app.console':
      void openUrl(CONSOLE_URL);
      return;
    case 'app.quit':
      void quitApp();
      return;

    /* ── File ── */
    case 'file.newThread': {
      const t = state.thread;
      if (t) await actions.startThread(t.channelId, t.botId);
      return;
    }
    case 'file.newBot':
      actions.setView({ kind: 'first_bot' });
      return;
    case 'file.newChannel':
      actions.setView({ kind: 'new_channel' });
      return;
    case 'file.newWorkspace':
      actions.setView({ kind: 'new_workspace' });
      return;
    case 'file.import':
    case 'file.export':
      actions.setView({ kind: 'settings', tab: 'sharing' });
      return;
    case 'file.close':
      void windowAction('close');
      return;

    /* ── View ── */
    case 'view.palette':
      actions.store.setPalette(true);
      return;
    case 'view.rail':
      railState.toggle();
      return;
    case 'view.terminal':
      terminalState.toggle();
      return;
    case 'view.canvas':
      toggleCanvas(actions.store.getSnapshot());
      return;
    case 'view.newTerminal':
      terminalState.requestNew();
      return;
    case 'view.zoomIn':
      void zoomIn();
      return;
    case 'view.zoomOut':
      void zoomOut();
      return;
    case 'view.zoomReset':
      void zoomReset();
      return;

    /* ── Go ── */
    case 'go.home':
      actions.setView({ kind: 'home' });
      return;
    case 'go.approvals':
      actions.setView({ kind: 'approvals' });
      return;
    case 'go.library':
      actions.setView({ kind: 'library' });
      return;
    case 'go.back': {
      const place = navHistory.back();
      if (place) goToPlace(actions, place);
      return;
    }
    case 'go.forward': {
      const place = navHistory.forward();
      if (place) goToPlace(actions, place);
      return;
    }

    /* ── Window ── */
    case 'window.minimize':
      void windowAction('minimize');
      return;
    case 'window.maximize':
      void windowAction('toggle_maximize');
      return;

    /* ── Help ── */
    case 'help.docs':
      void openUrl(DOCS_URL);
      return;
    case 'help.shortcuts':
      shortcutsSheet.open();
      return;
    case 'help.report':
      actions.store.openReport({ kind: 'other', what: 'A problem reported from the Help menu', message: '' });
      return;

    default:
      console.warn(`[menu] no command for ${id}`);
  }
}

/** Every id runMenuCommand answers, prefixes included. Kept for the test. */
export const HANDLED_PREFIXES = ['file.workspace.', 'go.section.', 'view.theme.'];
