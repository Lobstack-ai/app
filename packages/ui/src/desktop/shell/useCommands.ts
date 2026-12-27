import { useRef } from 'react';
import { applyTheme, useActions, useAppState } from '../../state/app.js';
import { copyText } from '../../lib/clipboard.js';
import { runMenuCommand } from '../../lib/menuCommands.js';
import { shortcutsSheet } from '../../lib/shortcutsSheet.js';
import { calendarAt } from '../agenda.js';
import { WIN_ID } from '../apps.js';
import { filesAt } from '../filesAt.js';
import { toggleFullScreen } from '../fullScreen.js';
import { lockNow } from '../machine.js';
import { openFile } from '../openFile.js';
import { openNewAgent } from '../os/agents/newAgentAt.js';
import type { PageId } from '../os/settings/pages.js';
import { stage } from '../parts.js';
import { pauseEveryone } from '../pause.js';
import { deskPrefs, easePrefs } from '../prefs.js';
import { openSearch } from '../search/searchAt.js';
import { setupAgain } from '../setupAgain.js';
import { tell } from '../tell.js';
import { openTool } from '../tools.js';
import { askWindow, useFacts } from '../windowAsk.js';
import { addFiles } from '../os/files/work.js';
import { pickOwn } from './addFiles.js';
import { APP_IDS, closeApp, minimizeApp, showDesktop, snapApp, toggleFill, winOf, type AppId, type Desk } from '../windows.js';
import { deskDo } from './DeskIcons.js';
import { goSettings } from './goSettings.js';
import { switchWindows } from './Switcher.js';

/** What each of the desktop's commands does (menus.ts names them). */
export interface CommandDoes {
  desk: Desk;
  front: AppId | null;
  setDesk: (change: (d: Desk) => Desk) => void;
  open: (app: AppId) => void;
  /** To the workspace beside this one. */
  stepSpace: (by: 1 | -1) => void;
  /** The window in front, to another workspace. */
  moveTo: (space: string) => void;
  overview: () => void;
  /** Start, with every app showing. */
  startAll: () => void;
  about: () => void;
  /** Open it, bring it forward, or tuck it away when it is in front: what its button in the dock does. */
  press: (app: AppId) => void;
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const field = (): Field | null => {
  const a = document.activeElement;
  return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? a : null;
};
const typing = (): boolean => field() !== null || (document.activeElement as HTMLElement | null)?.isContentEditable === true;

export async function paste(): Promise<void> {
  if (!typing()) return tell('Pick where it goes first, then paste', { warn: true });
  try {
    const text = await navigator.clipboard.readText();
    if (text && document.execCommand('insertText', false, text)) return;
  } catch {
    /* Reading it is not allowed here: the key still is. */
  }
  tell('Press Ctrl+V to paste. The OS asks before an agent reads your clipboard');
}

const SEARCH = 'input[type="search"], .p-search input, input[placeholder^="Search"], input[placeholder^="Find"]';
function findIn(app: AppId | null): void {
  const el = app ? document.getElementById(WIN_ID[app])?.querySelector<HTMLInputElement>(SEARCH) : null;
  if (el) {
    el.focus();
    el.select();
  } else if (app === 'browser' || app === 'code' || app === 'terminal') askWindow(app, 'find');
  else tell('This app has nothing to search');
}

/** A tool that nobody has drawn on this screen says so, rather than do nothing. */
const tool = (...args: Parameters<typeof openTool>): void => {
  if (!openTool(...args)) tell('That isn’t in this version of LobstackOS yet', { warn: true });
};

export function useCommands(does: CommandDoes): (cmd: string) => void {
  const state = useAppState();
  const actions = useActions();
  const facts = useFacts();
  const byDesk = useRef<AppId[]>([]);
  const { front, setDesk, open } = does;
  const onFront = (change: (d: Desk, app: AppId) => Desk): void => {
    if (front) setDesk((d) => change(d, front));
  };
  /** Into the folder Files shows, or onto the desktop. */
  const addTo = (here: boolean): void => {
    const shown = here ? facts.files?.folder : null;
    pickOwn((files) => {
      if (shown) return void addFiles(actions, files, shown);
      void actions.transport.request('files.places', {}).then(
        ({ places }) => {
          const to = places.find((x) => x.id === 'desktop') ?? places.find((x) => x.id === 'home');
          if (to) void addFiles(actions, files, to.path);
        },
        (err: unknown) => tell(err instanceof Error ? err.message : String(err), { warn: true }),
      );
    });
  };
  return (cmd) => {
    const [name, rest] = cmd.includes(':') ? [cmd.slice(0, cmd.indexOf(':')), cmd.slice(cmd.indexOf(':') + 1)] : [cmd, ''];
    switch (name) {
      case 'open':
        return open(rest as AppId);
      case 'press':
        return does.press(rest as AppId);
      case 'shut':
        return setDesk((d) => (winOf(d, rest as AppId) ? closeApp(d, rest as AppId) : d));
      case 'snap':
        return onFront((d, app) => snapApp(d, app, rest === 'left' ? 'left' : 'right'));
      case 'move':
        return does.moveTo(rest);
      case 'set':
        return goSettings(actions, rest as PageId);
      case 'newSpace':
        /* The sheet that asks its name, folder and agents (Workspaces.tsx). */
        return void globalThis.dispatchEvent(new CustomEvent('lobstack:new-workspace', { cancelable: true, detail: { name: rest } }));
      case 'desk':
        if (rest === 'addApp') {
          does.startAll();
          return actions.store.toast('info', 'Drag an app to the desktop, or right-click it');
        }
        if (rest === 'sort') return deskDo('sort');
        if (rest.startsWith('newFolder')) {
          const [x, y] = rest.split(':')[1]?.split(',').map(Number) ?? [];
          return deskDo('newFolder', x !== undefined && y !== undefined ? { x, y } : undefined);
        }
        return addTo(false);
      case 'files':
        if (rest === 'trash') {
          filesAt.trash();
          return open('files');
        }
        return void actions.transport.request('files.places', {}).then(({ places }) => {
          const to = places.find((x) => x.id === rest)?.path;
          if (to) filesAt.folder(to);
          else open('files');
        }, () => open('files'));
      case 'store':
        return actions.store.openApps({ filter: 'all', shelf: rest });
      case 'mail':
      case 'code':
        return askWindow(name, rest);
      case 'calendar':
        return calendarAt.open();
      case 'dock':
        return rest === 'hide' ? deskPrefs.set({ dockHide: !deskPrefs.get().dockHide }) : deskPrefs.set({ dockAgents: !deskPrefs.get().dockAgents });
    }
    switch (cmd) {
      case 'new':
        if (front === 'mail' || front === 'calendar' || front === 'browser' || front === 'code') return askWindow(front, 'new');
        if (front === 'terminal') return askWindow('terminal', 'clear');
        if (front === 'files') return void globalThis.dispatchEvent(new CustomEvent('lobstack:new-folder'));
        if (front === 'agents') return openNewAgent();
        return openSearch(actions);
      case 'search':
        return openSearch(actions);
      case 'print':
        return tool('print', { app: front, ...(front === 'files' && facts.files?.picked ? { path: facts.files.picked.path } : {}) });
      case 'scan':
        return tool('scan');
      case 'addFiles':
        return addTo(front === 'files');
      case 'close':
        return onFront(closeApp);
      case 'lock':
        return void lockNow(actions);
      case 'logOut':
        return void runMenuCommand('app.signOut', { actions });
      case 'logIn':
        return void runMenuCommand('app.signIn', { actions });
      case 'quit':
        return void runMenuCommand('app.quit', { actions });
      case 'undo':
      case 'redo':
        if (!typing()) return tell(cmd === 'undo' ? 'Nothing to undo here' : 'Nothing to redo here');
        return void document.execCommand(cmd);
      case 'cut':
        return void document.execCommand('cut');
      case 'copy': {
        const f = field();
        const text = f ? f.value.slice(f.selectionStart ?? 0, f.selectionEnd ?? 0) : String(getSelection() ?? '');
        if (!text) return tell('Pick something to copy first', { warn: true });
        return void copyText(text).then((ok) => tell(ok ? 'Copied' : 'Couldn’t copy it. Press Ctrl C', { warn: !ok }));
      }
      case 'paste':
        return void paste();
      case 'clipboard':
        return tool('clipboard', { tab: 'clip' });
      case 'emoji':
        return tool('emoji', { tab: 'emo' });
      case 'selectAll': {
        const f = field();
        if (f) return f.select();
        return selectWindow(front);
      }
      case 'selectWindow':
        return selectWindow(front);
      case 'find':
        return findIn(front);
      case 'light':
      case 'dark':
        return applyTheme(cmd);
      case 'bigText':
        return easePrefs.set({ text: easePrefs.get().text > 0 ? 0 : 1 });
      case 'zoom':
        return onFront(toggleFill);
      case 'fullScreen':
        return void toggleFullScreen();
      case 'overview':
        return does.overview();
      case 'magnify':
        return tool('magnify');
      case 'record':
        return tool('record');
      case 'askAbout':
        return tool('ask');
      case 'askWindow':
        return tool('ask', front ? { app: front, el: document.getElementById(WIN_ID[front]) } : {});
      case 'approvals':
      case 'receipts':
      case 'work':
      case 'agents':
        return actions.setView({ kind: cmd });
      case 'automations':
        return actions.setView({ kind: 'routines' });
      case 'access':
        return goSettings(actions, 'permissions');
      case 'pauseAll':
        return void pauseEveryone(actions, !state.agentsPaused);
      case 'newAgent':
        return openNewAgent();
      case 'storeAgents':
        return actions.store.openApps({ filter: 'all', shelf: 'agents' });
      case 'astac':
      case 'learnAstac':
        return open('code');
      case 'newWindow':
        if (facts.files?.picked) openFile(facts.files.picked, { newWindow: true });
        return;
      case 'minimize':
        return onFront(minimizeApp);
      case 'switch':
        return switchWindows();
      case 'nextSpace':
        return does.stepSpace(1);
      case 'prevSpace':
        return does.stepSpace(-1);
      case 'showDesktop':
        return setDesk((d) => {
          const [next, tucked] = showDesktop(d, byDesk.current);
          byDesk.current = tucked;
          return next;
        });
      case 'keys':
        return shortcutsSheet.isOpen() ? shortcutsSheet.close() : shortcutsSheet.open();
      case 'shellHelp':
        return askWindow('terminal', 'help');
      case 'problem':
        return goSettings(actions, 'problem');
      case 'setup':
        return setupAgain(true);
      case 'about':
        return does.about();
    }
  };
}

function selectWindow(app: AppId | null): void {
  const el = app ? document.getElementById(WIN_ID[app])?.querySelector('.p-inner') : stage();
  const s = getSelection();
  if (!el || !s) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  s.removeAllRanges();
  s.addRange(r);
}
export const isApp = (id: string): id is AppId => (APP_IDS as readonly string[]).includes(id);
