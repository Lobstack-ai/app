import { useState } from 'react';
import { astacProgram, botRuntime } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { canvasState } from '../../lib/canvasState.js';
import { pickFiles } from '../../lib/platform.js';
import { CodeSheet } from '../os/agents/CodeSheet.js';
import { inAstac } from '../os/agents/code.js';
import { goApp } from '../goApp.js';
import { idOf, isOutside, useDeskNow, useItems, usePlacing } from '../items.js';
import { itemMenu, rowsOf } from '../menus.js';
import type { ItemKey } from '../placed.js';
import { winOf, type AppId } from '../windows.js';
import { command } from './command.js';
import { aboveDock, rightMenu } from './Right.js';
import { UninstallAsk } from './UninstallAsk.js';

/** Right-click on an app or an agent, in the dock, in Start or on the desktop. `shut`: what goes away before it acts. */
export function useItemMenu(shut?: () => void): { show: (key: ItemKey, at: { x: number; y: number }, dock?: boolean) => void; sheets: JSX.Element | null } {
  const state = useAppState();
  const actions = useActions();
  const desk = useDeskNow();
  const { item } = useItems();
  const place = usePlacing();
  const [code, setCode] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);

  const show = (key: ItemKey, at: { x: number; y: number }, dock = false): void => {
    const it = item(key);
    if (!it) return;
    const bot = it.kind === 'agent' ? state.bots.find((b) => b.id === idOf(key)) : undefined;
    const run = (cmd: string): void => {
      /* Start stays up behind what only changes where a thing is kept. */
      if (!/^item:(on|off)|^agent:pause/.test(cmd)) shut?.();
      if (cmd.startsWith('project:')) {
        command('open:code');
        return canvasState.openCode(cmd.slice(8));
      }
      switch (cmd) {
        case 'item:open':
          return it.open();
        case 'item:close':
          return command(`shut:${key}`);
        case 'item:onDesk':
          return place.onDesk(key);
        case 'item:offDesk':
          return place.put('desk', key, false);
        case 'item:onDock':
          return place.put('dock', key, true);
        case 'item:offDock':
          return place.put('dock', key, false);
        case 'item:onStart':
          return place.put('pins', key, true);
        case 'item:offStart':
          return place.put('pins', key, false);
        case 'item:info':
          return it.open();
        case 'item:remove':
          return setGone(idOf(key));
      }
      if (!bot) return command(cmd);
      switch (cmd) {
        case 'agent:give':
          return void giveTo(actions, bot.id);
        case 'agent:page':
          return actions.setView({ kind: 'agent', botId: bot.id });
        case 'agent:code':
          if (isOutside(bot)) return goApp('code');
          return setCode(bot.id);
        case 'agent:receipts':
          return actions.setView({ kind: 'receipts', botId: bot.id });
        case 'agent:pause':
          return void actions.updateBot(bot.id, { paused: !bot.paused }).then(() => actions.store.toast('info', `${bot.name} ${bot.paused ? 'resumed' : 'paused'}`));
      }
    };
    const up = it.kind === 'app' && desk ? winOf(desk, key as AppId) !== undefined : false;
    const rows = rowsOf(
        itemMenu({ key, name: it.name, up, onDesk: place.has('desk', key), inDock: place.has('dock', key), pinned: place.has('pins', key), ...(bot ? { paused: bot.paused === true, outside: isOutside(bot) } : {}), projects: state.repos.filter((r) => r.state === 'ready') }),
        run,
      );
    rightMenu(dock ? aboveDock(at, rows.length) : at, rows);
  };

  const shown = code ? state.bots.find((b) => b.id === code) : undefined;
  const sheets = shown && !astacProgram(botRuntime(shown)) ? <CodeSheet name={shown.name} program={inAstac(shown, state.routines.find((r) => r.botId === shown.id && r.enabled))} onClose={() => setCode(null)} /> : gone ? <UninstallAsk connectorId={gone} onClose={() => setGone(null)} /> : null;
  return { show, sheets };
}

export const askAbout = (files: readonly string[]): string => `Have a look at ${files.length === 1 ? 'this file' : 'these files'}:\n${files.join('\n')}\n`;

/** Files for an agent: it reads them with what the person gives it, and nothing is copied. */
export async function giveTo(actions: ReturnType<typeof useActions>, botId: string, paths?: readonly string[]): Promise<void> {
  const files = paths ?? (await pickFiles(true));
  if (files === null) return actions.openBot(botId);
  if (files.length > 0) await actions.openBotWith(botId, askAbout(files));
}
