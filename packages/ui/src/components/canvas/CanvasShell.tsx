import { useEffect, useId, useRef } from 'react';
import { useAppState } from '../../state/app.js';
import { isTypingTarget } from '../../lib/shortcuts.js';
import { botById } from '../../state/store.js';
import { canvasState, CANVAS_MIN, canvasMax, type CanvasItem, type CanvasSnapshot } from '../../lib/canvasState.js';
import { isDesign, useDesignsVersion } from './designCache.js';
import { TabStrip, type TabView } from './TabStrip.js';
import { cycleTab, shellKey, tabGlyph } from './tabs.js';
import { FileTab } from './FileTab.js';
import { BrowserTab } from './BrowserTab.js';
import { AutomationTab } from './AutomationTab.js';
import { RunFilmstrip } from './RunFilmstrip.js';
import { WorkflowRunTab } from './WorkflowRunTab.js';
import { BlankTab, CodeTab } from './CodeTab.js';
import { LinkTab } from './LinkTab.js';
import './shell.css';

/*
 * The canvas's one pane (C1): the grip, the tab strip, and the tab in front.
 *
 * THE SHAPE. Wider than 1100px it is a pane to the right of the centre, the
 * width the person last dragged it to (40% to begin with). Narrower, it is a
 * sheet over the conversation with a scrim; on a phone, the whole screen.
 * Every kind of tab -- a file, a bot's browser, an automation, a run, a
 * workflow run -- lives in the same pane, so the conversation has one
 * neighbour, not one per kind.
 *
 * Only the tab in front is mounted. A browser that is not being looked at
 * should not be streaming frames, and a file tab is cheap to draw again.
 */

/** A link's tab: the file it names, or its host. */
function linkName(url: string): string {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split('/').pop() || u.hostname);
  } catch {
    return 'Link';
  }
}

function nameOf(item: CanvasItem, state: ReturnType<typeof useAppState>): string {
  switch (item.kind) {
    case 'file':
      return item.target.title || item.target.name;
    case 'browser':
      return `${botById(state, item.botId)?.name ?? 'An agent'}’s browser`;
    case 'routine':
      return state.routines.find((r) => r.id === item.routineId)?.name ?? 'Schedule';
    case 'trigger':
      return state.triggers.find((t) => t.id === item.triggerId)?.name ?? 'Event';
    case 'run':
      return 'Browser steps';
    case 'workflowRun':
      return 'Workflow run';
    case 'code':
      return state.repos.find((r) => r.id === item.repoId)?.name ?? 'Code';
    case 'link':
      return linkName(item.url);
    case 'blank':
      return 'Workbench';
  }
}

function Body({ item, focus }: { item: CanvasItem; focus: boolean }): JSX.Element {
  switch (item.kind) {
    case 'file':
      return <FileTab target={item.target} focus={focus} />;
    case 'browser':
      return <BrowserTab botId={item.botId} />;
    case 'routine':
      return <AutomationTab kind="routine" id={item.routineId} />;
    case 'trigger':
      return <AutomationTab kind="trigger" id={item.triggerId} />;
    case 'run':
      return <RunFilmstrip runId={item.runId} />;
    case 'workflowRun':
      return <WorkflowRunTab workflowRunId={item.workflowRunId} />;
    case 'code':
      return <CodeTab item={item} />;
    case 'link':
      return <LinkTab url={item.url} focus={focus} />;
    case 'blank':
      return <BlankTab />;
  }
}

export function CanvasShell({ canvas }: { canvas: CanvasSnapshot }): JSX.Element | null {
  const state = useAppState();
  const pane = useRef<HTMLElement>(null);
  const panelId = useId();
  useDesignsVersion();

  const sheet = canvas.band !== 'wide';
  const width = canvas.width;
  const front = canvas.items.find((i) => i.key === canvas.active) ?? null;

  /* Focus comes to the pane when the person opened something, never when a bot did. */
  useEffect(() => {
    if (!canvas.focus) return;
    if (!pane.current?.contains(document.activeElement)) pane.current?.focus();
  }, [canvas.focus, canvas.active]);

  const tabs: TabView[] = canvas.items.map((item) => ({
    item,
    name: nameOf(item, state),
    glyph: tabGlyph(item, item.kind === 'file' && isDesign(item.target.artifactId)),
    ...(item.kind === 'browser' ? { botId: item.botId } : {}),
  }));

  const close = (): void => canvasState.close();

  /*
   * Escape that no layer inside used closes the canvas; Ctrl/Cmd+W closes
   * the tab in front and Ctrl+Tab cycles -- only from inside the canvas, so
   * the browser's and the system's own keys are untouched everywhere else.
   */
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      e.stopPropagation();
      close();
      return;
    }
    const k = shellKey(e);
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    if ('close' in k) {
      if (canvas.active) canvasState.closeItem(canvas.active);
      return;
    }
    const to = cycleTab(
      canvas.items.map((i) => i.key),
      canvas.active,
      k.cycle,
    );
    if (to) canvasState.activate(to);
  };

  /* Drag the edge, or use the arrow keys on it. */
  const drag = useRef<{ x: number; w: number } | null>(null);
  const onGripDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    drag.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onGripMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return;
    canvasState.setWidth(drag.current.w + (drag.current.x - e.clientX), globalThis.innerWidth);
  };
  const onGripUp = (): void => {
    drag.current = null;
  };
  const onGripKey = (e: React.KeyboardEvent): void => {
    const step = e.shiftKey ? 96 : 24;
    const to = { ArrowLeft: width + step, ArrowRight: width - step, Home: canvasMax(globalThis.innerWidth), End: CANVAS_MIN }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    canvasState.setWidth(to, globalThis.innerWidth);
  };

  if (!front) return null;
  return (
    <>
      {sheet ? <button type="button" className="canvas__scrim" aria-label="Close the workbench" onClick={close} /> : null}
      <aside
        ref={pane}
        className={`canvas cshell${sheet ? ' canvas--sheet' : ''}`}
        data-band={canvas.band}
        style={sheet ? undefined : { width }}
        aria-label="Workbench, beside the conversation"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {sheet ? null : (
          <div
            className="canvas__grip"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the workbench"
            aria-valuenow={width}
            aria-valuemin={CANVAS_MIN}
            aria-valuemax={canvasMax(globalThis.innerWidth)}
            tabIndex={0}
            onPointerDown={onGripDown}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onKeyDown={onGripKey}
          />
        )}
        <TabStrip
          tabs={tabs}
          active={canvas.active}
          unseen={canvas.unseen}
          panelId={panelId}
          onActivate={(key) => canvasState.activate(key)}
          onClose={(key) => canvasState.closeItem(key)}
          onCloseOthers={(key) => canvasState.closeOthers(key)}
          onCloseAll={close}
        />
        <div className="cshell__body" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-tab`}>
          <Body key={front.key} item={front} focus={canvas.focus} />
        </div>
      </aside>
    </>
  );
}
