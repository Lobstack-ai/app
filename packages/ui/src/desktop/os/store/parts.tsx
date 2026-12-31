import { useEffect, useRef, type ReactNode } from 'react';
import { BotSigil } from '../../../components/Sigil.js';
import { LobstackMark } from '../../../components/LobstackMark.js';
import { AppTile, markOf } from '../../AppTile.js';
import { brandColor, BrandTile } from '../../Brand.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { AppIcon, G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import type { Wall } from '../../wallpaper.js';
import { WallThumb } from '../../Wall.js';
import { Rated } from './Ratings.js';
import type { Listing, Mark } from './listings.js';

/** A listing's picture. */
export function Face({ mark, size, name }: { mark: Mark; size: number; name: string }): JSX.Element {
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.24) };
  switch (mark.k) {
    case 'app':
      return <AppTile kind={mark.kind} size={size} />;
    case 'brand':
      return <BrandTile k={mark.id} size={size} />;
    case 'maker':
      return <CompanyLogo id={mark.id} name={name} size={size} />;
    case 'icon':
      return <AppIcon src={mark.src} size={size} />;
    case 'face':
      return (
        <span className={p('st-av')} style={{ borderRadius: box.borderRadius }}>
          <BotSigil id={mark.id} name={mark.name} size={size} avatar={mark.avatar ?? undefined} />
        </span>
      );
    case 'wall':
      return (
        <span className="os-wallpic" style={box} aria-hidden="true">
          <WallThumb wall={mark.wall as Wall} />
        </span>
      );
    case 'letter':
      return (
        <span className={`${p('st-tile')} os-tone`} data-tone={mark.tone} style={{ ...box, fontSize: Math.round(size * 0.42) }} aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
      );
    case 'tile':
      return (
        <span className={`${p('st-tile')} os-tone`} style={box} aria-hidden="true">
          <G d={mark.path} s={Math.round(size / 2)} />
        </span>
      );
  }
}

/** Its own colour, for its page. Black, white and grey logos have none: those pages take the desktop's. */
export const tintOf = (l: Listing): string => brandColor(l.mark.k === 'app' ? markOf(l.mark.kind) : l.mark.k === 'brand' || l.mark.k === 'maker' ? l.mark.id : null) ?? 'var(--blue)';

/** Who stands behind it. Only what is true: Lobstack's own work. Others show who made them. */
export const Level = ({ l }: { l: Listing }): JSX.Element | null =>
  l.ours ? (
    <span className={p('st-lvl st-lvl-lobstack')} title={l.shelf === 'apps' ? 'Lobstack makes the part your agents use' : 'Made by Lobstack'}>
      <LobstackMark size={12} />
      Lobstack
    </span>
  ) : l.maker && l.shelf !== 'lob' ? (
    <span className={p('st-lvl')}>{l.maker}</span>
  ) : null;

export const Have = ({ children = 'Installed' }: { children?: ReactNode }): JSX.Element => (
  <span className={p('st-have muted')}>
    <G i="check" s={14} />
    <span>{children}</span>
  </span>
);

/** What its one button says, and does. */
export interface Act {
  label: string;
  run?: () => void;
  /** There is nothing to press: it is here, or it is on its way. */
  done?: boolean;
  /** 0 to 1 while it comes. Null: on its way, and nobody knows how far. */
  progress?: number | null;
  title?: string;
}

export function ActButton({ act, name, big = false }: { act: Act; name: string; big?: boolean }): JSX.Element {
  if (act.progress !== undefined)
    return (
      <span className={p('st-prog', big && 'big')} role="status">
        <span className={p('pbar')}>
          <i style={{ width: `${Math.round((act.progress ?? 0.04) * 100)}%` }} />
        </span>
        <small className={p('muted num')}>{act.label}</small>
      </span>
    );
  if (act.done) return <Have>{act.label}</Have>;
  return (
    <Btn kind={big ? 'white' : 'subtle'} className={big ? 'st-get big' : 'st-get'} disabled={!act.run} title={act.title} aria-label={`${act.label} ${name}`} onClick={act.run}>
      {act.label}
    </Btn>
  );
}

function Card({ l, kind = l.kind, act, onOpen, photo }: { l: Listing; kind?: string; act: Act; onOpen: () => void; photo: boolean }): JSX.Element {
  return (
    <div
      className={`${p('st-card')}${photo ? ' os-pcard' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${l.name}. ${l.line}`}
      onClick={(e) => !(e.target as Element).closest('button') && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {photo ? <img src={`/store/robots/${l.photo}-s.webp`} alt="" loading="lazy" decoding="async" /> : <Face mark={l.mark} size={48} name={l.name} />}
      <span className={p('st-cb')}>
        <b className={p('clip')}>{l.name}</b>
        <small className={p('muted clip')}>{l.line}</small>
        <small className={p('st-meta clip')}>
          <Rated listing={l.id} />
          <span className={p('mq-f num')}>{kind}</span>
          <Level l={l} />
        </small>
      </span>
      <ActButton act={act} name={l.name} />
    </div>
  );
}

/** Listings side by side. A photograph is as tall as three plain cards, so it shows only when every one here has its own. */
export function Cards({ list, act, onOpen, kind }: { list: readonly Listing[]; act: (l: Listing) => Act; onOpen: (id: string) => void; kind?: (l: Listing) => string }): JSX.Element {
  const photo = list.every((l) => l.photo);
  return (
    <div className={p('st-grid')}>
      {list.map((l) => (
        <Card key={l.id} l={l} kind={kind?.(l)} act={act(l)} onOpen={() => onOpen(l.id)} photo={photo} />
      ))}
    </div>
  );
}

export const Head = ({ title, children }: { title: string; children?: ReactNode }): JSX.Element => (
  <div className={p('st-ph')}>
    <div className={p('h1')}>{title}</div>
    <p className={p('muted')}>{children}</p>
  </div>
);
export const Chips = ({ all, on, onPick }: { all: readonly string[]; on: string; onPick: (c: string) => void }): JSX.Element => (
  <div className={p('st-chips')}>
    {all.map((c) => (
      <button key={c} type="button" className={p('st-chip', on === c && 'on')} aria-pressed={on === c} onClick={() => onPick(c)}>
        {c}
      </button>
    ))}
  </div>
);
export const Sec = ({ title, end, children }: { title: ReactNode; end?: ReactNode; children: ReactNode }): JSX.Element => (
  <section className={p('st-sec')}>
    <div className={p('st-sh')}>
      {typeof title === 'string' ? <b>{title}</b> : title}
      {end}
    </div>
    {children}
  </section>
);
export const Blk = ({ id, title, note, end, children }: { id?: string; title: string; note?: ReactNode; end?: ReactNode; children: ReactNode }): JSX.Element => (
  <section className={p('st-blk')} data-part={id}>
    <div className={p('st-bh2')}>
      <b>{title}</b>
      {note ? <small className={p('muted')}>{note}</small> : null}
      {end ? (
        <>
          <span className={p('grow')} />
          {end}
        </>
      ) : null}
    </div>
    {children}
  </section>
);

/** The Store's own question, over its window. */
export function Ask({ label, onClose, foot, children }: { label: string; onClose: () => void; foot: ReactNode; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  /* The keyboard comes in, Escape leaves, and it goes back to where it was. */
  useEffect(() => {
    const el = box.current!;
    const before = document.activeElement as HTMLElement | null;
    (el.querySelector<HTMLElement>('input:not([type=radio])') ?? [...el.querySelectorAll<HTMLElement>('button:not(:disabled)')].at(-1) ?? el).focus({ preventScroll: true });
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector('#pin, #dd, #tbmenu')) return;
      e.stopPropagation();
      close.current();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => {
      globalThis.removeEventListener('keydown', esc, true);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div>
      <div className={p('st-scrim')} onClick={onClose} />
      <div ref={box} tabIndex={-1} className={`${p('st-sheet')} os-stsheet`} role="dialog" aria-modal="true" aria-label={label}>
        {children}
        <div className={p('row g8')}>
          <span className={p('grow')} />
          {foot}
        </div>
      </div>
    </div>
  );
}
/** What it can use, asks for, and can't: the lines of an install sheet. */
export const Touches = ({ l }: { l: Listing }): JSX.Element => (
  <ul className="os-touch">
    {(['yes', 'ask', 'no'] as const).flatMap((k) =>
      l.touch
        .filter((t) => t[0] === k)
        .map((t) => (
          <li key={t[1]} data-k={k}>
            <G i={({ yes: 'check', ask: 'warn', no: 'x' } as const)[k]} s={16} />
            <span>
              {k === 'no' ? `Can’t ${t[1].charAt(0).toLowerCase()}${t[1].slice(1)}` : t[1]}
              {k === 'ask' ? <small>Asks you first, every time</small> : null}
            </span>
          </li>
        )),
    )}
  </ul>
);
