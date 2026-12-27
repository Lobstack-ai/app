import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useActions, useAppState } from '../../state/app.js';
import { dmChannelFor } from '../../state/store.js';
import { copyText } from '../../lib/clipboard.js';
import { asText, pictureOf, wordsIn, type Box, type Word } from '../../lib/screenPicture.js';
import { agentFor } from '../ask.js';
import { G, p } from '../p.js';
import { Btn, Pick, stage } from '../parts.js';
import { record } from '../recording.js';
import { placeFor, saveAndSay } from '../saveFile.js';
import { useTool } from '../tools.js';
import { askAbout, type AskAboutAsk } from './askAboutThis.js';

/**
 * Ask About This: draw a box around anything on the screen, then ask, hand it
 * to an agent, copy the words or keep the picture. Only you can start it. An
 * agent sees what is inside the box and nothing else.
 */

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
const full = (): Box => ({ x: 0, y: 0, w: innerWidth, h: innerHeight });
const boxOf = (el: Element): Box => {
  const b = el.getBoundingClientRect();
  return { x: b.left, y: b.top, w: b.width, h: b.height };
};
const clip = (r: Box): Box => {
  const x = Math.max(0, r.x);
  const y = Math.max(0, r.y);
  return { x, y, w: Math.min(innerWidth, r.x + r.w) - x, h: Math.min(innerHeight, r.y + r.h) - y };
};
/** Your windows, nearest first. */
const windows = (): HTMLElement[] =>
  [...stage().querySelectorAll<HTMLElement>('.p-win')].filter((w) => !w.hidden && w.offsetWidth > 0).sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex));
const windowAt = (x: number, y: number): HTMLElement | undefined =>
  windows().find((w) => {
    const b = w.getBoundingClientRect();
    return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
  });
const nameOf = (w: Element | null): string => w?.getAttribute('aria-label') ?? 'Screen';

/** What you'd likely want, from the words in the box. */
export function likely(t: string): string[] {
  const out: string[] = [];
  const n = t.split(/\s+/).filter(Boolean).length;
  if (/\$\s?\d/.test(t) && /\b(invoice|due|bill|amount|total|balance|quote)\b/i.test(t)) out.push('Is this amount right?');
  if (/\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}\b/i.test(t) && /\d{1,2}(:\d\d)? ?(am|pm)|\bat \d/i.test(t)) out.push('Put this on my calendar');
  if (/\b(error|failed|couldn.t|denied|not found|exception)\b/i.test(t)) out.unshift('What went wrong?');
  if (/[\u0370-\u1fff\u2e80-\ud7ff\uf900-\ufaff]/.test(t)) out.unshift('Translate this to English');
  if ((t.match(/\d[\d,.]*/g) ?? []).length > 14) out.push('Put this in a spreadsheet');
  out.push(n > 60 ? 'Sum this up' : 'What is this?');
  return out.slice(0, 3);
}

export function AskAbout({ onLobstack, onAside }: { onLobstack: () => void; /** Lobstack steps aside while you pick something for a conversation in it. */ onAside: (away: boolean) => void }): JSX.Element | null {
  const ask = useSyncExternalStore(askAbout.hear, askAbout.now);
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (askAbout.now()) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyA') {
        e.preventDefault();
        e.stopImmediatePropagation();
        askAbout.open();
      }
    };
    const print = (e: KeyboardEvent): void => {
      if (e.key === 'PrintScreen') askAbout.open();
    };
    addEventListener('keydown', key, true);
    addEventListener('keyup', print);
    return () => {
      removeEventListener('keydown', key, true);
      removeEventListener('keyup', print);
    };
  }, []);
  useTool('ask', (d) => {
    const el = d['el'];
    askAbout.open(el instanceof Element ? { el } : {});
  });
  const aside = Boolean(ask?.to);
  useEffect(() => {
    if (!aside) return undefined;
    onAside(true);
    return () => onAside(false);
  }, [aside]);
  return ask ? <Over ask={ask} onLobstack={onLobstack} /> : null;
}

function Over({ ask, onLobstack }: { ask: AskAboutAsk; onLobstack: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const from = useRef(document.activeElement as HTMLElement | null);
  const [box, setBox] = useState<Box | null>(null);
  const [over, setOver] = useState<HTMLElement | null>(null);
  const [of, setOf] = useState<Element | null>(null);
  const [words, setWords] = useState<{ words: Word[]; hidden: number }>({ words: [], hidden: 0 });
  const [draw, setDraw] = useState<Box | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [who, setWho] = useState('');
  const [text, setText] = useState('');
  const [film, setFilm] = useState(ask.record === true);
  const shot = useRef<Promise<File | null> | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const said = asText(words.words);
  const now = useRef({ box, over, of });
  now.current = { box, over, of };

  const close = (keep = false): void => {
    askAbout.close();
    if (!keep) from.current?.focus?.({ preventScroll: true });
  };
  const picture = (r: Box, w: Word[], win: Element | null): Promise<File | null> =>
    (shot.current ??= pictureOf(stage(), r, w, root.current, Math.min(2, 2600 / Math.max(r.w, r.h))).then((b) => (b ? new File([b], `Picture of ${nameOf(win)}, ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(':', '.')}.png`, { type: 'image/png' }) : null)));
  const failed = (): void => {
    setBusy(null);
    actions.store.toast('warn', 'That picture didn’t work. Try a smaller box');
  };
  const pick = (r: Box, win: Element | null): void => {
    const c = clip(r);
    if (c.w < 12 || c.h < 12) return setBox(null);
    const b = { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h) };
    if (film && !ask.give) {
      close();
      return void record(actions, b, win ? nameOf(win) : 'Screen');
    }
    const under = win ?? windowAt(b.x + b.w / 2, b.y + b.h / 2) ?? null;
    const got = wordsIn(stage(), b, root.current);
    shot.current = null;
    if (ask.give) {
      setBusy('Taking the picture');
      void picture(b, got.words, under).then((f) => {
        if (!f) return failed();
        close(true);
        ask.give!(f);
      });
      return;
    }
    setBox(b);
    setOf(under);
    setWords(got);
    setTimeout(() => field.current?.focus({ preventScroll: true }), 10);
  };
  useEffect(() => {
    if (ask.el) pick(boxOf(ask.el), ask.el);
  }, []);

  const send = async (q: string): Promise<void> => {
    const question = q.trim();
    if (!question) return field.current?.focus();
    if (busy || !box) return;
    const agent = bots.find((b) => b.id === who) ?? agentFor(question, bots);
    if (!agent) {
      actions.store.toast('info', 'You need an agent first', { label: 'Get One', run: () => actions.setView({ kind: 'first_bot' }) });
      return close(true);
    }
    setBusy('Taking the picture');
    const f = await picture(box, words.words, of);
    if (!f) return failed();
    close(true);
    onLobstack();
    const channel = dmChannelFor(state, agent.id);
    if (!channel) return;
    await actions.startThread(channel.id, agent.id);
    const data = btoa([...new Uint8Array(await f.arrayBuffer())].map((c) => String.fromCharCode(c)).join(''));
    /* The words go too, so an agent whose model can't see pictures still gets them. */
    const also = said ? [{ name: 'Words in the picture.txt', mediaType: 'text/plain', dataBase64: btoa(String.fromCharCode(...new TextEncoder().encode(said.slice(0, 20_000)))) }] : [];
    await actions.send(question, undefined, [{ name: f.name, mediaType: 'image/png', dataBase64: data }, ...also]);
  };
  const copy = async (): Promise<void> => {
    if (!said) return actions.store.toast('warn', 'There are no words in the box');
    const n = said.split(/\s+/).length;
    close();
    actions.store.toast((await copyText(said)) ? 'info' : 'warn', `Copied ${n === 1 ? 'one word' : `${n} words`}`);
  };
  const save = async (): Promise<void> => {
    if (busy || !box) return;
    setBusy('Taking the picture');
    const f = await picture(box, words.words, of);
    if (!f) return failed();
    close();
    await saveAndSay(actions, await placeFor(actions, 'pictures').catch(() => null), f.name, new Uint8Array(await f.arrayBuffer()));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const { box: b, over: h } = now.current;
      const ctrl = e.ctrlKey || e.metaKey;
      const take = (): void => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (document.getElementById('tbmenu')) return;
      const typing = e.target === field.current;
      if (e.key === 'Escape') return take(), close();
      if (!b) {
        if (e.key === 'Tab') {
          const all = windows();
          take();
          if (all.length > 0) setOver(all[(all.indexOf(h!) + (e.shiftKey ? -1 : 1) + all.length) % all.length]!);
        } else if (e.key === 'Enter') {
          take();
          pick(h ? boxOf(h) : full(), h);
        }
        return;
      }
      if (ctrl && e.key.toLowerCase() === 's') return take(), void save();
      if (ctrl && e.key.toLowerCase() === 'c' && !(typing && field.current!.selectionStart !== field.current!.selectionEnd)) return take(), void copy();
      if (/^Arrow/.test(e.key) && (!typing || !field.current!.value)) {
        take();
        const [dx, dy] = ({ ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] } as Record<string, [number, number]>)[e.key]!;
        pick(e.shiftKey ? { ...b, w: b.w + dx, h: b.h + dy } : { ...b, x: b.x + dx, y: b.y + dy }, now.current.of);
      }
      if (e.key === 'Tab') {
        const all = [...(root.current?.querySelectorAll<HTMLElement>('.p-ak-p input, .p-ak-p button') ?? [])];
        take();
        all[(all.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      }
    };
    addEventListener('keydown', key, true);
    const gone = (): void => close();
    addEventListener('resize', gone);
    return () => {
      removeEventListener('keydown', key, true);
      removeEventListener('resize', gone);
    };
  }, [said, busy, box, film]);

  const down = (e: React.PointerEvent<HTMLDivElement>): void => {
    const t = e.target as HTMLElement;
    if (e.button !== 0 || t.closest('.p-ak-tip, .p-ak-p')) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const handle = t.dataset['akH'];
    const inside = box !== null && !handle && t.closest('.p-ak-box') !== null;
    const start = box;
    let last: Box | null = null;
    const move = (v: PointerEvent): void => {
      const dx = v.clientX - at.x;
      const dy = v.clientY - at.y;
      if (!last && Math.hypot(dx, dy) < 4) return;
      if (handle && start) {
        let { x, y, w, h } = start;
        if (handle.includes('w')) ((x += dx), (w -= dx));
        if (handle.includes('e')) w += dx;
        if (handle.includes('n')) ((y += dy), (h -= dy));
        if (handle.includes('s')) h += dy;
        last = { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) };
      } else if (inside && start) last = { ...start, x: Math.max(0, Math.min(innerWidth - start.w, start.x + dx)), y: Math.max(0, Math.min(innerHeight - start.h, start.y + dy)) };
      else last = clip({ x: Math.min(at.x, v.clientX), y: Math.min(at.y, v.clientY), w: Math.abs(dx), h: Math.abs(dy) });
      setDraw(last);
    };
    const up = (v: PointerEvent): void => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      setDraw(null);
      if (last) return pick(last, null);
      if (!start) {
        const w = windowAt(v.clientX, v.clientY);
        return pick(w ? boxOf(w) : full(), w ?? null);
      }
      if (!inside && !handle) setBox(null);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };

  const shown = draw ?? box ?? (over ? clip(boxOf(over)) : null);
  const placed = box && !draw;
  const W = 420;
  const PH = 176;
  const below = placed ? box.y + box.h + 12 + PH < innerHeight - 8 : false;
  const above = placed ? box.y - 12 - PH > 36 : false;
  const left = placed ? Math.min(Math.max(12, box.x + box.w / 2 - W / 2), innerWidth - W - 12) : 0;
  const top = placed ? (below ? box.y + box.h + 12 : above ? box.y - PH - 12 : Math.min(innerHeight, box.y + box.h) - PH - 16) : 0;
  return createPortal(
    <div
      id="ask-about"
      ref={root}
      role="dialog"
      aria-label="Ask about something on your screen"
      className={p(box ? 'ak-ask' : 'ak-pick')}
      onPointerDown={down}
      onPointerMove={(e) => {
        if (box || e.buttons) return;
        const w = (e.target as HTMLElement).closest('.p-ak-tip') ? null : (windowAt(e.clientX, e.clientY) ?? null);
        if (w !== over) setOver(w);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      {shown ? (
        <div className={p('ak-box', !box && !draw && 'pre')} style={{ left: shown.x, top: shown.y, width: shown.w, height: shown.h }} data-d={draw ? `${Math.round(draw.w)} × ${Math.round(draw.h)}` : undefined}>
          {placed ? HANDLES.map((k) => <i key={k} className={p('ak-h', k)} data-ak-h={k} />) : null}
        </div>
      ) : (
        <div className={p('ak-dim')} />
      )}
      {!box ? (
        <div className={p('ak-tip')} role="status">
          <span>{busy ?? (over && document.activeElement === document.body ? `${nameOf(over)}. Press Enter to use this window` : ask.to ? `Drag a box around what ${ask.to} should see, or click a window` : film ? 'Drag a box around what to record, or click a window' : 'Drag a box around anything, or click a window')}</span>
          <Btn onClick={() => pick(full(), null)}>Whole Screen</Btn>
          {ask.give ? null : (
            <span className={p('seg ak-md')}>
              {([[false, 'Picture'], [true, 'Recording']] as const).map(([v, name]) => (
                <button key={name} type="button" className={p(film === v && 'on')} aria-pressed={film === v} onClick={() => setFilm(v)}>
                  {name}
                </button>
              ))}
            </span>
          )}
          <Btn kind="ghost icon" aria-label="Cancel" title="Cancel (Esc)" onClick={() => close()}>
            <G i="x" s={16} />
          </Btn>
        </div>
      ) : placed ? (
        <div className={p('ak-p', !below && 'up')} style={{ left, top, width: W }}>
          <form
            className={p('ak-f')}
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <input ref={field} id="ak-q" value={text} placeholder="Ask about this" aria-label="Ask about this" autoComplete="off" onChange={(e) => setText(e.target.value)} />
            <button type="submit" className={p('send')} aria-label="Ask" disabled={busy !== null}>
              <G d="M12 18V6M7 11l5-5 5 5" s={16} w={2} />
            </button>
          </form>
          <div className={p('ak-s')}>
            {likely(said).map((q) => (
              <button key={q} type="button" className={p('pill')} onClick={() => void send(q)}>
                {q}
              </button>
            ))}
          </div>
          <div className={p('ak-b')}>
            {busy ? (
              <span className={p('row g8 muted')}>
                <i className={p('jb-i work')} />
                {busy}
              </span>
            ) : (
              <>
                <Pick label="Which agent sees it" value={who} options={[['', 'Lobstack Picks'], ...bots.map((b) => [b.id, b.name] as const)]} onPick={setWho} />
                <span className={p('grow')} />
                <Btn kind="ghost" title="Ctrl C" onClick={() => void copy()}>
                  Copy Words
                </Btn>
                <Btn kind="ghost" title="Ctrl S" onClick={() => void save()}>
                  Save Picture
                </Btn>
              </>
            )}
          </div>
          {words.hidden > 0 ? (
            <small className={p('ak-n')}>
              <G i="lock" s={12} />
              {words.hidden === 1 ? 'A password in the box is covered. Nobody sees it' : 'Passwords in the box are covered. Nobody sees them'}
            </small>
          ) : null}
        </div>
      ) : null}
    </div>,
    stage(),
  );
}
