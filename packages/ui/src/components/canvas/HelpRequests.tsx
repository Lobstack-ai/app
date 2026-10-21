import { useEffect } from 'react';
import type { BrowserHelpRequest } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { canvasState } from '../../lib/canvasState.js';
import { browserHelp, useHelpRequest } from './browserHelp.js';
import { checkNotes } from './checkNotes.js';
import './browser.css';

/*
 * A bot asking the person to drive (B2), heard wherever the person is.
 *
 * Mounted once beside the canvas. A request opens the bot's browser tab,
 * where the request itself is shown (BrowserTab.tsx) with Take Over and Not
 * Now. When the canvas is a sheet -- a narrow window, or a phone -- the tab
 * opening is easy to miss under a thumb or behind a scrim, so a toast says
 * it as well, with the way back to it.
 *
 * Asks for the requests still waiting when it starts, for a window opened
 * after one was made. That ask is quiet when it fails: a daemon that does
 * not know the method yet is not news to the person.
 */
export function HelpRequests(): null {
  const actions = useActions();
  const state = useAppState();
  const workspace = state.activeWorkspaceId;

  useEffect(() => {
    let live = true;
    const heard = (request: BrowserHelpRequest): boolean =>
      hearHelp(request, {
        open: (botId) => canvasState.openBrowser(botId),
        narrow: () => canvasState.getSnapshot().band !== 'wide',
        toast: (message, action) => actions.store.toast('info', message, action),
        nameOf: (botId) => actions.store.getSnapshot().bots.find((b) => b.id === botId)?.name ?? 'An agent',
      });
    void actions.transport.request('browser.helpRequests', {}).then(
      (waiting) => {
        if (live && Array.isArray(waiting)) for (const r of waiting) heard(r);
      },
      () => undefined,
    );
    /* Human checks unattended runs met, for Home › Needs you. Quiet when the daemon is older. */
    void actions.transport.request('browser.checkNotes', {}).then(
      (notes) => {
        if (live && Array.isArray(notes)) checkNotes.set(notes);
      },
      () => undefined,
    );
    const offNotes = actions.listen('browser.checkNotes', ({ notes }) => checkNotes.set(notes));
    const offHelp = actions.listen('browser.help', ({ request }) => heard(request));
    const offEnded = actions.listen('browser.helpEnded', ({ botId, runId }) => browserHelp.end(botId, runId));
    /* A request that lapsed while this window slept, or whose ending was missed. */
    const tick = globalThis.setInterval(() => browserHelp.expire(), 15_000);
    return () => {
      live = false;
      offHelp();
      offEnded();
      offNotes();
      globalThis.clearInterval(tick);
      /* Another workspace's bots are not asking this one. */
      browserHelp.clear();
      checkNotes.set([]);
    };
  }, [actions, workspace]);

  return null;
}

export interface HelpDeps {
  open: (botId: string) => void;
  /** The canvas is a sheet (a narrow window or a phone), not a pane beside the conversation. */
  narrow: () => boolean;
  toast: (message: string, action: { label: string; run: () => void }) => void;
  nameOf: (botId: string) => string;
}

/**
 * A request heard: remembered, its bot's browser opened on it, and on a
 * narrow window a toast as well. A request heard twice (the list on start
 * repeating an event) does nothing the second time. Returns whether it was new.
 */
export function hearHelp(request: BrowserHelpRequest, deps: HelpDeps, store = browserHelp): boolean {
  if (!store.put(request)) return false;
  deps.open(request.botId);
  if (deps.narrow()) {
    deps.toast(`${deps.nameOf(request.botId)} needs you in its browser.`, { label: 'Open', run: () => deps.open(request.botId) });
  }
  return true;
}

/**
 * The mark on a browser tab whose bot is waiting for the person, for the tab
 * strip to show when that tab is not in front. Nothing when nobody is asking.
 */
export function BrowserHelpChip({ botId }: { botId: string }): JSX.Element | null {
  const request = useHelpRequest(botId);
  if (!request) return null;
  return (
    <span className="bhelp-chip" title={request.reason}>
      Needs you
    </span>
  );
}
