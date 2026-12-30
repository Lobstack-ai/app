import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { copyText } from '../../lib/clipboard.js';
import { clipPrefs, clips, hearCopies, secret, setClips, useClips, type Clip } from '../clips.js';
import { G, p } from '../p.js';
import { Btn, Link, stage } from '../parts.js';
import { useTool } from '../tools.js';

/** Clipboard history, emoji and symbols: Ctrl Shift V, or Ctrl and a full stop. What is picked goes where the person was typing. */

type Tab = 'clip' | 'emo' | 'sym';
const EMOJI: ReadonlyArray<readonly [string, string]> = [
  ['Smileys', '😀 😃 😄 😁 😅 😂 🙂 😉 😊 😍 😘 😎 🤔 😐 😴 😢 😭 😡 😮 🥳 🤝 🙏 👍 👎 👏 🙌 👋 💪 ✌️ 👀'],
  ['Things', '❤️ 🎉 🔥 ⭐ ✅ ❌ ⚠️ 💡 📌 📎 📅 📈 📉 💰 🧾 📦 🚚 🏠 🏢 ✈️ 🚗 ☕ 🍕 🎂 🎁 🌞 🌧️ ❄️ 🐶 🐱'],
];
const NAMES: Record<string, string> = { '😀': 'grin happy', '😂': 'laugh cry', '🙂': 'smile', '😍': 'love', '👍': 'thumbs up yes', '👎': 'thumbs down no', '🙏': 'thanks please', '🎉': 'party', '🔥': 'fire', '❤️': 'heart love', '✅': 'check done', '💰': 'money', '📅': 'calendar', '🚚': 'truck delivery', '☕': 'coffee', '👋': 'hello wave', '🤔': 'think' };
const SYMBOLS = '— – … • · “ ” ‘ ’ © ® ™ ° ± × ÷ ≈ ≠ ≤ ≥ ½ ¼ ¾ ² ³ € £ ¥ ¢ § → ← ↑ ↓ ↔ ✓ ∞ é è ü ö ñ ç ß å ø'.split(' ');
const PIN = 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7';
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

export function ClipPop(): JSX.Element | null {
  const actions = useActions();
  const { locked } = useAppState();
  const list = useClips();
  const { on } = clipPrefs.use();
  const [tab, setTab] = useState<Tab | null>(null);
  const [q, setQ] = useState('');
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const box = useRef<HTMLDivElement>(null);
  const into = useRef<Field | null>(null);

  useEffect(hearCopies, []);
  useEffect(() => {
    const focus = (e: FocusEvent): void => {
      const el = e.target as HTMLElement;
      if (el.closest?.('#clip-pop') || !el.matches?.('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, [contenteditable="true"]')) return;
      into.current = secret(el) ? null : el;
    };
    const key = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const to: Tab | null = e.shiftKey && e.code === 'KeyV' ? 'clip' : !e.shiftKey && e.key === '.' ? 'emo' : null;
      /* A shell pastes with Ctrl Shift V. */
      if (!to || (e.target as Element).closest?.('.xterm')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setQ('');
      setTab((t) => (t ? null : to));
    };
    const away = (e: PointerEvent): void => {
      if (!(e.target as Element).closest?.('#clip-pop')) setTab(null);
    };
    document.addEventListener('focusin', focus);
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', away, true);
    return () => {
      document.removeEventListener('focusin', focus);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', away, true);
    };
  }, []);
  const show = (to: Tab): void => {
    setQ('');
    setTab((t) => (t ? null : to));
  };
  useTool('clipboard', () => show('clip'));
  useTool('emoji', () => show('emo'));
  const open = tab !== null && !locked;
  useLayoutEffect(() => {
    if (!open) return;
    const s = stage().getBoundingClientRect();
    const el = into.current?.isConnected && into.current.offsetWidth ? into.current.getBoundingClientRect() : null;
    const x = el ? el.left - s.left : s.width / 2 - 190;
    let y = el ? (el.top - s.top > 470 ? el.top - s.top - 428 : el.bottom - s.top + 8) : Infinity;
    if (y + 420 > s.height - 84) y = s.height - 84 - 430;
    setPlace({ left: Math.max(12, Math.min(x, s.width - 392)), top: Math.max(44, y) });
    box.current?.querySelector<HTMLElement>('[role="option"], input, button')?.focus({ preventScroll: true });
  }, [open]);
  if (!open) return null;

  const put = async (text: string): Promise<void> => {
    const el = into.current;
    setTab(null);
    if (el?.isConnected && el.offsetWidth) {
      el.focus();
      /* The browser's own way of typing, so the field's app hears it and Undo works. */
      if (document.execCommand('insertText', false, text)) return;
    }
    if (await copyText(text)) actions.store.toast('info', 'Copied. Press Ctrl V where you want it');
  };
  const find = q.trim().toLowerCase();
  const shown = [...list].filter((c) => !find || c.text.toLowerCase().includes(find)).sort((a, b) => Number(b.pin) - Number(a.pin));
  const drop = (c: Clip): void => setClips(clips().filter((x) => x !== c));
  const cell = (x: string): JSX.Element => (
    <button key={x} type="button" aria-label={NAMES[x] ?? x} onClick={() => void put(x)}>
      {x}
    </button>
  );
  const groups = EMOJI.map(([name, all]) => [name, all.split(' ').filter((x) => !find || (NAMES[x] ?? '').includes(find))] as const).filter(([, l]) => l.length > 0);
  return (
    <div
      id="clip-pop"
      ref={box}
      role="dialog"
      aria-label="Clipboard"
      style={place}
      onMouseDown={(e) => !(e.target as Element).closest('input') && e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const rows = [...box.current!.querySelectorAll<HTMLElement>('[role="option"]')];
        const i = rows.indexOf(document.activeElement as HTMLElement);
        if (e.key === 'Escape') {
          e.preventDefault();
          setTab(null);
          into.current?.focus();
        } else if (e.key === 'ArrowDown' && rows.length > 0) {
          e.preventDefault();
          rows[Math.min(rows.length - 1, i + 1)]!.focus();
        } else if (e.key === 'ArrowUp' && rows.length > 0) {
          e.preventDefault();
          if (i <= 0) box.current!.querySelector('input')?.focus();
          else rows[i - 1]!.focus();
        } else if (e.key === 'Enter' && i >= 0) {
          e.preventDefault();
          void put(shown[i]!.text);
        } else if (e.key === 'Delete' && i >= 0) drop(shown[i]!);
      }}
    >
      <div className={p('cl-top')}>
        <div className={p('seg')}>
          {(
            [
              ['clip', 'Clipboard'],
              ['emo', 'Emoji'],
              ['sym', 'Symbols'],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              type="button"
              className={p(tab === id && 'on')}
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id);
                setQ('');
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {tab === 'sym' ? null : (
          <label className={p('search')}>
            <G i="search" s={13} />
            <input placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        )}
      </div>
      {tab === 'clip' ? (
        !on ? (
          <div className={p('cl-no')}>
            <b>Clipboard history is off</b>
            <Btn onClick={() => clipPrefs.set({ on: true })}>Turn On</Btn>
          </div>
        ) : shown.length > 0 ? (
          <div className={p('cl-l')} role="listbox" aria-label="Copied">
            {shown.map((c, i) => (
              <div key={`${c.at.getTime()}${i}`} className={p('cl-r')} role="option" aria-selected={false} tabIndex={i ? -1 : 0} onClick={() => void put(c.text)}>
                <span className={p('two grow')}>
                  <span className={p('cl-t')}>{c.text.slice(0, 220)}</span>
                  <small className={p('muted')}>
                    {c.from} · {c.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                  </small>
                </span>
                <Btn
                  kind={c.pin ? 'ghost icon sm on' : 'ghost icon sm'}
                  aria-pressed={c.pin}
                  aria-label={c.pin ? 'Unpin' : 'Keep'}
                  title={c.pin ? 'Unpin' : 'Keep'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setClips(clips().map((x) => (x === c ? { ...x, pin: !x.pin } : x)));
                  }}
                >
                  <G d={PIN} s={14} />
                </Btn>
                <Btn
                  kind="ghost icon sm"
                  aria-label="Delete"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    drop(c);
                  }}
                >
                  <G i="x" s={14} />
                </Btn>
              </div>
            ))}
          </div>
        ) : (
          <div className={p('cl-no')}>
            <b>{find ? 'Nothing like that' : 'Nothing copied yet'}</b>
            <span className={p('muted')}>{find ? 'Try fewer letters' : 'What you copy shows up here, so you can paste older things too'}</span>
          </div>
        )
      ) : tab === 'emo' ? (
        <div className={p('cl-g')}>
          {groups.length === 0 ? <small className={p('muted')}>No emoji by that name</small> : null}
          {groups.map(([name, all]) => [
            <small key={name} className={p('muted')}>
              {name}
            </small>,
            ...all.map(cell),
          ])}
        </div>
      ) : (
        <div className={p('cl-g sym')}>{SYMBOLS.map(cell)}</div>
      )}
      <div className={p('cl-f')}>
        <small className={p('muted')}>{tab === 'clip' ? 'Stays on this computer. Passwords are never kept' : 'Goes where you were typing'}</small>
        <span className={p('grow')} />
        {tab === 'clip' && list.some((c) => !c.pin) ? (
          <Link
            onClick={() => {
              const was = clips();
              setClips(was.filter((c) => c.pin));
              actions.store.toast('info', 'Clipboard cleared', { label: 'Undo', run: () => setClips(was) });
            }}
          >
            Clear
          </Link>
        ) : null}
      </div>
    </div>
  );
}
