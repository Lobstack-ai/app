import type { CalendarEventInput, LoginInput } from '@harness/core';

/** What another browser or calendar saves to a file, read here and sent nowhere. */

/** Comma-separated text, with quotes the way browsers write them. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length > 0) rows.push([...row, cell]);
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Passwords, from Chrome, Edge, Safari, Firefox and the password apps that write the same columns. */
export function loginsIn(csv: string): LoginInput[] {
  const [head, ...rows] = csvRows(csv);
  const at = (...names: string[]): number => (head ?? []).findIndex((h) => names.includes(h.trim().toLowerCase()));
  const [url, user, pass] = [at('url', 'website', 'login_uri', 'web site'), at('username', 'login_username', 'login name'), at('password', 'login_password')];
  if (url < 0 || pass < 0) throw new Error('This file has no passwords in it');
  return rows.flatMap((r) => {
    const site = (r[url] ?? '').trim();
    const password = r[pass] ?? '';
    return /^https?:\/\//i.test(site) && password ? [{ site, username: (r[user] ?? '').trim(), password }] : [];
  });
}

/** Bookmarks, from the page every browser exports. */
export function marksIn(html: string): { url: string; name: string }[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const seen = new Set<string>();
  return [...doc.querySelectorAll('a[href]')].flatMap((a) => {
    const url = a.getAttribute('href')!;
    if (!/^https?:\/\//i.test(url) || seen.has(url)) return [];
    seen.add(url);
    return [{ url, name: (a.textContent ?? '').trim().slice(0, 120) || url }];
  });
}

const unfold = (ics: string): string[] => ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
const words = (v: string): string => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
/** "20261224T140000Z" and its plainer kinds, as this computer's own wall time. */
function wall(v: string): { text: string; day: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{2}(Z)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, z] = m;
  if (!h) return { text: `${y}-${mo}-${d}`, day: true };
  if (!z) return { text: `${y}-${mo}-${d}T${h}:${mi}`, day: false };
  const at = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)));
  const two = (n: number): string => String(n).padStart(2, '0');
  return { text: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`, day: false };
}
const nextDay = (day: string): string => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Events, from an .ics file. One that repeats comes in once, on its first day. */
export function eventsIn(ics: string, calendarId: string): CalendarEventInput[] {
  const out: CalendarEventInput[] = [];
  let now: Record<string, string> | null = null;
  for (const line of unfold(ics)) {
    if (line === 'BEGIN:VEVENT') now = {};
    else if (line === 'END:VEVENT' && now) {
      const start = now['DTSTART'] ? wall(now['DTSTART']) : null;
      if (start) {
        const end = now['DTEND'] ? wall(now['DTEND']) : null;
        out.push({
          calendarId,
          title: words(now['SUMMARY'] ?? '').trim() || 'No title',
          allDay: start.day,
          start: start.text,
          end: end?.text ?? (start.day ? nextDay(start.text) : start.text),
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          place: words(now['LOCATION'] ?? ''),
          notes: words(now['DESCRIPTION'] ?? ''),
          remind: null,
        });
      }
      now = null;
    } else if (now) {
      const i = line.indexOf(':');
      if (i > 0) now[line.slice(0, i).split(';')[0]!.toUpperCase()] = line.slice(i + 1);
    }
  }
  return out;
}
