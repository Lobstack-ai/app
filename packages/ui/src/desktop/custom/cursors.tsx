import type { CSSProperties } from 'react';
import { BotSigil } from '../../components/Sigil.js';
import { p } from '../p.js';
import type { Charm, CursorShape, Size } from '../prefs.js';

/** What an agent's cursor can look like. The tip is where it works. */

const LINE = { stroke: 'var(--win)', strokeWidth: 1.2, strokeLinejoin: 'round' } as const;
const DRAWN: Partial<Record<CursorShape, JSX.Element>> = {
  arrow: <path d="M5 3l14 7.5-6.2 1.6L9.6 18z" fill="var(--c)" {...LINE} />,
  comet: <path d="M4 3c7.6.4 15.6 5.4 15.6 11.6a5.4 5.4 0 0 1-10.7 1C8.2 10.8 5.6 7.2 4 3z" fill="var(--c)" {...LINE} />,
  ring: (
    <>
      <circle cx="10" cy="9" r="7.2" fill="none" stroke="var(--win)" strokeWidth="4" />
      <circle cx="10" cy="9" r="7.2" fill="none" stroke="var(--c)" strokeWidth="2" />
      <circle cx="10" cy="9" r="2.6" fill="var(--c)" />
    </>
  ),
  pixel: <path d="M4 2h2v2h2v2h2v2h2v2h2v2h2v2h-6v2h2v4h-2v-4H8v2H6v2H4z" fill="var(--c)" stroke="var(--win)" strokeWidth="1" shapeRendering="crispEdges" />,
  spark: <path d="M10 1.500l2.4 6.1 6.1 2.4-6.1 2.400L10 18.500l-2.4-6.100L1.5 10l6.1-2.400z" fill="var(--c)" {...LINE} />,
};
export const SHAPES: ReadonlyArray<readonly [CursorShape, string]> = [
  ['arrow', 'Arrow'],
  ['comet', 'Comet'],
  ['ring', 'Ring'],
  ['pixel', 'Pixel'],
  ['spark', 'Spark'],
];
export const isCharm = (s: CursorShape): s is Charm => !DRAWN[s];
export const charmFile = (c: Charm): string => `/store/charms/${c}.webp`;
export const SIZE: Record<Size, number> = { s: 18, m: 24, l: 34 };

export function CursorArt({ shape, size }: { shape: CursorShape; size: number }): JSX.Element {
  if (isCharm(shape)) return <img className="os-charm" src={charmFile(shape)} width={Math.round(size * 1.35)} height={Math.round(size * 1.35)} alt="" draggable={false} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      {DRAWN[shape]}
    </svg>
  );
}

/** One agent's cursor, with its tail and its words. `at`: where, on the stage. */
export function AgentCursor({ bot, tone, at, shape, size, trail, name, doing }: { bot: { id: string; name: string; avatar?: string | null }; tone: number; at: { x: number; y: number }; shape: CursorShape; size: Size; trail: boolean; name: boolean; doing: string | null }): JSX.Element {
  const px = SIZE[size];
  const c = `var(--av-${tone % 5}a)`;
  const where: CSSProperties = { transform: `translate(${at.x}px, ${at.y}px)` };
  return (
    <>
      {/* Its tail is the same cursor three times, each a little later. At rest they are all under it. */}
      {trail
        ? [3, 2, 1].map((n) => (
            <div key={n} className={`${p('agc')} os-agc os-agc-t`} data-n={n} style={{ '--c': c, ...where } as CSSProperties}>
              <CursorArt shape={shape} size={px} />
            </div>
          ))
        : null}
      <div className={`${p('agc')} os-agc`} style={{ '--c': c, ...where } as CSSProperties}>
        <CursorArt shape={shape} size={px} />
        {name ? (
          <span className={p('agc-l')} style={{ left: px * 0.72, top: px * 0.8 }}>
            <BotSigil id={bot.id} name={bot.name} size={14} {...(bot.avatar ? { avatar: bot.avatar } : {})} />
            <b>{bot.name}</b>
            {doing ? <span className={p('agc-d')}>{doing}</span> : null}
          </span>
        ) : null}
      </div>
    </>
  );
}
