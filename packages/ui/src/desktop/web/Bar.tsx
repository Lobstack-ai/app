import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WebMark, WebState, WebTab, WebVisit } from '@harness/core';
import { G, p } from '../p.js';
import { stage } from '../parts.js';
import type { Web } from './useWeb.js';
import { shortAddress, siteOf } from './webText.js';
import { selectOnFocus } from '../../lib/selectOnFocus.js';

/** The row under the tabs: back and forward, the address, passwords and downloads, and the bookmarks under it. */

export type Opened = 'dl' | 'key' | 'site' | null;
export interface BarProps {
  pop: Opened;
  onPop: (to: Opened) => void;
  /** An agent's download is waiting for a yes, or one is on its way. */
  dot: boolean;
  marks: readonly WebMark[];
  onMark: (m: WebMark, behind: boolean) => void;
  /** A right-click on a bookmark. */
  onMarkMenu: (m: WebMark, at: { x: number; y: number }) => void;
  onOpen: (url: string) => void;
}

export const Icon = ({ src, s = 14 }: { src: string | null; s?: number }): JSX.Element => (src ? <img className="os-webicon" src={src} alt="" width={s} height={s} draggable={false} /> : <G i="globe" s={s} />);

export function Around({ pop, onPop, dot, marks, onMark, onMarkMenu, back, forward, reload, loading = false, onStep, address }: BarProps & { back: boolean; forward: boolean; reload: boolean; loading?: boolean; onStep: (how: 'back' | 'forward' | 'reload' | 'stop') => void; address: ReactNode }): JSX.Element {
  const nav = (how: 'back' | 'forward', i: 'chev_l' | 'chev_r', on: boolean): JSX.Element => (
    <button type="button" className={p('tbtn')} aria-label={how === 'back' ? 'Back' : 'Forward'} disabled={!on} onClick={() => onStep(how)}>
      <G i={i} s={18} />
    </button>
  );
  return (
    <>
      <div className={`${p('baddr')} os-webaddr`}>
        <span className={p('row br-nav')}>
          {nav('back', 'chev_l', back)}
          {nav('forward', 'chev_r', forward)}
          {loading ? (
            <button type="button" className={p('tbtn')} aria-label="Stop" onClick={() => onStep('stop')}>
              <G i="x" s={16} />
            </button>
          ) : (
            <button type="button" className={p('tbtn')} aria-label="Reload" disabled={!reload} onClick={() => onStep('reload')}>
              <G d="M19.500 12a7.500 7.500 0 1 1-2.300-5.400M19.500 4v3.500H16" s={16} />
            </button>
          )}
        </span>
        {address}
        <button type="button" className={p('tbtn')} aria-label="Passwords" title="Passwords" aria-expanded={pop === 'key'} onClick={() => onPop(pop === 'key' ? null : 'key')}>
          <G i="key" s={18} />
        </button>
        <button type="button" className={p('tbtn bdl')} aria-label="Downloads" title="Downloads" aria-expanded={pop === 'dl'} onClick={() => onPop(pop === 'dl' ? null : 'dl')}>
          <G i="dl" s={18} />
          {dot ? <i /> : null}
        </button>
      </div>
      {marks.length > 0 ? (
        <div className={p('bmarks')} role="toolbar" aria-label="Bookmarks">
          {marks.map((m) => (
            <button
              key={m.id}
              type="button"
              className={p('bm')}
              title={shortAddress(m.url)}
              onClick={(e) => onMark(m, e.ctrlKey || e.metaKey)}
              onAuxClick={(e) => e.button === 1 && onMark(m, true)}
              onContextMenu={(e) => {
                e.preventDefault();
                const at = stage().getBoundingClientRect();
                onMarkMenu(m, { x: e.clientX - at.left, y: e.clientY - at.top });
              }}
            >
              <Icon src={m.icon} s={12} />
              <span>{m.name}</span>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** The address box: the lock that opens the site's own panel, or what kind of trouble it is in. */
export function Address({ url, value, how = 'ok', readOnly = false, zoom, onZoom, onSite, onFocus, onBlur, onChange, onGo, onKeyDown, input, children }: {
  url: string;
  value: string;
  how?: 'ok' | 'wrong' | 'unsafe';
  readOnly?: boolean;
  zoom?: string | null;
  onZoom?: () => void;
  onSite: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (v: string) => void;
  onGo: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  input?: { current: HTMLInputElement | null };
  /** What it suggests, under it. */
  children?: ReactNode;
}): JSX.Element {
  const own = useRef<HTMLInputElement>(null);
  const box = input ?? own;
  const safe = /^https:/i.test(url);
  return (
    <form
      className="os-webbar"
      onSubmit={(e) => {
        e.preventDefault();
        onGo();
      }}
    >
      <label className={p('bbar')}>
        {url ? (
          <button type="button" className={p('bsite')} data-safe={safe || how !== 'ok'} aria-label="Site info" aria-haspopup="dialog" onClick={onSite}>
            {how === 'unsafe' ? <G i="warn" s={14} c="var(--err)" /> : how === 'wrong' ? <G i="globe" s={13} /> : <G i={safe ? 'lock' : 'warn'} s={12} />}
          </button>
        ) : (
          <G i="search" s={12} />
        )}
        <input
          ref={box}
          value={value}
          readOnly={readOnly}
          placeholder="Search or type an address"
          aria-label="Address"
          role="combobox"
          aria-expanded={Boolean(children)}
          aria-controls="os-webhints"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          onFocus={(e) => {
            onFocus();
            selectOnFocus(e.currentTarget);
          }}
          onBlur={onBlur}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {zoom ? (
          <button type="button" className="os-webzoom" title="Back to Actual Size" onClick={onZoom}>
            {zoom}
          </button>
        ) : null}
      </label>
      {children}
    </form>
  );
}

/** The address of the person's own tab, with the pages they have been to under it as they type. */
export function OwnAddress({ web, tab, s, input, onSite, onDone, onZoom }: { web: Web; tab: WebTab; s: WebState; input: { current: HTMLInputElement | null }; onSite: () => void; onDone: () => void; onZoom: () => void }): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const [found, setFound] = useState<WebVisit[]>([]);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    setDraft(null);
    setAt(-1);
  }, [tab.id, tab.url]);
  useEffect(() => {
    const q = draft?.trim() ?? '';
    if (!q || q === tab.url) return setFound([]);
    let live = true;
    const t = setTimeout(
      () =>
        void web.tell('web.history', { q, limit: 40 }).then((r) => {
          if (!live || !r) return;
          const seen = new Set<string>();
          setFound(r.visits.filter((v) => !seen.has(v.url) && seen.add(v.url)).slice(0, 6));
          setAt(-1);
        }),
      90,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [draft, tab.url]);
  const go = (to: string): void => {
    if (!to.trim()) return;
    setDraft(null);
    setFound([]);
    input.current?.blur();
    void web.ask('web.go', { id: tab.id, to }).then(onDone);
  };
  return (
    <Address
      input={input}
      url={draft === null ? tab.url : ''}
      value={draft ?? shortAddress(tab.url)}
      how={tab.error ? (tab.error.kind === 'unsafe' ? 'unsafe' : 'wrong') : 'ok'}
      zoom={tab.zoom !== 1 ? `${Math.round(tab.zoom * 100)}%` : null}
      onZoom={onZoom}
      onSite={onSite}
      onFocus={() => setDraft(tab.url)}
      onBlur={() => {
        setDraft(null);
        setFound([]);
      }}
      onChange={setDraft}
      onGo={() => go(at >= 0 ? found[at]!.url : (draft ?? tab.url))}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          e.currentTarget.blur();
          onDone();
        } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
          e.preventDefault();
          setAt((v) => Math.min(found.length - 1, Math.max(-1, v + (e.key === 'ArrowDown' ? 1 : -1))));
        }
      }}
    >
      {found.length > 0 ? (
        <div className="os-webhints" id="os-webhints" role="listbox">
          {found.map((v, i) => (
            <button key={v.id} type="button" role="option" aria-selected={i === at} className={p('mitem2')} onMouseDown={(e) => (e.preventDefault(), go(v.url))}>
              <Icon src={s.marks.find((m) => m.url === v.url)?.icon ?? s.tabs.find((t) => siteOf(t.url) === siteOf(v.url))?.icon ?? null} />
              <span className={p('clip')}>{v.title || shortAddress(v.url)}</span>
              <small className={p('muted clip')}>{shortAddress(v.url)}</small>
            </button>
          ))}
        </div>
      ) : null}
    </Address>
  );
}
