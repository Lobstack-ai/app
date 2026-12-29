import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { applyTheme, useActions, useAppearance, useAppState } from '../../state/app.js';
import { readTheme } from '../../skins/appearance.js';
import { useNotifyPrefs } from '../../lib/notify.js';
import { writeFor } from '../../lib/region.js';
import { accentOf } from '../custom/colors.js';
import { isNight } from '../night.js';
import { p } from '../p.js';
import { stage } from '../parts.js';
import { autoTheme, deskPrefs, easePrefs, nightPrefs, pointerPrefs, regionPrefs, tellSounds, type Filter } from '../prefs.js';
import { oneSound, playSound } from '../sounds.js';
import { tell, useTelling } from '../tell.js';
import { noteBattery } from '../batteryLog.js';
import { useBattery } from './Bar.js';
import { goSettings } from './goSettings.js';

/** Everything Settings changes about the whole screen: Accessibility, Night Light, the accent, the theme by the clock, and sounds. */

const FILTERS: Record<Filter, string> = { none: '', gray: 'grayscale(1)', prot: 'url(#cf-prot)', deut: 'url(#cf-deut)', trit: 'url(#cf-trit)', invert: 'invert(1) hue-rotate(180deg)' };

/* What was said out loud, for its captions. */
let saying: ((text: string) => void) | null = null;
export function sayAloud(text: string): void {
  saying?.(text);
  try {
    const talk = globalThis.speechSynthesis;
    talk.cancel();
    talk.speak(new SpeechSynthesisUtterance(text));
  } catch {
    /* No voice on this computer: the captions still show it. */
  }
}
/** The shortcuts box, from the lock screen's button. Ctrl Alt A does the same. */
let quickly: (() => void) | null = null;
export const quickEase = (): void => quickly?.();
let flash: (() => void) | null = null;
export const flashNow = (): void => flash?.();

export function Ease(): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const ease = easePrefs.use();
  const { accent, hue } = deskPrefs.use();
  const { effective } = useAppearance();
  const { shape: pointer } = pointerPrefs.use();
  const night = nightPrefs.use();
  const auto = autoTheme.use();
  const { heard } = useTelling();
  const { on: may } = useNotifyPrefs();
  const [quick, setQuick] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [caption, setCaption] = useState('');
  const [flashing, setFlashing] = useState(0);
  const said = useRef('');

  useEffect(oneSound, []);
  const { region } = regionPrefs.use();
  useEffect(() => writeFor(region), [region]);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const battery = useBattery();
  useEffect(() => {
    if (battery) noteBattery(battery.level, battery.charging, now.getTime());
  }, [battery, now]);

  /* The design's own classes, on the page itself. */
  useEffect(() => {
    const on: Array<[string, boolean]> = [
      [p('ts-1'), ease.text === 1],
      [p('ts-2'), ease.text === 2],
      [p('ts-3'), ease.text === 3],
      [p('ptr-1'), ease.pointer === 1],
      [p('ptr-2'), ease.pointer === 2],
      [p('axbold'), ease.bold],
      [p('axfocus'), ease.focus],
      [p('axtargets'), ease.targets],
      [p('axagcur'), ease.cursors],
      [p('hicontrast'), ease.contrast],
      [p('nomotion'), ease.still],
    ];
    for (const [name, is] of on) document.documentElement.classList.toggle(name, is);
    stage().style.filter = FILTERS[ease.filter];
  }, [ease]);
  useEffect(() => {
    const on = stage();
    on.dataset['accent'] = accent;
    const vars = accentOf(hue, effective !== 'light');
    for (const [name, v] of Object.entries(vars)) {
      if (accent === 'hue') on.style.setProperty(name, v);
      else on.style.removeProperty(name);
    }
  }, [accent, hue, effective]);
  /* A larger pointer, from Accessibility, comes before a different one. */
  useEffect(() => {
    if (pointer === 'system' || ease.pointer > 0) delete stage().dataset['pointer'];
    else stage().dataset['pointer'] = pointer;
  }, [pointer, ease.pointer]);

  /* Who is asking, for the lock screen, when the person lets it say. */
  useEffect(() => {
    if (!state.locked) asking = [...new Set(state.pendingApprovals.map((a) => state.bots.find((b) => b.id === a.botId)?.name ?? ''))].filter(Boolean);
  }, [state.locked, state.pendingApprovals, state.bots]);

  /* Light by day, dark at night. */
  const dark = isNight('sunset', now);
  useEffect(() => {
    if (auto.on && readTheme() !== (dark ? 'dark' : 'light')) applyTheme(dark ? 'dark' : 'light');
  }, [auto.on, dark]);

  /* Sounds, the flash, and reading out loud, when an agent asks or finishes. */
  useEffect(() => {
    const bots = (id: string): string => actions.store.getSnapshot().bots.find((b) => b.id === id)?.name ?? 'An agent';
    const mine = (id: string): boolean => may && !actions.store.getSnapshot().locked;
    const offs = [
      actions.transport.on('approval.requested', ({ approval }) => {
        if (easePrefs.get().flash) flash?.();
        if (!mine(approval.botId)) return;
        if (tellSounds.get().wait) playSound('wait');
        if (easePrefs.get().aloud) sayAloud(`${bots(approval.botId)} asks: ${approval.intention}`);
      }),
      actions.transport.on('approval.resolved', ({ approval }) => {
        if (approval.state === 'granted' && may && tellSounds.get().approve) playSound('approve');
      }),
      actions.transport.on('run.updated', ({ run }) => {
        if (run.status === 'done' && !ended.has(run.id) && mine(run.botId) && tellSounds.get().done) playSound('done');
        if (run.status === 'done') ended.add(run.id);
      }),
      actions.transport.on('step.updated', ({ step }) => {
        if (easePrefs.get().steps && step.summary) setAloud(step.summary);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, may]);
  const [aloud, setAloud] = useState('');

  useEffect(() => {
    flash = () => setFlashing((n) => n + 1);
    quickly = () => setQuick((q) => !q);
    return () => {
      quickly = null;
      flash = null;
    };
  }, []);
  useEffect(() => {
    if (!flashing) return undefined;
    const t = setTimeout(() => setFlashing(0), 700);
    return () => clearTimeout(t);
  }, [flashing]);

  /* Captions: what LobstackOS says, and what a screen reader hears. */
  const show = (text: string): void => {
    said.current = text;
    setCaption(text);
    setTimeout(() => said.current === text && setCaption(''), Math.max(4000, text.length * 80));
  };
  useEffect(() => {
    saying = show;
    return () => {
      saying = null;
    };
  }, []);
  const hears = ease.reader ? aloud || heard : '';
  useEffect(() => {
    if (hears) show(hears);
  }, [hears]);

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || !e.altKey || e.metaKey) return;
      const z = easePrefs.get().zoom;
      if (e.key.toLowerCase() === 'a') setQuick((q) => !q);
      else if (e.code === 'Equal' || e.code === 'NumpadAdd') magnify(1);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') magnify(-1);
      else if (e.code === 'Digit0' && z > 1) easePrefs.set({ zoom: 1 });
      else return;
      e.preventDefault();
    };
    globalThis.addEventListener('keydown', key, true);
    return () => globalThis.removeEventListener('keydown', key, true);
  }, []);
  useMagnifier(ease.zoom);
  useDwell(ease.dwell);
  useHold(ease.hold);

  return (
    <>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="cf-prot">
          <feColorMatrix values="0.567 0.433 0 0 0 0.558 0.442 0 0 0 0 0.242 0.758 0 0 0 0 0 1 0" />
        </filter>
        <filter id="cf-deut">
          <feColorMatrix values="0.625 0.375 0 0 0 0.7 0.3 0 0 0 0 0.3 0.7 0 0 0 0 0 1 0" />
        </filter>
        <filter id="cf-trit">
          <feColorMatrix values="0.95 0.05 0 0 0 0 0.433 0.567 0 0 0 0.475 0.525 0 0 0 0 0 1 0" />
        </filter>
      </svg>
      {night.on && isNight(night.when, now) ? <div className="os-warm" aria-hidden="true" /> : null}
      {ease.steps ? (
        <div className="os-heard" role="status" aria-live="polite">
          {aloud}
        </div>
      ) : null}
      {(ease.captions || caption) && !state.locked ? (
        <div id="axcap" role="status">
          <span className={p('axcap-w')}>Live Captions</span>
          <span id="axcap-t">{caption || 'Captions show here when LobstackOS speaks'}</span>
        </div>
      ) : null}
      {flashing ? <div id="axflash" key={flashing} /> : null}
      {/* On the stage, so that the lock screen has it too. */}
      {quick ? createPortal(<Quick onClose={() => setQuick(false)} />, stage()) : null}
    </>
  );
}
const ended = new Set<string>();
let asking: string[] = [];
/** Who was asking when the screen locked. */
export const whoAsks = (): readonly string[] => asking;

/** Ctrl Alt A, from anywhere. */
function Quick({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const ease = easePrefs.use();
  const { locked } = useAppState();
  const rows: Array<[label: string, on: boolean, change: Partial<typeof ease>]> = [
    ['Larger Text', ease.text > 0, { text: ease.text ? 0 : 2 }],
    ['Bold Text', ease.bold, { bold: !ease.bold }],
    ['Live Captions', ease.captions, { captions: !ease.captions }],
    ['Strong Focus', ease.focus, { focus: !ease.focus }],
    ['Bigger Buttons', ease.targets, { targets: !ease.targets }],
    ['Read Approvals Aloud', ease.aloud, { aloud: !ease.aloud }],
  ];
  return (
    <div id="axq" role="dialog" aria-label="Accessibility shortcuts" onKeyDown={(e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    }}>
      <b>Accessibility</b>
      {rows.map(([label, on, change], i) => (
        <button key={label} type="button" autoFocus={i === 0} className={p(on && 'on')} aria-pressed={on} onClick={() => easePrefs.set(change)}>
          {label}
        </button>
      ))}
      <button
        type="button"
        onClick={() => {
          onClose();
          if (!locked) goSettings(actions, 'accessibility');
        }}
      >
        {locked ? 'Done' : 'All Accessibility Settings'}
      </button>
    </div>
  );
}

/** One step bigger or smaller, up to six times. */
export function magnify(way: 1 | -1): void {
  const z = easePrefs.get().zoom;
  const to = way > 0 ? (z === 1 ? 1.5 : z * 1.25) : z / 1.25 < 1.2 ? 1 : z / 1.25;
  easePrefs.set({ zoom: Math.max(1, Math.min(6, Number(to.toFixed(2)))) });
}
/** The whole screen gets bigger and follows the pointer. */
function useMagnifier(z: number): void {
  useEffect(() => {
    const el = document.body;
    if (z <= 1) return undefined;
    const paint = (x: number, y: number): void => {
      el.style.transformOrigin = '0 0';
      el.style.transform = `translate(${-(z - 1) * x}px, ${-(z - 1) * y}px) scale(${z})`;
    };
    const move = (e: PointerEvent): void => paint(Math.max(0, Math.min(innerWidth, e.clientX)), Math.max(0, Math.min(innerHeight, e.clientY)));
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey || !e.altKey) return;
      e.preventDefault();
      easePrefs.set({ zoom: Math.max(1, Math.min(6, Number((z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(2)))) });
    };
    paint(innerWidth / 2, innerHeight / 2);
    globalThis.addEventListener('pointermove', move, true);
    globalThis.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.style.transform = '';
      globalThis.removeEventListener('pointermove', move, true);
      globalThis.removeEventListener('wheel', wheel);
    };
  }, [z]);
}

const PRESS = 'button:not(:disabled), a[href], [role="button"], input[type="checkbox"], input[type="radio"]';
/** Rest the pointer on something for a second to press it. Never a yes to an agent: that takes a real press. */
function useDwell(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    let at: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const move = (e: PointerEvent): void => {
      const el = (e.target as Element).closest?.(PRESS) ?? null;
      if (el === at) return;
      at = el;
      clearTimeout(timer);
      if (el && !el.matches(GOLD)) timer = setTimeout(() => el.isConnected && (el as HTMLElement).click(), 1000);
    };
    globalThis.addEventListener('pointermove', move, true);
    return () => {
      clearTimeout(timer);
      globalThis.removeEventListener('pointermove', move, true);
    };
  }, [on]);
}

const GOLD = 'button.p-gold, [data-approve]';
/** Approve takes a one-second press, so a slip of the hand can't pay anyone. */
function useHold(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    let held: HTMLElement | null = null;
    let ready = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = (): void => {
      clearTimeout(timer);
      held?.removeAttribute('data-hold');
      held = null;
    };
    const start = (el: HTMLElement): void => {
      if (held === el) return;
      stop();
      held = el;
      el.setAttribute('data-hold', '');
      timer = setTimeout(() => {
        stop();
        ready = true;
        el.click();
        ready = false;
      }, 1000);
    };
    const down = (e: PointerEvent): void => {
      const el = (e.target as Element).closest?.<HTMLElement>(GOLD);
      if (el && e.button === 0) start(el);
    };
    const key = (e: KeyboardEvent): void => {
      const el = (e.target as Element).closest?.<HTMLElement>(GOLD);
      if (!el || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) start(el);
    };
    const click = (e: MouseEvent): void => {
      if (ready || !(e.target as Element).closest?.(GOLD)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      tell('Hold Approve for a second');
    };
    globalThis.addEventListener('pointerdown', down, true);
    globalThis.addEventListener('pointerup', stop, true);
    globalThis.addEventListener('pointercancel', stop, true);
    globalThis.addEventListener('keydown', key, true);
    globalThis.addEventListener('keyup', stop, true);
    globalThis.addEventListener('click', click, true);
    return () => {
      stop();
      globalThis.removeEventListener('pointerdown', down, true);
      globalThis.removeEventListener('pointerup', stop, true);
      globalThis.removeEventListener('pointercancel', stop, true);
      globalThis.removeEventListener('keydown', key, true);
      globalThis.removeEventListener('keyup', stop, true);
      globalThis.removeEventListener('click', click, true);
    };
  }, [on]);
}
