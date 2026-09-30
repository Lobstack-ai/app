/**
 * iCalendar (RFC 5545), read far enough to list the events in a file.
 *
 * Lines are unfolded (a line starting with a space continues the one before),
 * property parameters are dropped, and the usual escapes are undone. Dates
 * come back as a person reads them; nothing here does time-zone arithmetic,
 * because a preview that shows 09:00 for a meeting the file says is at 09:00
 * is right, and one that converts it is guessing.
 */

export interface CalEvent {
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
  organizer: string;
  attendees: string[];
  recurring: boolean;
}

function unescapeText(v: string): string {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

/** `20260930T090000Z` or `20260930` -> something a person reads. */
export function formatIcsDate(v: string): { text: string; allDay: boolean } {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v.trim());
  if (!m) return { text: v, allDay: false };
  const [, y, mo, d, h, mi, , z] = m;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = `${Number(d)} ${months[Number(mo) - 1] ?? mo} ${y}`;
  if (!h) return { text: date, allDay: true };
  return { text: `${date}, ${h}:${mi}${z ? ' UTC' : ''}`, allDay: false };
}

export function parseIcs(text: string): CalEvent[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events: CalEvent[] = [];
  let cur: CalEvent | null = null;
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const name = (head.split(';')[0] ?? '').toUpperCase();
    if (name === 'BEGIN' && value.toUpperCase() === 'VEVENT') {
      cur = { summary: '', start: '', end: '', allDay: false, location: '', description: '', organizer: '', attendees: [], recurring: false };
      continue;
    }
    if (name === 'END' && value.toUpperCase() === 'VEVENT') {
      if (cur) events.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const who = (v: string): string => {
      const cn = /CN=("?)([^;:"]+)\1/i.exec(head)?.[2];
      return cn ?? v.replace(/^mailto:/i, '');
    };
    switch (name) {
      case 'SUMMARY':
        cur.summary = unescapeText(value);
        break;
      case 'DTSTART': {
        const f = formatIcsDate(value);
        cur.start = f.text;
        cur.allDay = f.allDay;
        break;
      }
      case 'DTEND':
        cur.end = formatIcsDate(value).text;
        break;
      case 'LOCATION':
        cur.location = unescapeText(value);
        break;
      case 'DESCRIPTION':
        cur.description = unescapeText(value);
        break;
      case 'ORGANIZER':
        cur.organizer = who(value);
        break;
      case 'ATTENDEE':
        cur.attendees.push(who(value));
        break;
      case 'RRULE':
        cur.recurring = true;
        break;
    }
  }
  return events;
}
