import { useAppearance } from '../state/app.js';
import { LiveWall } from './custom/LiveWall.js';
import { p } from './p.js';
import { isLive, useOwnWall, useWall, wallFile, type Wall } from './wallpaper.js';

/** The wallpaper, behind everything. Its color is `data-wall` on what holds it. */
export function Wallpaper(): JSX.Element {
  const wall = useWall();
  const own = useOwnWall();
  if (wall === 'graphite') return <div className={`os-wall--plain ${p('wt-graphite')}`} aria-hidden="true" />;
  if (isLive(wall)) return <LiveWall key={wall} id={wall} />;
  const file = wall === 'own' ? own : wallFile(wall);
  return <div className="os-wall" aria-hidden="true" style={file ? { backgroundImage: `url("${file}")`, backgroundPosition: 'center' } : undefined} />;
}

/** A small one, to pick from. Without `wall`, the one in use. */
export function WallThumb({ wall }: { wall?: Wall }): JSX.Element {
  const now = useWall();
  const own = useOwnWall();
  const light = useAppearance().effective === 'light';
  const id = wall ?? now;
  if (id === 'own') return <span className={p('wthumb')} style={{ background: `center / cover url("${own ?? ''}")` }} />;
  if (isLive(id)) return <span className={p('wthumb')}><LiveWall id={id} still /></span>;
  return <span className={p('wthumb', `wt-${id}`)}>{wallPicture(id, light)}</span>;
}
/** What is drawn in one, by the color its box has. */
export function wallPicture(id: string, light: boolean): JSX.Element | null {
  if (id === 'graphite') return null;
  if (isLive(id)) return <LiveWall id={id} still />;
  const file = wallFile(id, true);
  return file ? <img src={file} alt="" draggable={false} loading="lazy" className="os-wcenter" /> : <img src={`/desktop/${id === 'dusk' ? 'dusk' : 'drift'}-${light ? 'light' : 'dark'}.${id === 'dusk' ? 'svg' : 'webp'}`} alt="" draggable={false} />;
}
