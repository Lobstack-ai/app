import { useEffect } from 'react';
import { leadArtifact, type Artifact, type Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { canvasState, fileKey, useCanvas } from '../lib/canvasState.js';
import { bandFor } from '../lib/railState.js';
import { artifactTarget, type ViewerTarget } from './ArtifactViewer.js';
import { fixturesRequested } from '../client/fixtures.js';
import { CanvasShell } from './canvas/CanvasShell.js';
import type { LinkAction } from '../lib/links.js';
import { needsYourBrowser, openPage, type LinkBrowser } from '../lib/openUrl.js';
import './canvas.css';

/*
 * The canvas (E5, and the canvas update): what is open beside the
 * conversation -- files, a bot's browser, automations, runs -- as tabs in one
 * pane (canvas/CanvasShell.tsx). A file is read, edited, asked about,
 * compared and restored without leaving the thread it came from
 * (canvas/FileTab.tsx).
 */

/**
 * Mounted once, beside the centre. Opens the canvas when a bot posts in the
 * conversation on screen, adds a post behind the tab in front when it is
 * already open, moves a tab to a revision of what it shows, and keeps the
 * pane's width fitted to the window.
 */
export function CanvasHost(): JSX.Element | null {
  const canvas = useCanvas();
  const actions = useActions();
  const state = useAppState();

  useEffect(() => {
    /* For the fixtures build's screenshots, which have no bot browsing to click "Watch" on. */
    if (fixturesRequested()) (globalThis as { __canvas?: typeof canvasState }).__canvas = canvasState;
    const onResize = (): void => canvasState.resize(globalThis.innerWidth);
    globalThis.addEventListener('resize', onResize);
    return () => globalThis.removeEventListener('resize', onResize);
  }, []);

  /* Another workspace's files are not this one's. */
  useEffect(() => () => canvasState.close(), [state.activeWorkspaceId]);

  /* It takes the drawer's place: two panels on the right is one too many. */
  const open = canvas.active !== null && !canvas.hidden;
  useEffect(() => {
    if (open && actions.store.getSnapshot().drawer) actions.setDrawer(null);
  }, [open, actions]);

  /*
   * A bot posted. Gathered per run for a moment, because one post can be
   * three files (a page, its Word copy, a PDF) and the canvas should show
   * one, the one that stands for them.
   */
  useEffect(() => {
    const pending = new Map<Id, { files: Artifact[]; timer: ReturnType<typeof setTimeout> }>();
    const off = actions.listen('artifact.created', ({ artifact }) => {
      if (artifact.author === 'person') return;
      const snap = canvasState.getSnapshot();
      const target = artifactTarget(artifact);
      const act = botFileAction({
        hasTab: snap.items.some((i) => i.key === fileKey(target)),
        open: snap.items.length > 0,
        onScreen: Boolean(artifact.messageId && actions.store.getSnapshot().messageIds.includes(artifact.messageId)),
        wide: bandFor(globalThis.innerWidth) === 'wide',
      });
      if (act === 'replace') canvasState.add(target);
      if (act !== 'gather') return;
      const held = pending.get(artifact.runId);
      if (held) {
        held.files.push(artifact);
        return;
      }
      const timer = setTimeout(() => {
        const files = pending.get(artifact.runId)?.files ?? [];
        pending.delete(artifact.runId);
        const lead = leadArtifact(files);
        if (!lead) return;
        const now = canvasState.getSnapshot();
        if (!now.items.length && bandFor(globalThis.innerWidth) !== 'wide') return;
        canvasState.add(artifactTarget(lead));
      }, 350);
      pending.set(artifact.runId, { files: [artifact], timer });
    });
    return () => {
      off();
      for (const p of pending.values()) clearTimeout(p.timer);
    };
  }, [actions]);

  if (!canvas.items.length || canvas.hidden) return null;
  return <CanvasShell canvas={canvas} />;
}

/**
 * What a file a bot just posted does to the canvas:
 *  - replace: a revision of a file in a tab takes that tab's place, in front
 *    or behind, wherever the person is;
 *  - gather:  a post in the conversation on screen is held a moment with the
 *    rest of its run, then the one that stands for them is added -- behind
 *    the tab in front when the canvas is open, opening it when it was closed,
 *    but only where there is room beside the conversation;
 *  - ignore:  anything else.
 */
export function botFileAction(s: { hasTab: boolean; open: boolean; onScreen: boolean; wide: boolean }): 'replace' | 'gather' | 'ignore' {
  if (s.hasTab) return 'replace';
  if (!s.onScreen) return 'ignore';
  if (!s.open && !s.wide) return 'ignore';
  return 'gather';
}

/** Open a file in the canvas, from a click: focus goes with it. */
export function openInCanvas(target: ViewerTarget): void {
  canvasState.open(target, true);
}

/**
 * Do what a clicked web link should (lib/links.ts): a file in the thread or a
 * media preview in the canvas, a page in Lobstack's browser -- or the person's
 * own, when the click asked for it (`browserFor`). A browser that will not
 * open says so -- a click that does nothing is the bug this replaced.
 */
export function followLink(act: LinkAction, onError: (text: string) => void, where: LinkBrowser = 'lobstack'): void {
  if (act.kind === 'artifact') {
    openInCanvas(artifactTarget(act.artifact));
    return;
  }
  if (act.kind === 'media') {
    canvasState.openLink(act.url);
    return;
  }
  void openPage(act.url, where).catch((err: unknown) =>
    onError(
      `Could not open ${act.url} in ${where === 'yours' || needsYourBrowser(act.url) ? 'your browser' : 'Lobstack’s browser'}: ${err instanceof Error ? err.message : 'it was refused'}.`,
    ),
  );
}
