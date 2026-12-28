import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { WEB_ZOOMS, type WebAsk, type WebFrame, type WebInput, type WebTab, type WebUnder } from '@harness/core';
import { copyText } from '../../lib/clipboard.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { p } from '../p.js';
import { Pop, stage, type MenuRow } from '../parts.js';
import { browserKey, desktopKey, heldKeys, pageKey } from './keys.js';
import type { Web } from './useWeb.js';

/**
 * A page, drawn as Chromium draws it, with the mouse and the keys going to it.
 *
 * The keys land in a text box nobody sees. It is there for what only a text
 * box is given: a paste, and the finished words of a keyboard that composes
 * them (Japanese, or an accent typed as two keys).
 */

export interface PageHandle {
  draw: (frame: WebFrame) => Promise<void>;
  focus: () => void;
}

/** Where a mouse is on the page area, in its own pixels, whatever the desktop is scaled by. */
const spot = (el: HTMLElement, e: { clientX: number; clientY: number }): { x: number; y: number } => {
  const r = el.getBoundingClientRect();
  const k = r.width > 0 ? el.clientWidth / r.width : 1;
  return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
};

export function WebPage({ web, tab, ask, menu, handle, coming }: { /** Shown until there is a first picture. */ coming?: ReactNode; web: Web; tab: WebTab; ask: WebAsk | null; /** The rows of a right-click, from what was under it. */ menu: (under: WebUnder) => MenuRow[]; handle: Ref<PageHandle> }): JSX.Element {
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [rows, setRows] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const mac = isMacPlatform();
  const now = useRef({ web, tab });
  now.current = { web, tab };

  const draw = async (frame: WebFrame): Promise<void> => {
      const el = canvas.current;
      if (!el || frame.tabId !== now.current.tab.id) return;
      const bytes = Uint8Array.from(atob(frame.data), (c) => c.charCodeAt(0));
      const picture = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      if (el.width !== picture.width || el.height !== picture.height) {
        el.width = picture.width;
        el.height = picture.height;
      }
      const { zoom } = now.current.tab;
      el.style.width = `${frame.w * zoom}px`;
      el.style.height = `${frame.h * zoom}px`;
      el.getContext('2d')?.drawImage(picture, 0, 0);
      picture.close();
      setDrawn(frame.tabId);
  };
  useImperativeHandle(handle, () => ({ draw, focus: () => keys.current?.focus({ preventScroll: true }) }));
  useEffect(() => {
    if (web.latest.current) void draw(web.latest.current);
  }, []);

  const send = useCallback((event: WebInput): Promise<{ cursor: string | null } | null> => now.current.web.tell('web.input', { id: now.current.tab.id, event }), []);

  /* A page that takes the place of the one in use takes the keyboard with it. */
  useEffect(() => {
    const at = document.activeElement;
    if ((at === document.body || (at?.classList.contains('p-win') && at.contains(area.current))) && !area.current?.closest('[inert], [hidden]')) keys.current?.focus({ preventScroll: true });
  }, []);

  /* The page is as big as the room it has here, at this screen's scale. */
  useEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const say = (): void => {
      timer = null;
      if (el.clientWidth > 0 && el.clientHeight > 0) void now.current.web.tell('web.view', { width: el.clientWidth, height: el.clientHeight, scale: globalThis.devicePixelRatio || 1 });
    };
    const soon = (): void => {
      timer ??= setTimeout(say, 90);
    };
    say();
    const ro = new ResizeObserver(soon);
    ro.observe(el);
    // Moved to a screen of another scale: the same size, and this is what fires.
    globalThis.addEventListener('resize', soon);
    return () => {
      ro.disconnect();
      globalThis.removeEventListener('resize', soon);
      if (timer) clearTimeout(timer);
    };
  }, []);

  /* One move at a time: the newest place waits for the last to be heard, so the mouse never lags behind itself. */
  const moving = useRef<{ next: WebInput | null; busy: boolean }>({ next: null, busy: false });
  const move = (event: WebInput): void => {
    const m = moving.current;
    m.next = event;
    if (m.busy) return;
    m.busy = true;
    void (async () => {
      while (m.next) {
        const e = m.next;
        m.next = null;
        const out = await send(e);
        if (out?.cursor && area.current) area.current.style.cursor = out.cursor;
      }
      m.busy = false;
    })();
  };

  /* Wheels are added up between pictures. Not passive: nothing behind the page scrolls, and Ctrl with a wheel zooms the page, not the app. */
  useEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    let sum = { x: 0, y: 0, dx: 0, dy: 0 };
    let due = 0;
    let turned = 0;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || (mac && e.metaKey)) {
        turned += e.deltaY * unit;
        if (Math.abs(turned) < 60) return;
        const { web: w, tab: t } = now.current;
        void w.tell('web.zoom', { id: t.id, zoom: stepZoom(t.zoom, turned < 0 ? 1 : -1) });
        turned = 0;
        return;
      }
      const at = spot(el, e);
      const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
      sum = { ...at, dx: sum.dx + dx * unit, dy: sum.dy + dy * unit };
      due ||= requestAnimationFrame(() => {
        due = 0;
        void send({ kind: 'wheel', ...sum });
        sum = { ...sum, dx: 0, dy: 0 };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (due) cancelAnimationFrame(due);
    };
  }, [mac, send]);

  const button = (n: number): 'left' | 'middle' | 'right' => (n === 1 ? 'middle' : n === 2 ? 'right' : 'left');
  const down = useRef(false);

  const onDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    // A menu opened from here is drawn elsewhere, and its clicks still come up through this.
    if (!area.current?.contains(e.target as Node)) return;
    e.preventDefault();
    keys.current?.focus({ preventScroll: true });
    const at = spot(area.current!, e);
    if (e.button === 3 || e.button === 4) return void web.tell('web.step', { id: tab.id, how: e.button === 3 ? 'back' : 'forward' });
    if (e.button === 2 || (mac && e.ctrlKey)) {
      const box = stage().getBoundingClientRect();
      const where = { x: e.clientX - box.left, y: e.clientY - box.top };
      void web.tell('web.point', { id: tab.id, ...at }).then((under) => {
        if (under && !under.own) setRows({ at: where, rows: menu(under) });
      });
      return;
    }
    down.current = true;
    void send({ kind: 'mouse', type: 'down', ...at, button: button(e.button), clicks: Math.min(3, Math.max(1, e.detail)), modifiers: heldKeys(e.nativeEvent) });
  };
  /* Let go anywhere, even over another window: a drag that never ends is worse than one that ends late. */
  useEffect(() => {
    const onUp = (e: MouseEvent): void => {
      if (!down.current || !area.current) return;
      down.current = false;
      moving.current.next = null;
      void send({ kind: 'mouse', type: 'up', ...spot(area.current, e), button: button(e.button), clicks: Math.min(3, Math.max(1, e.detail)), modifiers: heldKeys(e) });
    };
    const onMove = (e: MouseEvent): void => {
      if (!area.current || !(down.current || area.current.contains(e.target as Node))) return;
      move({ kind: 'mouse', type: 'move', ...spot(area.current, e), modifiers: heldKeys(e) });
    };
    globalThis.addEventListener('mouseup', onUp);
    globalThis.addEventListener('mousemove', onMove);
    return () => {
      globalThis.removeEventListener('mouseup', onUp);
      globalThis.removeEventListener('mousemove', onMove);
    };
  }, [send]);

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>, type: 'down' | 'up'): void => {
    const k = e.nativeEvent;
    if (k.isComposing || k.key === 'Process' || k.key === 'Dead' || desktopKey(k)) return;
    if (type === 'down' && browserKey(k, mac)) return;
    const mod = (mac ? k.metaKey && !k.ctrlKey : k.ctrlKey && !k.metaKey) && !k.altKey;
    const letter = k.key.toLowerCase();
    // Left to this window, which answers with a paste event that carries the clipboard.
    if (mod && letter === 'v') return;
    const event = pageKey(k, type, mac);
    if (!event) return;
    e.preventDefault();
    e.stopPropagation();
    void send(event);
    if (type === 'down' && mod && !k.shiftKey && (letter === 'c' || letter === 'x')) {
      // Chromium has a clipboard of its own here. The words go on this computer's.
      void web.tell('web.copy', { id: tab.id, cut: false }).then((r) => (r?.text ? copyText(r.text) : false)).then(() => keys.current?.focus({ preventScroll: true }));
    }
  };
  const typed = (text: string): void => {
    if (text) void send({ kind: 'text', text });
  };

  return (
    <div
      ref={area}
      className="os-webpage"
      data-tab={tab.id}
      onMouseDown={onDown}
      onContextMenu={(e) => e.preventDefault()}
      onAuxClick={(e) => e.preventDefault()}
    >
      {drawn === tab.id ? null : coming}
      <canvas ref={canvas} aria-hidden="true" data-drawn={drawn === tab.id || undefined} />
      <textarea
        ref={keys}
        className="os-webkeys"
        aria-label={`${tab.title || 'The page'}. Type to use it`}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        onKeyDown={(e) => onKey(e, 'down')}
        onKeyUp={(e) => onKey(e, 'up')}
        onPaste={(e) => {
          e.preventDefault();
          typed(e.clipboardData.getData('text/plain'));
        }}
        onCompositionEnd={(e) => {
          typed(e.data);
          e.currentTarget.value = '';
        }}
        onInput={(e) => {
          if ((e.nativeEvent as InputEvent).isComposing) return;
          typed(e.currentTarget.value);
          e.currentTarget.value = '';
        }}
      />
      {rows ? <Pop at={rows.at} rows={rows.rows} onClose={() => setRows(null)} /> : null}
      {ask?.kind === 'choose' ? <Choose key={ask.id} ask={ask} area={area} done={(index) => void web.tell('web.answer', { askId: ask.id, ok: index !== null, ...(index === null ? {} : { index }) }).then(() => keys.current?.focus({ preventScroll: true }))} /> : null}
    </div>
  );
}

/** The list a page's own dropdown opens, drawn where the page has it. */
function Choose({ ask, area, done }: { ask: Extract<WebAsk, { kind: 'choose' }>; area: { current: HTMLElement | null }; done: (index: number | null) => void }): JSX.Element | null {
  const list = useRef<HTMLDivElement>(null);
  const word = useRef({ said: '', at: 0 });
  useEffect(() => {
    (list.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
    const away = (e: PointerEvent): void => {
      if (!list.current?.contains(e.target as Node)) done(null);
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, []);
  const room = area.current?.clientHeight ?? 600;
  const under = room - (ask.box.y + ask.box.h) - 12;
  const above = under < 160 && ask.box.y > under;
  return (
    <div
      ref={list}
      className="os-weblist"
      role="listbox"
      style={{ left: ask.box.x, minWidth: ask.box.w, maxHeight: Math.max(120, Math.min(360, above ? ask.box.y - 12 : under)), ...(above ? { bottom: room - ask.box.y + 4 } : { top: ask.box.y + ask.box.h + 4 }) }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const all = [...list.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const k = all.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: k + 1, ArrowUp: k - 1, Home: 0, End: all.length - 1 }[e.key];
        if (to !== undefined) {
          e.preventDefault();
          all[Math.min(all.length - 1, Math.max(0, to))]?.focus();
        } else if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          done(null);
        } else if (e.key.length === 1 && e.key !== ' ') {
          const w = word.current;
          w.said = Date.now() - w.at < 800 ? w.said + e.key.toLowerCase() : e.key.toLowerCase();
          w.at = Date.now();
          all.find((b) => b.textContent!.toLowerCase().startsWith(w.said))?.focus();
        }
      }}
    >
      {ask.options.map((o, i) => (
        <div key={i} role="presentation">
          {o.group && o.group !== ask.options[i - 1]?.group ? <small>{o.group}</small> : null}
          <button type="button" role="option" aria-selected={o.on} className={p('mitem2')} disabled={o.disabled} onClick={() => done(i)}>
            <span>{o.label || '\u00a0'}</span>
            <span className={p('mk')}>{o.on ? '✓' : ''}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

const STEPS: readonly number[] = WEB_ZOOMS;
/** The next size up or down, on the steps every browser has. */
export function stepZoom(zoom: number, by: 1 | -1): number {
  const next = by > 0 ? STEPS.find((s) => s > zoom + 0.001) : [...STEPS].reverse().find((s) => s < zoom - 0.001);
  return next ?? zoom;
}
