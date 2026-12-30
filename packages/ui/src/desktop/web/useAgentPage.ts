import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrowserAction, KeyModifier, LiveBrowserInput, PagePoint } from '@harness/core';
import { useActions } from '../../state/app.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { buttonName, ClickGroup, isDrag, mapKey, MAX_TEXT, modifiersOf, TextBatch, toPage, WheelBatch, wheelPixels, type PageSize } from '../../components/canvas/browserInput.js';
import { viewFor } from '../../components/canvas/browserView.js';

/**
 * An agent's own browser, watched: its picture, what it just did, who has it,
 * and the person's mouse and keys going to it once they have taken over.
 */

const STEPS = 8;
const RING_MS = 1_300;

export interface AgentStep {
  n: number;
  action: BrowserAction;
}
export interface AgentLive {
  src: string | null;
  size: PageSize | null;
  url: string;
  title: string;
  /** Null until it is known. */
  running: boolean | null;
  mine: boolean;
  /** It is also open in a window of its own on this computer, or could be. */
  windowed: boolean;
  canWindow: boolean;
  steps: readonly AgentStep[];
  rings: readonly AgentStep[];
  send: (event: LiveBrowserInput) => void;
  control: (who: 'takeover' | 'handback') => Promise<void>;
  /** For the picture: where its keys and mouse are heard. */
  hands: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: () => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
    onPaste: (e: React.ClipboardEvent<HTMLElement>) => void;
  };
  picture: React.RefObject<HTMLImageElement>;
  /** Another number after each click and Tab, when the box they are in may be another. 0 once they type in it. */
  moved: number;
}

const urlOf = (base64: string): string => URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));

export function useAgentPage(botId: string): AgentLive {
  const actions = useActions();
  const [src, setSrc] = useState<string | null>(null);
  const [size, setSize] = useState<PageSize | null>(null);
  const [page, setPage] = useState({ url: '', title: '' });
  const [now, setNow] = useState<{ running: boolean | null; mine: boolean; windowed: boolean; canWindow: boolean }>({ running: null, mine: false, windowed: false, canWindow: false });
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [rings, setRings] = useState<AgentStep[]>([]);
  const [moved, setMoved] = useState(0);
  const picture = useRef<HTMLImageElement>(null);
  const count = useRef(0);
  const step = (): void => setMoved((count.current += 1));
  const mineRef = useRef(false);
  mineRef.current = now.mine;
  const flushRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let live = true;
    let last: string | null = null;
    let data = '';
    let n = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    void actions.ask('browser.watch', { botId }).then((r) => live && setNow((was) => ({ ...was, running: was.running ?? r?.ok === true })));
    const offs = [
      actions.listen('browser.frame', ({ botId: b, frame: f }) => {
        if (b !== botId || !live) return;
        setPage((was) => (was.url === f.url && was.title === f.title ? was : { url: f.url, title: f.title }));
        // A still page is sent again each second. There is nothing new to draw.
        if (f.data === data) return;
        data = f.data;
        const next = urlOf(f.data);
        if (last) URL.revokeObjectURL(last);
        last = next;
        setSrc(next);
        setSize((was) => (was?.w === f.w && was.h === f.h ? was : { w: f.w, h: f.h }));
        setNow((was) => (was.running ? was : { ...was, running: true }));
      }),
      actions.listen('browser.state', (s) => {
        if (s.botId !== botId || !live) return;
        setNow({ running: s.running, mine: s.control === 'person', windowed: s.window === true, canWindow: s.canWindow === true });
        if (s.url) setPage((was) => (was.url ? was : { ...was, url: s.url }));
      }),
      actions.listen('browser.action', ({ botId: b, action }) => {
        if (b !== botId || !live) return;
        const done = { n: (n += 1), action };
        setSteps((was) => [done, ...was].slice(0, STEPS));
        if (!action.box) return;
        setRings((was) => [...was, done]);
        const t = setTimeout(() => {
          timers.delete(t);
          setRings((was) => was.filter((r) => r !== done));
        }, RING_MS);
        timers.add(t);
      }),
    ];
    return () => {
      live = false;
      offs.forEach((off) => off());
      timers.forEach(clearTimeout);
      if (last) URL.revokeObjectURL(last);
      flushRef.current();
      // Leaving with the page in hand gives it back: the agent must not stay locked out.
      if (mineRef.current) void actions.ask('browser.control', { botId, action: 'handback' });
      void actions.ask('browser.unwatch', { botId });
    };
  }, [actions, botId]);

  /* The picture is asked for at the size it is shown, so it is sharp and no bigger. */
  const seen = src !== null;
  useEffect(() => {
    const el = picture.current;
    if (!el || !seen) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tell = (): void => {
      timer = null;
      const v = viewFor({ width: el.clientWidth, height: el.clientHeight }, globalThis.devicePixelRatio || 1);
      if (v) void actions.ask('browser.view', { botId, width: v.width, height: v.height });
    };
    const soon = (): void => {
      timer ??= setTimeout(tell, 250);
    };
    const ro = new ResizeObserver(soon);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [actions, botId, seen]);

  const sendNow = useCallback((event: LiveBrowserInput): void => void actions.ask('browser.input', { botId, event }), [actions, botId]);
  const io = useMemo(
    () => ({
      text: new TextBatch((text) => sendNow({ kind: 'type', text })),
      wheel: new WheelBatch((dx, dy) => sendNow({ kind: 'scroll', dy, ...(dx ? { dx } : {}) })),
      clicks: new ClickGroup(sendNow),
    }),
    [sendNow],
  );
  /* What is still gathering goes first, so the page sees things in the order they were done. */
  const flush = useCallback((): void => {
    io.clicks.flush();
    io.text.flush();
    io.wheel.flush();
  }, [io]);
  flushRef.current = flush;
  const send = useCallback((event: LiveBrowserInput): void => (flush(), sendNow(event)), [flush, sendNow]);

  useEffect(() => (now.mine ? step() : setMoved(0)), [now.mine]);

  useEffect(() => {
    const el = picture.current;
    if (!el || !now.mine || !size) return undefined;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const k = r.width > 0 ? size.w / r.width : 1;
      io.clicks.flush();
      io.text.flush();
      io.wheel.add(wheelPixels(e.deltaX, e.deltaMode, size.h) * k, wheelPixels(e.deltaY, e.deltaMode, size.h) * k);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [now.mine, size, io, seen]);

  const down = useRef<{ id: number; x: number; y: number; button: number; mods: KeyModifier[]; at: PagePoint } | null>(null);
  const at = (e: { clientX: number; clientY: number }): PagePoint | null => (picture.current && size ? toPage(e.clientX, e.clientY, picture.current.getBoundingClientRect(), size) : null);
  const mac = isMacPlatform();

  return {
    src,
    size,
    ...page,
    ...now,
    steps,
    rings,
    picture,
    moved,
    send,
    control: async (action) => {
      flush();
      await actions.ask('browser.control', { botId, action });
    },
    hands: {
      onPointerDown: (e) => {
        const point = at(e);
        if (!now.mine || e.button > 2 || !point) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture?.(e.pointerId);
        down.current = { id: e.pointerId, x: e.clientX, y: e.clientY, button: e.button, mods: modifiersOf(e), at: point };
      },
      onPointerUp: (e) => {
        const d = down.current;
        const to = at(e);
        down.current = null;
        if (!d || d.id !== e.pointerId || !now.mine || !to) return;
        if (d.button === 0 && isDrag(d, { x: e.clientX, y: e.clientY })) return send({ kind: 'drag', from: d.at, to });
        io.text.flush();
        io.wheel.flush();
        io.clicks.click(d.at, { x: d.x, y: d.y }, buttonName(d.button), d.mods);
        step();
      },
      onPointerCancel: () => void (down.current = null),
      onKeyDown: (e) => {
        if (!now.mine) return;
        const out = mapKey(e, mac);
        if (!out) return;
        e.stopPropagation();
        if (out.kind === 'leave') {
          e.preventDefault();
          flush();
          return e.currentTarget.blur();
        }
        // The browser raises its paste event, which carries the clipboard.
        if (out.kind === 'paste') return;
        e.preventDefault();
        if (out.kind === 'text') {
          io.clicks.flush();
          io.wheel.flush();
          io.text.add(out.text);
        } else send(out.event);
        if (e.key === 'Tab') step();
        else setMoved(0);
      },
      onPaste: (e) => {
        if (!now.mine) return;
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain');
        if (text) send({ kind: 'paste', text: text.slice(0, MAX_TEXT) });
      },
    },
  };
}
