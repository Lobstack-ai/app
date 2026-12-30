import brands from '../brands.json';
import { BrandMark, BrandTile } from '../Brand.js';
import { p } from '../p.js';

/** What a site is called, and its mark, when it is a company the design has one for. */
const NAMES = brands as unknown as Record<string, { title: string } | undefined>;

export function knownAs(site: string): { name: string; brand: string | null } {
  const host = site.replace(/^https?:\/\//, '').replace(/[:/].*$/, '').replace(/^www\./, '').toLowerCase();
  const parts = host.split('.');
  const [own, end] = parts.slice(-2);
  for (const k of [own, `${own}dot${end}`]) if (k && parts.length > 1 && NAMES[k]) return { name: NAMES[k]!.title, brand: k };
  // portal.oakline.com is Oakline's: the part in front only says which door.
  const door = parts.length > 2 && /^(account|accounts|admin|app|auth|dashboard|id|login|m|members?|my|portal|secure|signin|sso|web)$/.test(parts[0]!);
  const first = /^\d+(\.\d+){3}$/.test(host) ? host : ((door ? own : parts[0]) ?? host);
  return { name: first ? first[0]!.toUpperCase() + first.slice(1) : site, brand: null };
}

/** A site's tile in a list of logins. */
export function SiteTile({ site, size = 28 }: { site: string; size?: number }): JSX.Element {
  const { name, brand } = knownAs(site);
  if (brand) return <BrandTile k={brand} size={size} />;
  return (
    <span className={p('st-tile st-mono')} style={{ width: size, height: size, borderRadius: Math.round(size * 0.24), fontSize: Math.round(size * 0.42) }} aria-hidden="true">
      {name[0]}
    </span>
  );
}

export const SiteMark = ({ brand, size }: { brand: string; size: number }): JSX.Element | null => <BrandMark k={brand} size={size} color="currentColor" />;
