import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { LOGO_FOLDS, LOGO_LINES } from './logoPaths.js';
import '../prototype.css';
import '../os.css';
import '../setup.css';

/** Before there is a desktop, and after there is one: the logo drawing itself, and what to do when it didn't start. */

/** `loop` draws, holds, clears and draws again. `out` folds away. `still` is the plain logo. */
export function DrawnLogo({ size, how }: { size: number; how: 'loop' | 'out' | 'still' }): JSX.Element {
  const id = useId();
  if (how === 'still')
    return (
      <svg className={p('ls-an')} width={size} height={size} viewBox="147 140 720 720" aria-hidden="true">
        {LOGO_FOLDS.map((d) => (
          <path key={d.slice(0, 20)} fill="currentColor" d={d} />
        ))}
      </svg>
    );
  const moves = how === 'loop' ? p('ls-loop') : p('ls-out');
  return (
    <svg className={`${p('ls-an')} ${moves}`} width={size} height={size} viewBox="147 140 720 720" role="img" aria-label="Lobstack">
      {LOGO_FOLDS.map((d, i) => (
        <g key={i}>
          <mask id={`${id}${i}`} maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
            <path className={p('ls-s', i === 1 && 's1', i === 2 && 's2')} pathLength="1" d={LOGO_LINES[i]} fill="none" stroke="#fff" strokeWidth="170" />
          </mask>
          <g mask={`url(#${id}${i})`}>
            <path fill="currentColor" d={d} />
          </g>
        </g>
      ))}
    </svg>
  );
}

/** What each part of a start says, and how far along that is. */
export function startSays(open: boolean, ready: boolean): readonly [words: string, share: number] {
  if (ready) return ['Almost there', 1];
  return open ? ['Opening your windows', 0.72] : ['Starting LobstackOS', 0.36];
}
/** Up until the desktop is there, then it fades off it. */
export function Starting({ open, ready, slow }: { open: boolean; ready: boolean; /** Where it is dialling, once that has taken a while. */ slow: string | null }): JSX.Element | null {
  const [gone, setGone] = useState(ready);
  useEffect(() => {
    if (!ready) return setGone(false);
    const t = setTimeout(() => setGone(true), 420);
    return () => clearTimeout(t);
  }, [ready]);
  if (gone && ready) return null;
  const [words, share] = startSays(open, ready);
  return (
    <div className="lobos os-power">
      <div id="pw-scr" className={p('boot', ready && 'gone')} role="status">
        <DrawnLogo size={132} how="loop" />
        <div className={p('bt-f')}>
          <span key={words}>{words}</span>
          {slow ? <small title={slow}>This is taking longer than usual</small> : null}
          <i className={`${p('bt-b')} os-bt`}>
            <i style={{ transform: `scaleX(${share})` }} />
          </i>
        </div>
      </div>
    </div>
  );
}

export interface WayOut {
  name: string;
  note: string;
  i?: Glyph;
  d?: string;
  run: () => void;
  busy?: boolean;
}
/** Something didn't start: what happened on the left, what you can do on the right. */
export function Recovery({ title, line, said = null, safe, ways, foot, corner, children }: { title: string; line: string; /** In its own words, when it said something. */ said?: string | null; safe: ReadonlyArray<readonly [Glyph, string]>; ways: readonly WayOut[]; foot: ReactNode; corner?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <div className="lobos os-recov">
      <div className={p('stage')}>
        <div id="recov" role="alertdialog" aria-label={title}>
          <div className={p('rc-l')}>
            <DrawnLogo size={72} how="still" />
            <div>
              <h1>{title}</h1>
              <p>{line}</p>
              {said ? <p className="os-said">{said}</p> : null}
            </div>
            <ul>
              {safe.map(([i, t]) => (
                <li key={t}>
                  <G i={i} s={16} w={i === 'check' ? 2 : 1.6} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div className={p('rc-r')}>
            {corner}
            <div className={p('rc-b')}>
              {ways.map((w, n) => (
                <button key={w.name} type="button" className={p('ropt', n === 0 && 'first')} autoFocus={n === 0} disabled={w.busy} onClick={w.run}>
                  <G {...(w.i ? { i: w.i } : {})} {...(w.d ? { d: w.d } : {})} s={22} w={1.5} />
                  <span className={p('two grow')}>
                    <b>{w.name}</b>
                    <small>{w.note}</small>
                  </span>
                  {n === 0 ? <em>Try this first</em> : null}
                  <G i="chev_r" s={16} c="var(--t3)" />
                </button>
              ))}
            </div>
            <div className={p('rc-f')}>{foot}</div>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
