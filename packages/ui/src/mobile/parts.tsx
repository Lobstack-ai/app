import { doingOf, listTitle } from '../lib/programAsk.js';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import type { Approval } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { whyLine } from '../lib/approvalLines.js';
import { askConsequence, paymentFacts, shortAgo } from '../phone/words.js';
import { aboutOf, askOf, useComputers } from './data.js';
import type { Glyph } from './glyphs.js';
import { useNav } from './nav.js';
import { Av, Ic, m } from './m.js';

/** The pieces every phone screen is made of, each the design's own markup. */

const useIsoLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect;

/** Where each screen was scrolled to, so going back finds it as it was. */
const places = new Map<string, number>();

/** A screen: the page that scrolls under the clock and over the tab bar. */
export function Screen({ id, place = id, children, pad }: { id: string; place?: string; children: ReactNode; pad?: number }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    if (box.current) box.current.scrollTop = places.get(place) ?? 0;
  }, [place]);
  return (
    <section className={m('view on')} id={`m-v-${id}`}>
      <div className={m('scroll')} ref={box} style={pad === undefined ? undefined : { paddingBottom: pad }} onScroll={(e) => places.set(place, e.currentTarget.scrollTop)}>
        {children}
      </div>
    </section>
  );
}

export const Sec = ({ title, end }: { title: ReactNode; end?: ReactNode }): JSX.Element => (
  <div className={m('sec')}>
    <b>{title}</b>
    {end}
  </div>
);

/** The blue words at the end of a heading. */
export const More = ({ children, onClick }: { children: ReactNode; onClick: () => void }): JSX.Element => (
  <button type="button" style={{ color: 'var(--blue)', fontSize: 14 }} onClick={onClick}>
    {children}
  </button>
);

export function Btn({ kind = '', className, ...rest }: { kind?: string } & ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  return <button type="button" className={`${m('btn', kind)}${className ? ` ${className}` : ''}`} {...rest} />;
}

export const Back = ({ children, onClick }: { children: ReactNode; onClick: () => void }): JSX.Element => (
  <button type="button" className={m('back')} onClick={onClick}>
    <Ic i="back" s={22} />
    {children}
  </button>
);

/** A row: something in front, a line or two, something behind. */
export function Li({
  lead,
  icon,
  title,
  note,
  end,
  chev = true,
  onClick,
  className,
  clip = false,
}: {
  lead?: ReactNode;
  icon?: Glyph;
  title: ReactNode;
  note?: ReactNode;
  end?: ReactNode;
  chev?: boolean;
  onClick?: (() => void) | undefined;
  className?: string;
  clip?: boolean;
}): JSX.Element {
  const inside = (
    <>
      {icon ? (
        <span style={{ color: 'var(--t2)' }}>
          <Ic i={icon} s={22} />
        </span>
      ) : null}
      {lead}
      <span className={m('grow two')}>
        <span className={m(clip && 'clip')}>{title}</span>
        {note ? <small className={m(clip && 'clip')}>{note}</small> : null}
      </span>
      {end}
      {onClick && chev ? <Ic i="chev" s={18} /> : null}
    </>
  );
  return onClick ? (
    <button type="button" className={m('li', className)} onClick={onClick}>
      {inside}
    </button>
  ) : (
    <div className={m('li', className)}>{inside}</div>
  );
}

/** A row whose value you can change: its words, then the value and an arrow. */
export function Setting({ lead, title, note, value, onClick }: { lead?: ReactNode; title: ReactNode; note?: ReactNode; value: ReactNode; onClick?: (() => void) | undefined }): JSX.Element {
  return (
    <Li
      lead={lead}
      title={title}
      note={note}
      chev={false}
      onClick={onClick}
      end={
        <span className={m('ag-v')}>
          {value}
          {onClick ? <Ic i="chev" s={16} /> : null}
        </span>
      }
    />
  );
}

export const Toggle = ({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }): JSX.Element => (
  <button type="button" className={m('tg', on && 'on')} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
    <i />
  </button>
);

export const Kv = ({ k, children }: { k: ReactNode; children: ReactNode }): JSX.Element => (
  <div className={m('kv')}>
    <span>{k}</span>
    <span style={{ textAlign: 'right', overflowWrap: 'anywhere', minWidth: 0 }}>{children}</span>
  </div>
);

export const Limit = ({ i, children }: { i: Glyph; children: ReactNode }): JSX.Element => (
  <div className={m('limit')}>
    <Ic i={i} s={16} />
    <span>{children}</span>
  </div>
);

/** What a screen says when there is nothing on it, and the one thing to do. */
export function Nothing({ title, children, act, after }: { title: string; children: ReactNode; act?: ReactNode; after?: ReactNode }): JSX.Element {
  return (
    <div className={m('px')}>
      <h2>{title}</h2>
      <p>{children}</p>
      {after}
      {act ? <div className={m('px-a')}>{act}</div> : null}
    </div>
  );
}

/** The bar over a screen while the computer can't be reached. */
export function Unreachable({ line }: { line: string }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (state.status === 'open') return null;
  const off = globalThis.navigator?.onLine === false;
  return (
    <div className={m('pbar2')} role="status">
      <i />
      <span className={m('grow')}>
        <b>{off ? 'You’re offline' : 'Your computer isn’t answering'}</b>
        <span className={m('muted')}>{line}</span>
      </span>
      <button type="button" onClick={() => actions.transport.retry()}>
        Try Again
      </button>
    </div>
  );
}

/** One request, as a card that opens it. */
export function WaitCard({ approval, list }: { approval: Approval; /** The ones a program asked about with it. */ list?: readonly Approval[] }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const { here } = useComputers();
  const bot = botById(state, approval.botId);
  const one = askOf(approval);
  const many = list && list.length > 1 ? listTitle(list.map((a) => doingOf(a)!)) : null;
  const { amount, question } = many ? { amount: null, question: many } : one;
  const differs = paymentFacts(approval)?.pageDiffers ?? null;
  const from = many ? null : (doingOf(approval)?.parts.find((x) => x.from)?.from ?? null);
  const more = from ?? askConsequence(approval) ?? whyLine(state.liveRuns[approval.runId]?.prompt) ?? aboutOf(approval);
  return (
    <button type="button" className={m('card wait')} onClick={() => nav.open({ name: 'approval', id: approval.id })}>
      <span className={m('row')}>
        <Av id={approval.botId} name={bot?.name} s={32} />
        <span className={m('grow two')}>
          <b style={{ fontSize: 15 }}>{bot?.name ?? 'An agent'}</b>
          <small className={m('clip')}>
            {agoWords(approval.createdAt)} · {here}
          </small>
        </span>
        <Ic i="chev" s={18} />
      </span>
      {amount ? (
        <span className={m('two')}>
          <span className={m('amt num')}>{amount}</span>
          <span className={m('muted')}>{question}</span>
        </span>
      ) : (
        <span className={m('two')}>
          <span className={m('q')}>{question}</span>
          {more ? <span className={`${m('muted')} mob-two`}>{more}</span> : null}
        </span>
      )}
      {differs ? (
        <span className={m('tr-px')}>
          <span className={m('tr-mv')}>The page shows {differs}</span>
        </span>
      ) : null}
    </button>
  );
}

export function agoWords(iso: string): string {
  const s = shortAgo(iso).replace(/\b(min|hr)s\b/, '$1');
  return /^(just now|now)$/i.test(s) ? 'Just now' : /\d/.test(s) && !/[A-Z][a-z]{2} \d/.test(s) ? `${s} ago` : s;
}

/* ---------------------------------------------------------------- */
/* What slides up                                                    */
/* ---------------------------------------------------------------- */

const SLIDE_MS = 340;

/** Keeps what was in a sheet while it slides away. */
function useSlide(node: ReactNode): { shown: ReactNode; on: boolean } {
  const [shown, setShown] = useState<ReactNode>(node);
  const [on, setOn] = useState(Boolean(node));
  const was = useRef(Boolean(node));
  const has = Boolean(node);
  useEffect(() => {
    if (has) {
      const first = !was.current;
      was.current = true;
      if (!first) return setOn(true);
      const t = requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)));
      return () => cancelAnimationFrame(t);
    }
    was.current = false;
    setOn(false);
    const t = setTimeout(() => setShown(null), SLIDE_MS);
    return () => clearTimeout(t);
  }, [has]);
  useEffect(() => {
    if (node) setShown(node);
  }, [node]);
  return { shown: node ?? shown, on: has && on };
}

/** Focus goes into what opened, Escape closes it, and focus goes back after. */
function useDialog(on: boolean, close: () => void): React.RefObject<HTMLDivElement> {
  const box = useRef<HTMLDivElement>(null);
  const shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    if (!on) return undefined;
    const before = document.activeElement;
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      shut.current();
    };
    const el = box.current;
    el?.addEventListener('keydown', key);
    return () => {
      el?.removeEventListener('keydown', key);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [on]);
  return box;
}

/** A whole screen that slides up over the one it was opened from. */
export function Sheet({ children, label, onClose }: { children: ReactNode; label: string; onClose: () => void }): JSX.Element {
  const { shown, on } = useSlide(children);
  const box = useDialog(on, onClose);
  return (
    <div className={m('sheet', on && 'on')} role="dialog" aria-modal="true" aria-label={label} aria-hidden={on ? undefined : true} ref={box} tabIndex={-1}>
      {shown}
    </div>
  );
}

export function SheetTop({ back, onBack, end }: { back: string; onBack: () => void; end?: ReactNode }): JSX.Element {
  return (
    <div className={m('sh-top')}>
      <Back onClick={onBack}>{back}</Back>
      {end}
    </div>
  );
}

type HalfContent = { label: string; body: ReactNode } | null;
const HalfContext = createContext<{ show: (label: string, body: ReactNode) => void; hide: () => void }>({ show: () => undefined, hide: () => undefined });

/** A small sheet at the bottom: a choice to make, a file to add. */
export const useHalf = (): { show: (label: string, body: ReactNode) => void; hide: () => void } => useContext(HalfContext);

export function HalfHost({ children }: { children: ReactNode }): JSX.Element {
  const [now, setNow] = useState<HalfContent>(null);
  const hide = useCallback(() => setNow(null), []);
  const value = useMemo(() => ({ show: (label: string, body: ReactNode) => setNow({ label, body }), hide }), [hide]);
  const { shown, on } = useSlide(now?.body ?? null);
  const box = useDialog(on, hide);
  return (
    <HalfContext.Provider value={value}>
      {children}
      <div className={m('scrim', on && 'on')} onClick={hide} aria-hidden="true" />
      <div className={m('half', on && 'on')} role="dialog" aria-modal="true" aria-label={now?.label} aria-hidden={on ? undefined : true} ref={box} tabIndex={-1}>
        <div className={m('grab')} />
        {shown}
      </div>
    </HalfContext.Provider>
  );
}

export interface Choice {
  key: string;
  label: string;
  note?: string | undefined;
  lead?: ReactNode;
}

/** One thing out of a few, in the small sheet. */
export function Picker({ title, line, options, value, onPick }: { title: string; line?: string; options: readonly Choice[]; value: string | null; onPick: (key: string) => void }): JSX.Element {
  const half = useHalf();
  return (
    <>
      <b style={{ fontSize: 18 }}>{title}</b>
      {line ? (
        <p className={m('muted')} style={{ fontSize: 14, lineHeight: '20px', margin: '4px 0 0' }}>
          {line}
        </p>
      ) : null}
      <div className={`${m('card')} mob-pick`} style={{ marginTop: 14 }} role="radiogroup" aria-label={title}>
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            className={m('li')}
            role="radio"
            aria-checked={o.key === value}
            onClick={() => {
              half.hide();
              if (o.key !== value) onPick(o.key);
            }}
          >
            {o.lead}
            <span className={m('grow two')}>
              <span>{o.label}</span>
              {o.note ? <small>{o.note}</small> : null}
            </span>
            {o.key === value ? <Ic i="check" s={18} /> : null}
          </button>
        ))}
      </div>
    </>
  );
}

export const Dot = ({ color }: { color: string }): JSX.Element => <span className={m('dot')} style={{ background: color } as CSSProperties} />;

/** An agent's picture with its dot on it. */
export const Who = ({ id, name, s, color }: { id: string; name: string | undefined; s: number; color: string }): JSX.Element => (
  <span className={m('avw')}>
    <Av id={id} name={name} s={s} />
    <span className={m('sd')} style={{ background: color }} />
  </span>
);
