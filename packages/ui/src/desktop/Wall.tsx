import { useAppearance } from '../state/app.js';
import { p } from './p.js';
import { useOwnWall, useWall, type Wall } from './wallpaper.js';

/** The wallpaper, behind everything. Its color is `data-wall` on what holds it. */
export function Wallpaper(): JSX.Element {
  const wall = useWall();
  const own = useOwnWall();
  if (wall === 'graphite') return <div className={`os-wall--plain ${p('wt-graphite')}`} aria-hidden="true" />;
  return <div className="os-wall" aria-hidden="true" style={wall === 'own' && own ? { backgroundImage: `url("${own}")` } : undefined} />;
}

/** A small one, to pick from. Without `wall`, the one in use. */
export function WallThumb({ wall }: { wall?: Wall }): JSX.Element {
  const now = useWall();
  const own = useOwnWall();
  const light = useAppearance().effective === 'light';
  const id = wall ?? now;
  if (id === 'own') return <span className={p('wthumb')} style={{ background: `center / cover url("${own ?? ''}")` }} />;
  return <span className={p('wthumb', `wt-${id}`)}>{wallPicture(id, light)}</span>;
}
/** What is drawn in one, by the color its box has. */
export const wallPicture = (id: string, light: boolean): JSX.Element | null =>
  id === 'graphite' ? null : <img src={`/desktop/${id === 'dusk' ? 'dusk' : 'drift'}-${light ? 'light' : 'dark'}.${id === 'dusk' ? 'svg' : 'webp'}`} alt="" draggable={false} />;
