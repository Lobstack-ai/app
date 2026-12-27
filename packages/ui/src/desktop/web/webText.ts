import type { WebDownload, WebVisit } from '@harness/core';
import { formatBytes } from '../../lib/format.js';

/** An address as people read one: no https://, no last slash. */
export const shortAddress = (url: string): string => {
  const bare = url.replace(/^https:\/\//i, '');
  try {
    const u = new URL(url);
    return u.pathname === '/' && !u.search && !u.hash ? bare.replace(/\/$/, '') : bare;
  } catch {
    return bare;
  }
};

export const siteOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** Under a download's name: how far it is, or where it came from. */
export function downloadNote(d: WebDownload): string {
  switch (d.state) {
    case 'going':
      return d.total ? `Downloading · ${Math.floor((d.got / d.total) * 100)}% of ${formatBytes(d.total)}` : d.got ? `Downloading · ${formatBytes(d.got)}` : 'Downloading';
    case 'done':
      return [formatBytes(d.got), d.from && `from ${d.from}`].filter(Boolean).join(' · ');
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Didn’t finish';
  }
}

/** The sites opened most, newest first among equals. */
export function topSites(visits: readonly WebVisit[], n: number): Array<{ site: string; url: string }> {
  const seen = new Map<string, { url: string; times: number }>();
  for (const v of visits) {
    const site = siteOf(v.url);
    if (!site) continue;
    const had = seen.get(site);
    if (had) had.times += 1;
    else seen.set(site, { url: new URL('/', v.url).href, times: 1 });
  }
  return [...seen].sort((a, b) => b[1].times - a[1].times).slice(0, n).map(([site, { url }]) => ({ site, url }));
}

/** History in days, newest first. */
export function byDay(visits: readonly WebVisit[], now = new Date()): Array<{ day: string; visits: WebVisit[] }> {
  const out: Array<{ day: string; visits: WebVisit[] }> = [];
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  for (const v of visits) {
    const at = new Date(v.at);
    const day =
      at.toDateString() === now.toDateString()
        ? 'Today'
        : at.toDateString() === yesterday.toDateString()
          ? 'Yesterday'
          : at.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
    const last = out[out.length - 1];
    if (last?.day === day) last.visits.push(v);
    else out.push({ day, visits: [v] });
  }
  return out;
}

/** Said of something that is over: just now, 9:12 AM, yesterday, Dec 9. */
export function whenWas(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (now.getTime() - at.getTime() < 60_000) return 'just now';
  if (at.toDateString() === now.toDateString()) return clockOf(iso);
  const before = new Date(now);
  before.setDate(now.getDate() - 1);
  return at.toDateString() === before.toDateString() ? 'yesterday' : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export function whenDay(iso: string): string {
  const w = whenWas(iso);
  return w === 'just now' || w === clockOf(iso) ? 'today' : w;
}

export function clockOf(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** A file that runs something when it is opened. */
export const isProgram = (name: string): boolean => /\.(exe|msi|msix|bat|cmd|com|scr|ps1|vbs|vbe|jse|wsf|hta|cpl|lnk|reg|jar|app|dmg|pkg|command|sh|run|bin|deb|rpm|appimage|flatpakref|desktop|apk)$/i.test(name.trim());
