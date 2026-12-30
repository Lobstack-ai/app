/** A calendar account on a CalDAV server, through tsdav. Tests bring their own. */

import { createDAVClient, type DAVCalendar } from 'tsdav';

export interface DavObject {
  url: string;
  etag: string | null;
  ics: string;
}
export interface DavCalendarInfo {
  url: string;
  name: string;
  color: string | null;
}
export interface DavAccount {
  calendars(): Promise<DavCalendarInfo[]>;
  objects(calendarUrl: string, range: { start: string; end: string }): Promise<DavObject[]>;
  object(calendarUrl: string, url: string): Promise<DavObject | null>;
  create(calendarUrl: string, filename: string, ics: string): Promise<{ status: number; url: string }>;
  update(o: { url: string; etag: string | null }, ics: string): Promise<{ status: number }>;
  remove(o: { url: string; etag: string | null }): Promise<{ status: number }>;
}
export type DavLogin = (at: { url: string; username: string; password: string }) => Promise<DavAccount>;

const timed: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(40_000) });

export const realDav: DavLogin = async ({ url, username, password }) => {
  const client = await createDAVClient({ serverUrl: url, credentials: { username, password }, authMethod: 'Basic', defaultAccountType: 'caldav', fetch: timed });
  const own = (u: string): DAVCalendar => ({ url: u }) as DAVCalendar;
  const read = (o: { url: string; etag?: string | undefined; data?: unknown }): DavObject => ({ url: o.url, etag: o.etag ?? null, ics: typeof o.data === 'string' ? o.data : '' });
  return {
    async calendars() {
      const all = await client.fetchCalendars();
      return all
        .filter((c) => !c.components || c.components.includes('VEVENT'))
        .map((c) => ({ url: c.url, name: typeof c.displayName === 'string' ? c.displayName.trim() : '', color: typeof c.calendarColor === 'string' ? c.calendarColor : null }));
    },
    async objects(calendarUrl, timeRange) {
      return (await client.fetchCalendarObjects({ calendar: own(calendarUrl), timeRange })).map(read).filter((o) => o.ics);
    },
    async object(calendarUrl, one) {
      const got = await client.fetchCalendarObjects({ calendar: own(calendarUrl), objectUrls: [one] });
      const o = got.map(read).find((x) => x.ics);
      return o ?? null;
    },
    async create(calendarUrl, filename, ics) {
      const r = await client.createCalendarObject({ calendar: own(calendarUrl), filename, iCalString: ics });
      return { status: r.status, url: new URL(filename, calendarUrl).href };
    },
    async update(o, ics) {
      return client.updateCalendarObject({ calendarObject: { url: o.url, data: ics, ...(o.etag ? { etag: o.etag } : {}) } });
    },
    async remove(o) {
      return client.deleteCalendarObject({ calendarObject: { url: o.url, data: '', ...(o.etag ? { etag: o.etag } : {}) } });
    },
  };
};
