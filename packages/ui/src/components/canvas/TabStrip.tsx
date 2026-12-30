import { BrowserHelpChip } from './HelpRequests.js';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CanvasItem } from '../../lib/canvasState.js';
import { ContextMenu, type MenuItem } from '../Menu.js';
import { Tooltip } from '../Tooltip.js';
import { BotSigil } from '../Sigil.js';
import { AppGlyph, Artboard, Bolt, Clock, CodeGlyph, Cross, Film, Grid, ImageGlyph, Page, Play, SlidesGlyph, Steps, WebGlyph } from '../Icon.js';
import { tabKey, type TabGlyph } from './tabs.js';
import { scrollMotion } from '../../lib/presence.js';

/*
 * The tab strip (C1): one row at the top of the canvas.
 *
 * Each tab is a glyph and a name, cut short when there are many; the close
 * cross shows on the tab in front and on hover, and a middle-click closes
 * too, as in every browser. A tab a bot added behind the one in front wears
 * a dot until it is looked at. When the tabs outgrow the row it scrolls
 * sideways (the wheel does it too) with the ends fading out, so a cut tab
 * reads as "more this way" rather than as a mistake.
 *
 * Keyboard: the strip is one stop. Arrow keys move between tabs and bring
 * each forward, Home and End jump, Delete closes. Ctrl+W and Ctrl+Tab are the
 * shell's (CanvasShell.tsx), honoured anywhere inside the canvas.
 *
 * ONE ⋯, NOT TWO. The strip had its own ⋯ beside the close X, over a pane
 * whose bar has its own ⋯ one row down -- two identical buttons a few pixels
 * apart, for different things (Brandon, 2026-10-03: "remove the top one").
 * What only the strip's offered -- close the others, close them all -- is on
 * a right-click on any tab now, as in every browser and editor, and from the
 * keyboard with the context-menu key or Shift+F10 on a focused tab. Close All
 * is also the X.
 */

export interface TabView {
  item: CanvasItem;
  name: string;
  glyph: TabGlyph;
  /** For a browser tab: whose. */
  botId?: string;
}

function Glyph({ tab }: { tab: TabView }): JSX.Element {
  const size = 14;
  switch (tab.glyph) {
    case 'browser':
      return <BotSigil id={tab.botId ?? null} name={tab.name} size={16} />;
    case 'image':
      return <ImageGlyph size={size} />;
    case 'code':
      return <CodeGlyph size={size} />;
    case 'table':
      return <Grid size={size} />;
    case 'slides':
      return <SlidesGlyph size={size} />;
    case 'web':
      return <WebGlyph size={size} />;
    case 'app':
      return <AppGlyph size={size} />;
    case 'design':
      return <Artboard size={size} />;
    case 'media':
      return <Play size={size} />;
    case 'routine':
      return <Clock size={size} />;
    case 'trigger':
      return <Bolt size={size} />;
    case 'run':
      return <Film size={size} />;
    case 'workflow':
      return <Steps size={size} />;
    default:
      return <Page size={size} />;
  }
}

export function TabStrip({
  tabs,
  active,
  unseen,
  panelId,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseAll,
}: {
  tabs: TabView[];
  active: string | null;
  unseen: string[];
  panelId: string;
  onActivate: (key: string) => void;
  onClose: (key: string) => void;
  onCloseOthers: (key: string) => void;
  onCloseAll: () => void;
}): JSX.Element {
  const row = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);

  /* The fades: only where there is more to scroll to. Whole pixels, so a
     sub-pixel scroll position cannot flip a fade on and off. */
  const measure = useCallback((): void => {
    const el = row.current;
    if (!el) return;
    const left = Math.round(el.scrollLeft) > 1;
    const right = Math.round(el.scrollLeft + el.clientWidth) < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useLayoutEffect(measure, [measure, tabs.length]);
  useEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  /* The tab in front is always in view. */
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: scrollMotion() });
  }, [active, tabs.length]);

  /* A vertical wheel over the strip scrolls it sideways. */
  useEffect(() => {
    const el = row.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent): void => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const focusTab = (key: string): void => {
    row.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, index: number): void => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu({ x: r.left, y: r.bottom + 4, key: tabs[index]!.item.key });
      return;
    }
    const act = tabKey(e.key, index, tabs.length);
    if (!act) return;
    e.preventDefault();
    if ('close' in act) {
      const key = tabs[index]!.item.key;
      const next = tabs[index - 1] ?? tabs[index + 1];
      onClose(key);
      if (next) requestAnimationFrame(() => focusTab(next.item.key));
      return;
    }
    const to = tabs[act.move]!.item.key;
    onActivate(to);
    focusTab(to);
  };

  const menuItems = (key: string): MenuItem[] => [
    { label: 'Close tab', onSelect: () => onClose(key) },
    ...(tabs.length > 1 ? [{ label: 'Close other tabs', onSelect: () => onCloseOthers(key) }] : []),
    { label: 'Close all', onSelect: onCloseAll },
  ];

  return (
    <div className="ctabs">
      <div
        ref={row}
        className={`ctabs__row${edges.left ? ' fade-left' : ''}${edges.right ? ' fade-right' : ''}`}
        role="tablist"
        aria-label="Open in the workbench"
        aria-orientation="horizontal"
        onScroll={measure}
      >
        {tabs.map((tab, i) => {
          const on = tab.item.key === active;
          const fresh = unseen.includes(tab.item.key);
          return (
            <div key={tab.item.key} className={`ctabs__tab${on ? ' is-on' : ''}${fresh ? ' is-unseen' : ''}`} role="presentation">
              <button
                type="button"
                role="tab"
                data-key={tab.item.key}
                aria-selected={on}
                aria-controls={on ? panelId : undefined}
                id={on ? `${panelId}-tab` : undefined}
                tabIndex={on ? 0 : -1}
                className="ctabs__btn"
                title={tab.name}
                onClick={() => onActivate(tab.item.key)}
                onKeyDown={(e) => onKeyDown(e, i)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, key: tab.item.key });
                }}
                onMouseDown={(e) => {
                  /* The middle button's autoscroll would start before the close. */
                  if (e.button === 1) e.preventDefault();
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onClose(tab.item.key);
                  }
                }}
              >
                <span className="ctabs__glyph" aria-hidden="true">
                  <Glyph tab={tab} />
                  {fresh ? <span className="ctabs__dot" /> : null}
                </span>
                <span className="ctabs__name">{tab.name}</span>
                {/* A bot asking for the person, on a tab behind: say so on the tab itself. */}
                {!on && tab.item.kind === 'browser' ? <BrowserHelpChip botId={tab.item.botId} /> : null}
                {fresh ? <span className="sr-only"> (new)</span> : null}
              </button>
              <button
                type="button"
                className="ctabs__close"
                tabIndex={-1}
                aria-label={`Close ${tab.name}`}
                onClick={() => onClose(tab.item.key)}
              >
                <Cross size={11} />
              </button>
            </div>
          );
        })}
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.key)} onClose={() => setMenu(null)} /> : null}
      <span className="ctabs__end">
        <Tooltip tip="Close the canvas" side="bottom">
          <button type="button" className="canvas__icon" aria-label="Close the workbench" onClick={onCloseAll}>
            <Cross size={15} />
          </button>
        </Tooltip>
      </span>
    </div>
  );
}
