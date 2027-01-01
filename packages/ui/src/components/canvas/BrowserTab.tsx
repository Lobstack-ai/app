import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrowserAction, BrowserHelpRequest, Id, KeyModifier, LiveBrowserInput, PagePoint } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { BotSigil } from '../Sigil.js';
import { Tooltip } from '../Tooltip.js';
import { ArrowLeft, ArrowOut, ArrowRight, ChevronDown, Clock, Cursor, Eye, Globe, Hand, Refresh, Spinner, Steps, TextCursor } from '../Icon.js';
import { PaneBar, PaneBody, PaneTitle } from './Pane.js';
import {
  ClickGroup,
  MAX_TEXT,
  TextBatch,
  WheelBatch,
  addressFrom,
  boxCentre,
  boxPercent,
  buttonName,
  isDrag,
  mapKey,
  modifiersOf,
  splitAddress,
  toPage,
  wheelPixels,
  type PageSize,
} from './browserInput.js';
import { glyphFor, isNavigation, shortAgo, type StepGlyph } from './browserSteps.js';
import { browserHelp, timeLeft, useHelpRequest } from './browserHelp.js';
import { STAGE_PAD, STEPS_UNDER_H, chooseLayout, viewChanged, viewFor, type Area, type BrowserLayout } from './browserView.js';
import './browser.css';
import { selectOnFocus } from '../../lib/selectOnFocus.js';

/*
 * A bot's browser, live, in a canvas tab (E8.1, B1-B3).
 *
 * Frames arrive as events while the tab is open (`browser.watch`); nothing
 * streams when nobody is looking. Over the frame, what the bot just did is
 * drawn where it did it -- a ripple where it clicked, an outline round the
 * element, a line along the top while a page loads -- and the step strip
 * says it in words. Coordinates come in the page's CSS pixels and are drawn
 * as percentages of the picture, so they follow it at any pane width.
 *
 * The page fills the pane, keeping its aspect; the step strip goes beside it
 * or under it, whichever leaves the page bigger, and the person can hide it.
 * The tab tells the browser how big the picture is shown, in device pixels
 * (`browser.view`), so frames arrive sized for a sharp picture on this screen
 * -- and still say the page's CSS size, which is all input is mapped onto.
 *
 * Take over hands the person the page: every click, key, scroll, drag and
 * paste goes to it, and the bot's acting tools are refused until they Hand
 * Back -- so a bot and a person never fight over one mouse. A bot that needs
 * a person (a login, a one-time code, a human check) asks, and the request
 * sits at the top of the page with the way to answer it.
 *
 * ONE BROWSER, HERE (Brandon, 2026-10-30). The agent's browser has no window
 * on the computer: this tab is where it is seen and where the person acts on
 * it. A human check used to open a real window as well, so a person saw the
 * canvas open and then a second browser appear. Now a window opens only when
 * the person presses "Open in a Window" -- offered for a check, for a site
 * that will not let a person through without one -- and the status line says
 * so for as long as it is open.
 */

const STEPS_SHOWN = 8;
const OUTLINE_MS = 1300;
/** How long the picture's size must settle before the browser is told: a dragged pane edge sends one view, not sixty. */
const VIEW_SETTLE_MS = 250;
const STEPS_KEY = 'harness.browser.steps';

function readStepsShown(): boolean {
  try {
    return globalThis.localStorage?.getItem(STEPS_KEY) !== 'hidden';
  } catch {
    return true;
  }
}

function saveStepsShown(shown: boolean): void {
  try {
    if (shown) globalThis.localStorage?.removeItem(STEPS_KEY);
    else globalThis.localStorage?.setItem(STEPS_KEY, 'hidden');
  } catch {
    /* private mode: it lasts as long as the window */
  }
}

function frameUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}

/** The time, re-read every `ms` while `on`: for ages and countdowns. */
function useNow(ms: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const t = globalThis.setInterval(() => setNow(Date.now()), ms);
    return () => globalThis.clearInterval(t);
  }, [ms, on]);
  return now;
}

export function StepGlyphIcon({ glyph, size = 13 }: { glyph: StepGlyph; size?: number }): JSX.Element {
  switch (glyph) {
    case 'click':
      return <Cursor size={size} />;
    case 'type':
      return <TextCursor size={size} />;
    case 'open':
      return <Globe size={size} />;
    case 'back':
      return <ArrowLeft size={size} />;
    case 'reload':
      return <Refresh size={size} />;
    case 'choose':
      return <ChevronDown size={size} />;
    case 'look':
      return <Eye size={size} />;
    case 'ask':
      return <Hand size={size} />;
    default:
      return <span className="btab__dot" />;
  }
}

interface Mark {
  id: number;
  action: BrowserAction;
}

export function BrowserTab({ botId }: { botId: Id }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const name = botById(state, botId)?.name ?? 'The agent';
  const help = useHelpRequest(botId);

  const [src, setSrc] = useState<string | null>(null);
  const [size, setSize] = useState<PageSize | null>(null);
  const [page, setPage] = useState<{ url: string; title: string }>({ url: '', title: '' });
  const [control, setControl] = useState<'bot' | 'person'>('bot');
  const [running, setRunning] = useState<boolean | null>(null);
  const [steps, setSteps] = useState<Mark[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [loading, setLoading] = useState<{ id: number; done: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [area, setArea] = useState<Area | null>(null);
  const [stepsShown, setStepsShown] = useState(readStepsShown);
  /* Whether the browser also has a window on this computer, and whether one can be opened (browser.state). */
  const [windowed, setWindowed] = useState(false);
  const [canWindow, setCanWindow] = useState(false);

  const main = useRef<HTMLDivElement>(null);
  const frameBox = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const controlRef = useRef(control);
  controlRef.current = control;
  const seq = useRef(0);
  const urlRef = useRef('');
  /* Starts the loading line; set by the watch effect, which owns its timers. */
  const loadingStarter = useRef<(id: number) => void>(() => undefined);
  /* Sends what is still gathering; the watch effect's cleanup calls it before handing back. */
  const flushRef = useRef<() => void>(() => undefined);

  const mine = control === 'person';
  const now = useNow(5_000, steps.length > 0 || help !== null);

  /* The frames, who drives, and what the bot does, for as long as the tab is open. */
  useEffect(() => {
    let live = true;
    let last: string | null = null;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (ms: number, fn: () => void): void => {
      const t = setTimeout(() => {
        timers.delete(t);
        if (live) fn();
      }, ms);
      timers.add(t);
    };
    void actions.ask('browser.watch', { botId }).then((r) => live && setRunning((was) => was ?? Boolean(r?.ok)));
    let lastData = '';
    const offFrame = actions.listen('browser.frame', ({ botId: b, frame: f }) => {
      if (b !== botId || !live) return;
      /* The same picture again (the browser re-sends a still page): nothing to decode. */
      if (f.data === lastData && f.url === urlRef.current) return;
      lastData = f.data;
      const url = frameUrl(f.data);
      if (last) URL.revokeObjectURL(last);
      last = url;
      setSrc(url);
      setSize({ w: f.w, h: f.h });
      setPage({ url: f.url, title: f.title });
      setRunning(true);
      /* A new address has its first picture: the loading line finishes. */
      if (f.url !== urlRef.current) {
        urlRef.current = f.url;
        setLoading((l) => (l && !l.done ? { ...l, done: true } : l));
      }
    });
    const offState = actions.listen('browser.state', ({ botId: b, control: c, url, running: r, window: w, canWindow: cw }) => {
      if (b !== botId || !live) return;
      setControl(c);
      setRunning(r);
      setWindowed(w === true);
      setCanWindow(cw === true);
      if (url) setPage((p) => (p.url ? p : { ...p, url }));
    });
    const offAction = actions.listen('browser.action', ({ botId: b, action }) => {
      if (b !== botId || !live) return;
      seq.current += 1;
      const mark = { id: seq.current, action };
      setSteps((s) => [mark, ...s].slice(0, STEPS_SHOWN));
      if (action.box) {
        setMarks((m) => [...m, mark]);
        later(OUTLINE_MS, () => setMarks((m) => m.filter((x) => x.id !== mark.id)));
      }
      if (isNavigation(action.tool)) startLoading(mark.id);
    });
    const startLoading = (id: number): void => {
      setLoading({ id, done: false });
      /* Never a line that hangs: a page whose picture does not change still finishes. */
      later(2_400, () => setLoading((l) => (l?.id === id ? { id, done: true } : l)));
    };
    loadingStarter.current = startLoading;
    return () => {
      live = false;
      offFrame();
      offState();
      offAction();
      for (const t of timers) clearTimeout(t);
      if (last) URL.revokeObjectURL(last);
      flushRef.current();
      /* Leaving with the page in hand gives it back: the bot must not stay locked out. */
      if (controlRef.current === 'person') void actions.ask('browser.control', { botId, action: 'handback' });
      void actions.ask('browser.unwatch', { botId });
    };
  }, [actions, botId]);

  /* The finished line fades, then goes. */
  useEffect(() => {
    if (!loading?.done) return undefined;
    const t = setTimeout(() => setLoading((l) => (l?.id === loading.id ? null : l)), 420);
    return () => clearTimeout(t);
  }, [loading]);

  /* The space the page and the step strip share; where the strip goes follows from it. */
  useEffect(() => {
    const el = main.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry?.contentRect;
      if (r) setArea((a) => (a && a.width === r.width && a.height === r.height ? a : { width: r.width, height: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ratio = size ? size.w / size.h : 1280 / 900;
  const layout: BrowserLayout = area ? chooseLayout(area, ratio, stepsShown) : stepsShown ? 'beside' : 'alone';
  /* Under, the page may be as wide as the height above the strip allows. */
  const underMax = area ? Math.max(0, (area.height - STEPS_UNDER_H - STAGE_PAD * 2) * ratio) : 0;

  const toggleSteps = (): void => {
    setStepsShown((was) => {
      saveStepsShown(!was);
      return !was;
    });
  };

  /* How big the picture is shown, in device pixels, for the browser to size its frames to. */
  const hasPicture = Boolean(src && size);
  useEffect(() => {
    const el = frameBox.current;
    if (!el || !hasPicture || typeof ResizeObserver === 'undefined') return undefined;
    let sent: Area | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tell = (): void => {
      timer = null;
      const r = el.getBoundingClientRect();
      const view = viewFor({ width: r.width, height: r.height }, globalThis.devicePixelRatio ?? 1);
      if (!view || !viewChanged(sent, view)) return;
      sent = view;
      void actions.ask('browser.view', { botId, width: view.width, height: view.height });
    };
    const settle = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(tell, VIEW_SETTLE_MS);
    };
    const ro = new ResizeObserver(settle);
    ro.observe(el);
    /* A window dragged to a screen with another pixel ratio resizes nothing; it does fire this. */
    globalThis.addEventListener?.('resize', settle);
    tell();
    return () => {
      ro.disconnect();
      globalThis.removeEventListener?.('resize', settle);
      if (timer) clearTimeout(timer);
    };
  }, [actions, botId, hasPicture]);

  /* ---------------------------- the person's input ---------------------------- */

  const sendNow = useCallback(
    (event: LiveBrowserInput): void => void actions.ask('browser.input', { botId, event }),
    [actions, botId],
  );
  const io = useMemo(
    () => ({
      text: new TextBatch((text) => sendNow({ kind: 'type', text })),
      wheel: new WheelBatch((dx, dy) => sendNow({ kind: 'scroll', dy, ...(dx ? { dx } : {}) })),
      clicks: new ClickGroup(sendNow),
    }),
    [sendNow],
  );
  /* Whatever is still gathering goes first, so the page sees things in the order they were done. */
  const flush = useCallback((): void => {
    io.clicks.flush();
    io.text.flush();
    io.wheel.flush();
  }, [io]);
  const send = useCallback(
    (event: LiveBrowserInput): void => {
      flush();
      sendNow(event);
    },
    [flush, sendNow],
  );
  flushRef.current = flush;

  /* Taking over puts the keyboard on the page; handing back takes it off. */
  useEffect(() => {
    if (mine) stage.current?.focus({ preventScroll: true });
    else if (stage.current && document.activeElement === stage.current) stage.current.blur();
  }, [mine]);

  const pressed = useRef<{ id: number; x: number; y: number; button: number; mods: KeyModifier[]; at: PagePoint } | null>(null);

  const pageAt = (clientX: number, clientY: number): PagePoint | null => {
    const img = picture.current;
    if (!img || !size) return null;
    return toPage(clientX, clientY, img.getBoundingClientRect(), size);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!mine || e.button > 2) return;
    const at = pageAt(e.clientX, e.clientY);
    if (!at) return;
    /* No text selection, no image drag, no middle-button autoscroll in this window. */
    e.preventDefault();
    stage.current?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pressed.current = { id: e.pointerId, x: e.clientX, y: e.clientY, button: e.button, mods: modifiersOf(e), at };
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    const down = pressed.current;
    pressed.current = null;
    if (!down || down.id !== e.pointerId || !mine) return;
    const to = pageAt(e.clientX, e.clientY);
    if (!to) return;
    if (down.button === 0 && isDrag(down, { x: e.clientX, y: e.clientY })) {
      send({ kind: 'drag', from: down.at, to });
      return;
    }
    io.text.flush();
    io.wheel.flush();
    io.clicks.click(down.at, { x: down.x, y: down.y }, buttonName(down.button), down.mods);
  };

  /* The wheel goes to the page, scaled so the page moves as far as the pointer did. Not passive: nothing behind it scrolls. */
  useEffect(() => {
    const el = stage.current;
    if (!el || !mine) return undefined;
    const onWheel = (e: WheelEvent): void => {
      const img = picture.current;
      if (!img || !size) return;
      e.preventDefault();
      const rect = img.getBoundingClientRect();
      const scale = rect.width > 0 ? size.w / rect.width : 1;
      io.clicks.flush();
      io.text.flush();
      io.wheel.add(wheelPixels(e.deltaX, e.deltaMode, size.h) * scale, wheelPixels(e.deltaY, e.deltaMode, size.h) * scale);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mine, size, io]);

  const mac = useMemo(() => isMacPlatform(), []);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!mine) return;
    const out = mapKey(e, mac);
    if (!out) return;
    /* The app's own shortcuts wait while the page has the keyboard. */
    e.stopPropagation();
    if (out.kind === 'leave') {
      e.preventDefault();
      flush();
      stage.current?.blur();
      return;
    }
    /* Let the browser raise its paste event; it carries the clipboard. */
    if (out.kind === 'paste') return;
    e.preventDefault();
    if (out.kind === 'text') {
      io.clicks.flush();
      io.wheel.flush();
      io.text.add(out.text);
    } else send(out.event);
  };

  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>): void => {
    if (!mine) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (text) send({ kind: 'paste', text: text.slice(0, MAX_TEXT) });
  };

  /* ---------------------------- the bar's actions ---------------------------- */

  const take = async (action: 'takeover' | 'handback'): Promise<void> => {
    setBusy(true);
    flush();
    await actions.ask('browser.control', { botId, action });
    setBusy(false);
  };

  const decline = async (request: BrowserHelpRequest): Promise<void> => {
    setBusy(true);
    const r = await actions.ask('browser.declineHelp', { botId });
    setBusy(false);
    if (r?.ok) browserHelp.end(botId, request.runId);
  };

  /* A human check: the person passed it (in the window, or here) and says so. */
  const proceed = async (request: BrowserHelpRequest): Promise<void> => {
    setBusy(true);
    const r = await actions.ask('browser.continueHelp', { botId });
    setBusy(false);
    if (r?.ok) browserHelp.end(botId, request.runId);
  };

  /* "Open in a Window" / "Keep It in the Canvas": the person's choice, said back in words. */
  const moveTo = async (window: boolean): Promise<void> => {
    setBusy(true);
    flush();
    const r = await actions.ask('browser.window', { botId, on: window });
    setBusy(false);
    /* Done is said by the status line over the page; only a refusal needs words of its own. */
    if (r && !r.ok && r.text) actions.store.toast('warn', r.text);
  };

  const go = (event: LiveBrowserInput): void => {
    send(event);
    seq.current += 1;
    loadingStarter.current(seq.current);
  };

  const asking = help !== null && !mine;
  const takeOverPrimary = !mine && !asking;

  return (
    <>
      <PaneBar label={`${name}’s browser`}>
        <PaneTitle
          glyph={<BotSigil id={botId} name={name} size={18} />}
          name={`${name}’s browser`}
          meta={page.title || splitAddress(page.url).host || (running === false ? 'Not open' : 'Connecting…')}
        />
        {running ? (
          <span className="btab__live" title={`What ${name}’s browser shows right now`}>
            <span className="btab__live-dot" aria-hidden="true" />
            Live
          </span>
        ) : null}
      </PaneBar>

      <div className="btab__chrome" role="toolbar" aria-label="Page">
        <NavButton label="Back" enabled={mine} onPress={() => go({ kind: 'history', action: 'back' })}>
          <ArrowLeft size={15} />
        </NavButton>
        <NavButton label="Forward" enabled={mine} onPress={() => go({ kind: 'history', action: 'forward' })}>
          <ArrowRight size={15} />
        </NavButton>
        <NavButton label="Reload" enabled={mine} onPress={() => go({ kind: 'history', action: 'reload' })}>
          <Refresh size={14} />
        </NavButton>
        <Address url={page.url} editable={mine} onGo={(url) => go({ kind: 'navigate', url })} />
        <Tooltip tip={stepsShown ? 'Hide steps' : 'Show steps'}>
          <button
            type="button"
            className={`canvas__icon btab__steps-toggle${stepsShown ? ' is-on' : ''}`}
            aria-label="Steps"
            aria-pressed={stepsShown}
            onClick={toggleSteps}
          >
            <Steps size={15} />
          </button>
        </Tooltip>
        {running && !mine ? (
          <button
            type="button"
            className={`btn btn--sm btab__take${takeOverPrimary ? ' btn--primary' : ''}`}
            disabled={busy}
            onClick={() => void take('takeover')}
          >
            <Hand size={14} />
            Take Over
          </button>
        ) : null}
      </div>

      <PaneBody flush label={`${name}’s page`}>
        <div className={`btab__body btab__body--${layout}`}>
          {asking ? (
            <HelpPanel
              request={help}
              name={name}
              botId={botId}
              now={now}
              busy={busy}
              windowed={windowed}
              canWindow={canWindow}
              onTakeOver={() => void take('takeover')}
              onDecline={() => void decline(help)}
              onContinue={() => void proceed(help)}
              onWindow={() => void moveTo(true)}
            />
          ) : null}
          {mine ? (
            <div className="btab__yours" role="status">
              <Hand size={15} />
              <p>
                <strong>You’re in control.</strong> {name} is waiting until you hand it back.
                {help ? <span className="btab__yours-why"> It asked: {help.reason}</span> : null}
              </p>
              <span className="btab__yours-esc">Esc lets go of the keyboard</span>
              {help?.kind === 'human_check' && canWindow && !windowed ? (
                <Tooltip tip="For a site that won’t let you through in here. Opens this browser in its own window on your computer, still logged in.">
                  <button type="button" className="btn btn--sm btn--quiet" disabled={busy} onClick={() => void moveTo(true)}>
                    <ArrowOut size={13} />
                    Open in a Window
                  </button>
                </Tooltip>
              ) : null}
              <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => void take('handback')}>
                Hand back
              </button>
            </div>
          ) : running && !asking ? (
            <NowLine name={name} step={steps[0]?.action ?? null} now={now} botId={botId} busy={busy} onTake={() => void take('takeover')} />
          ) : null}
          {windowed && !asking ? (
            <div className="btab__windowed" role="status">
              <ArrowOut size={14} />
              <p>Also open in its own window on your computer, because you asked. Closing that window brings it back here.</p>
              <button type="button" className="btn btn--sm btn--quiet" disabled={busy} onClick={() => void moveTo(false)}>
                Keep it in the workbench
              </button>
            </div>
          ) : null}

          <div className="btab__main" ref={main} style={{ ['--under-max' as string]: `${Math.round(underMax)}px` }}>
            <div
              className={`btab__stage${mine ? ' is-yours' : ''}`}
              ref={stage}
              tabIndex={mine ? 0 : undefined}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              aria-label={mine ? `${name}’s page. You have it: click, type and scroll as on any page.` : `${name}’s page, live`}
            >
              <div className="btab__fit">
                {src && size ? (
                  <div
                    ref={frameBox}
                    className="btab__frame"
                    style={{ ['--ratio' as string]: size.w / size.h }}
                    onPointerDown={onPointerDown}
                    onPointerUp={onPointerUp}
                    onPointerCancel={() => (pressed.current = null)}
                    onContextMenu={(e) => mine && e.preventDefault()}
                  >
                    <img ref={picture} className="btab__img" src={src} alt={page.title || `The page ${name} is on`} draggable={false} />
                    <div className="btab__fx" aria-hidden="true">
                      {loading ? <span key={loading.id} className={`btab__load${loading.done ? ' is-done' : ''}`} /> : null}
                      {marks.map((m) => {
                        const box = m.action.box;
                        if (!box) return null;
                        const at = boxCentre(box);
                        return (
                          <Fragment key={m.id}>
                            <span className="btab__outline" style={boxPercent(box, size)} />
                            <span className="btab__ripple" style={{ left: `${(at.x / size.w) * 100}%`, top: `${(at.y / size.h) * 100}%` }} />
                          </Fragment>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="btab__wait">
                    {running === false ? (
                      `${name}’s browser is not open right now. It shows here while ${name} browses.`
                    ) : (
                      <>
                        <Spinner size={14} /> Waiting for the first picture…
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
            {stepsShown ? <StepStrip steps={steps} name={name} now={now} /> : null}
          </div>
          <p className="sr-only" aria-live="polite">
            {steps[0]?.action.label ?? ''}
          </p>
        </div>
      </PaneBody>
    </>
  );
}

/**
 * Back, forward, reload. Only the person drives them, so while the bot has
 * the page they are dimmed -- and still focusable, with a tip saying why,
 * because a control that silently does nothing is a question nobody answers.
 */
function NavButton({ label, enabled, onPress, children }: { label: string; enabled: boolean; onPress: () => void; children: React.ReactNode }): JSX.Element {
  return (
    <Tooltip tip={enabled ? label : `${label}, once you take over`}>
      <button
        type="button"
        className="canvas__icon btab__nav"
        aria-label={label}
        aria-disabled={!enabled}
        onClick={() => enabled && onPress()}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * The address. Read-only while the bot drives; the person's to type in once
 * they have the page, Enter to go. At rest it shows the host in full ink and
 * the rest of the address quietly, the way to read an address at a glance.
 */
function Address({ url, editable, onGo }: { url: string; editable: boolean; onGo: (url: string) => void }): JSX.Element {
  const [focus, setFocus] = useState(false);
  const [draft, setDraft] = useState('');
  const [bad, setBad] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { host, rest } = splitAddress(url);

  return (
    <div className={`btab__addr${focus ? ' is-focus' : ''}${editable ? ' is-yours' : ''}${bad ? ' is-bad' : ''}`}>
      <input
        ref={input}
        className="btab__addr-input"
        value={focus && editable ? draft : url}
        readOnly={!editable}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-label={editable ? 'Address. Type one and press Enter.' : 'Address'}
        aria-invalid={bad || undefined}
        title={bad ? 'That is not a web address. Try something like example.com.' : undefined}
        onFocus={(e) => {
          setFocus(true);
          setDraft(url);
          selectOnFocus(e.currentTarget);
        }}
        onBlur={() => {
          setFocus(false);
          setBad(false);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setDraft(url);
            input.current?.blur();
            return;
          }
          if (e.key !== 'Enter' || !editable) return;
          e.preventDefault();
          const href = addressFrom(draft);
          if (!href) {
            setBad(true);
            return;
          }
          onGo(href);
          input.current?.blur();
        }}
      />
      {focus ? null : (
        <span className="btab__addr-show" aria-hidden="true">
          {url ? (
            <>
              <span className="btab__host">{host}</span>
              <span className="btab__path">{rest}</span>
            </>
          ) : (
            <span className="btab__path">No page yet</span>
          )}
        </span>
      )}
    </div>
  );
}

/**
 * A bot asking for the person, at the top of its page: calm, and impossible to miss.
 *
 * A human check (a site asking the browser to prove it is a person) reads
 * differently: the person completes it here with Take over and presses
 * Continue; Skip tells the agent to move on without that site. Some sites
 * only let a person through in a browser with a real window, so the card
 * offers one -- the only way a window ever opens -- and says what it does.
 */
function HelpPanel({
  request,
  name,
  botId,
  now,
  busy,
  windowed,
  canWindow,
  onTakeOver,
  onDecline,
  onContinue,
  onWindow,
}: {
  request: BrowserHelpRequest;
  name: string;
  botId: Id;
  now: number;
  busy: boolean;
  windowed: boolean;
  canWindow: boolean;
  onTakeOver: () => void;
  onDecline: () => void;
  onContinue: () => void;
  onWindow: () => void;
}): JSX.Element {
  const check = request.kind === 'human_check';
  return (
    <section className="bhelp" aria-label={`${name} needs you`} role="region">
      <BotSigil id={botId} name={name} size={28} />
      <div className="bhelp__text">
        <p className="bhelp__title">{check ? `${name} needs a human check` : `${name} needs you`}</p>
        <p className="bhelp__reason">{request.reason}</p>
        {check ? (
          <p className="bhelp__how">
            {windowed
              ? `It’s also open in a window on your computer: do it there, or here with Take over. ${name} never answers these itself.`
              : `Press Take over to do it yourself. ${name} never answers these itself.`}
          </p>
        ) : null}
        {check && canWindow && !windowed ? (
          <p className="bhelp__how">
            Keeps asking? Some sites only trust a browser with its own window.{' '}
            <button type="button" className="bhelp__link" disabled={busy} onClick={onWindow}>
              Open it in a window
            </button>
          </p>
        ) : null}
        <p className="bhelp__wait" title={`${name} carries on without you after that.`}>
          <Clock size={12} /> Waiting · {timeLeft(request.expiresAt, Math.max(now, Date.now()))}
        </p>
      </div>
      <div className="bhelp__actions">
        <button type="button" className="btn btn--sm btn--quiet" disabled={busy} onClick={onDecline}>
          {check ? 'Skip' : 'Not Now'}
        </button>
        <button type="button" className={`btn btn--sm${check ? '' : ' btn--primary'}`} disabled={busy} onClick={onTakeOver}>
          <Hand size={14} />
          Take over
        </button>
        {check ? (
          <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={onContinue}>
            Continue
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** How long the last step reads as what the agent is doing now, rather than what it did a while ago. */
const NOW_MS = 20_000;

/**
 * One line over the page while the agent drives: that it is the agent's
 * hands on it, and the last thing it did in words. Takes the place the
 * "You're in control" bar takes when the person drives, so that slot always
 * says who has the page.
 */
function NowLine({ name, botId, step, now, onTake, busy }: { name: string; botId: Id; step: BrowserAction | null; now: number; onTake: () => void; busy: boolean }): JSX.Element {
  const fresh = step !== null && Math.max(now, Date.now()) - Date.parse(step.at) < NOW_MS;
  return (
    <div className="btab__now" role="status">
      <BotSigil id={botId} name={name} size={22} className="btab__now-face" />
      <span className="btab__now-who">{name} is using the browser</span>
      {fresh ? (
        <span className="btab__now-what" title={step.label}>
          {step.label}
        </span>
      ) : (
        <span className="btab__now-what is-quiet">Take over any time to use it yourself.</span>
      )}
      <button type="button" className="btn btn--sm btab__now-take" disabled={busy} onClick={onTake}>
        Take Over
      </button>
    </div>
  );
}

/** What the bot did, newest on top, said the way a person would. */
function StepStrip({ steps, name, now }: { steps: Mark[]; name: string; now: number }): JSX.Element {
  return (
    <section className="btab__steps" aria-label="Steps">
      <h3 className="btab__steps-title">Steps</h3>
      {steps.length === 0 ? (
        <p className="btab__steps-empty">Steps show here as {name} works.</p>
      ) : (
        <ol className="btab__step-list">
          {steps.map((s, i) => (
            <li key={s.id} className={`btab__step${i === 0 ? ' is-new' : ''}`}>
              <span className="btab__step-glyph" aria-hidden="true">
                <StepGlyphIcon glyph={glyphFor(s.action.tool)} />
              </span>
              <span className="btab__step-label" title={s.action.label}>
                {s.action.label}
              </span>
              <time className="btab__step-time" dateTime={s.action.at}>
                {shortAgo(s.action.at, now)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
