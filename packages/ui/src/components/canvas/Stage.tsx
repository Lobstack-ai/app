import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isTypingTarget } from '../../lib/shortcuts.js';
import { centred, clampPan, clampScale, fitScale, fitWidth, stepScale, wheelFactor, zoomAt, type Size, type View } from './zoom.js';

/*
 * The stage (C3): where a page, a design, a picture or a diagram is drawn so
 * it can be fitted, zoomed and panned.
 *
 * TRANSFORM, NOT LAYOUT. The content is laid out once at its own size and
 * moved with `translate() scale()` on one element, so zooming never reflows
 * the page inside it and never jumps the pane around it. A button or a key
 * eases there (`data-anim`); a wheel or a drag follows the hand directly.
 *
 * THREE SHAPES.
 *  - contain: a design or a picture at its true size, fitted whole with a
 *    margin, on a sunken ground with a shadow so it reads as an object.
 *  - device:  a web page laid out at a phone's, tablet's or desktop's width,
 *    fitted across; it scrolls inside its own frame.
 *  - fill:    a web page as wide as the pane. Zoom here is a browser's zoom:
 *    the page is laid out wider and drawn smaller, so it always fills.
 *
 * A web page in a frame keeps its own wheel (the frame's document gets it,
 * not this one), so over a live page Ctrl+wheel zooms only while pointing
 * (the picker forwards it) or over the margins; the bar and the keys always
 * work. Space+drag and a middle-drag pan everywhere: while either is held a
 * shield covers the frame so the drag is the stage's.
 */

export type StageLayout =
  | { kind: 'contain'; w: number; h: number; cap?: number }
  | { kind: 'device'; w: number }
  | { kind: 'fill' };

/** The margin round a fitted design or picture, and round a page at a device width. */
const PAD = 32;
const PAD_PHONE = 16;

export interface StageApi {
  layout: StageLayout['kind'] | null;
  /** The scale on screen. */
  scale: number;
  fit: number;
  isFit: boolean;
  /** Content size at the scale on screen, in the content's own pixels. */
  content: Size;
  view: View;
  anim: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  toFit: () => void;
  to: (s: number) => void;
  /** Zoom by a wheel's delta around a point in stage coordinates. */
  wheelAt: (deltaY: number, deltaMode: number, at: { x: number; y: number }) => void;
  panBy: (dx: number, dy: number) => void;
  /** Whether the content is bigger than the stage, so a drag has somewhere to go. */
  pannable: boolean;
  /** For the stage element. */
  bind: (el: HTMLDivElement | null) => void;
  el: HTMLDivElement | null;
  /** ⌘0 / ⌘1 / ⌘+ / ⌘−: true when the key was a zoom key and was handled. */
  onKey: (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }) => boolean;
}

export function useStage(layout: StageLayout | null, identity: string): StageApi {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [mode, setMode] = useState<'fit' | 'set'>('fit');
  const [set, setSet] = useState<View>({ s: 1, tx: 0, ty: 0 });
  const [anim, setAnim] = useState(false);

  useLayoutEffect(() => {
    if (!el) return undefined;
    const measure = (): void => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);

  /* A new file, a new page or a new device starts fitted. */
  useEffect(() => {
    setMode('fit');
    setAnim(false);
  }, [identity]);

  const pad = size.w < 520 ? PAD_PHONE : PAD;
  const contentAt = useCallback(
    (s: number): Size => {
      if (!layout) return { w: 0, h: 0 };
      if (layout.kind === 'contain') return { w: layout.w, h: layout.h };
      if (layout.kind === 'fill') return { w: size.w / s, h: size.h / s };
      return { w: layout.w, h: Math.max(0, size.h - 2 * pad) / s };
    },
    [layout, size, pad],
  );

  const fit = useMemo(() => {
    if (!layout) return 1;
    if (layout.kind === 'contain') return fitScale(size, { w: layout.w, h: layout.h }, pad, layout.cap);
    if (layout.kind === 'fill') return 1;
    return fitWidth(size, layout.w, pad);
  }, [layout, size, pad]);

  const place = useCallback(
    (v: View): View => {
      if (!layout) return v;
      if (layout.kind === 'fill') return { s: v.s, tx: 0, ty: 0 };
      const c = contentAt(v.s);
      const out = clampPan(v, size, c, layout.kind === 'device' ? pad : pad);
      return layout.kind === 'device' ? { ...out, ty: pad } : out;
    },
    [layout, size, pad, contentAt],
  );

  const view = useMemo(() => (mode === 'fit' ? place(centred(fit, size, contentAt(fit))) : place(set)), [mode, fit, size, set, place, contentAt]);
  const content = contentAt(view.s);

  const go = useCallback(
    (next: View, smooth: boolean): void => {
      setAnim(smooth);
      setSet(next);
      setMode('set');
    },
    [],
  );

  const centre = { x: size.w / 2, y: size.h / 2 };
  const to = (s: number): void => go(zoomAt(view, clampScale(s), centre), true);
  const toFit = (): void => {
    setAnim(true);
    setMode('fit');
  };
  const zoomIn = (): void => to(stepScale(view.s, 1));
  const zoomOut = (): void => to(stepScale(view.s, -1));
  const wheelAt = (deltaY: number, deltaMode: number, at: { x: number; y: number }): void =>
    go(zoomAt(view, view.s * wheelFactor(deltaY, deltaMode), at), false);
  const panBy = (dx: number, dy: number): void => go({ s: view.s, tx: view.tx + dx, ty: view.ty + dy }, false);
  const pannable = content.w * view.s > size.w + 1 || (layout?.kind === 'contain' && content.h * view.s > size.h + 1);

  const onKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }): boolean => {
    if (!layout || !(e.metaKey || e.ctrlKey) || e.altKey) return false;
    if (e.key === '0') toFit();
    else if (e.key === '1') to(1);
    else if (e.key === '=' || e.key === '+') zoomIn();
    else if (e.key === '-') zoomOut();
    else return false;
    return true;
  };

  return {
    layout: layout?.kind ?? null,
    scale: view.s,
    fit,
    isFit: mode === 'fit',
    content,
    view,
    anim,
    zoomIn,
    zoomOut,
    toFit,
    to,
    wheelAt,
    panBy,
    pannable,
    bind: setEl,
    el,
    onKey,
  };
}

/**
 * The stage element. `drag` lets a plain drag pan (a picture, a design not
 * being pointed at); Space+drag and a middle-drag always do.
 */
export function Stage({
  api,
  children,
  drag = false,
  kind,
  label,
}: {
  api: StageApi;
  children: ReactNode;
  drag?: boolean;
  kind: 'design' | 'page' | 'picture';
  label: string;
}): JSX.Element {
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const over = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;

  /* Ctrl/Cmd+wheel and a pinch zoom around the pointer; a plain wheel pans when there is somewhere to pan to. */
  useEffect(() => {
    const el = api.el;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent): void => {
      const a = apiRef.current;
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        a.wheelAt(e.deltaY, e.deltaMode, { x: e.clientX - r.left, y: e.clientY - r.top });
        return;
      }
      if (a.pannable && kind !== 'page') {
        e.preventDefault();
        a.panBy(-e.deltaX, -e.deltaY);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [api.el, kind]);

  /* Space held over the stage turns the pointer into a hand. */
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.key !== ' ' || !over.current || isTypingTarget(e.target)) return;
      e.preventDefault();
      setSpace(true);
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key === ' ') setSpace(false);
    };
    const blur = (): void => setSpace(false);
    globalThis.addEventListener('keydown', down);
    globalThis.addEventListener('keyup', up);
    globalThis.addEventListener('blur', blur);
    return () => {
      globalThis.removeEventListener('keydown', down);
      globalThis.removeEventListener('keyup', up);
      globalThis.removeEventListener('blur', blur);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const hand = e.button === 1 || (e.button === 0 && (space || (drag && api.pannable)));
    if (!hand) return;
    e.preventDefault();
    last.current = { x: e.clientX, y: e.clientY };
    setPanning(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!last.current) return;
    api.panBy(e.clientX - last.current.x, e.clientY - last.current.y);
    last.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (): void => {
    last.current = null;
    setPanning(false);
  };

  const { view, content } = api;
  const hand = space || panning || (drag && api.pannable);
  return (
    <div
      className={`zstage zstage--${kind}${api.layout ? ` zstage--${api.layout}` : ''}${hand ? ' is-hand' : ''}${panning ? ' is-panning' : ''}`}
      ref={api.bind}
      role="region"
      aria-label={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerEnter={() => (over.current = true)}
      onPointerLeave={() => (over.current = false)}
      /* The middle button's own autoscroll would fight the pan. */
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
    >
      {/* The artboard's edge and shadow, drawn at screen size so they stay a hairline and a soft shadow at any zoom. */}
      {api.layout && api.layout !== 'fill' ? (
        <div
          className="zstage__board"
          aria-hidden="true"
          data-anim={api.anim ? 'on' : undefined}
          style={{
            width: content.w * view.s,
            height: content.h * view.s,
            transform: `translate3d(${view.tx}px, ${view.ty}px, 0)`,
          }}
        />
      ) : null}
      <div
        className="zstage__world"
        data-anim={api.anim ? 'on' : undefined}
        style={{
          width: content.w,
          height: content.h,
          transform: `translate3d(${view.tx}px, ${view.ty}px, 0) scale(${view.s})`,
        }}
      >
        {children}
      </div>
      {space || panning ? <div className="zstage__shield" aria-hidden="true" /> : null}
    </div>
  );
}
