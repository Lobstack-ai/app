import { useMemo } from 'react';
import type { ZipEntry } from '../../lib/preview/ooxml.js';
import { parseIcs } from '../../lib/preview/ics.js';
import { formatBytes } from '../../lib/format.js';
import { Folder, Page } from '../Icon.js';

/** A ZIP's contents, as a list -- nothing is extracted. */
export function ZipView({ entries }: { entries: ZipEntry[] }): JSX.Element {
  const files = entries.filter((e) => !e.dir);
  const total = files.reduce((a, e) => a + e.size, 0);
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="zip-view">
      <p className="zip-view__sum">
        {files.length.toLocaleString()} {files.length === 1 ? 'file' : 'files'} · {formatBytes(total)} unpacked
      </p>
      <ul className="zip-view__list">
        {sorted.slice(0, 2000).map((e) => {
          const depth = e.name.replace(/\/$/, '').split('/').length - 1;
          const base = e.name.replace(/\/$/, '').split('/').pop();
          return (
            <li key={e.name} className={`zip-view__row${e.dir ? ' is-dir' : ''}`} style={{ paddingLeft: `calc(${depth} * var(--s-4))` }}>
              <span className="zip-view__glyph" aria-hidden="true">
                {e.dir ? <Folder size={13} /> : <Page size={13} />}
              </span>
              <span className="zip-view__name" title={e.name}>
                {base}
              </span>
              <span className="zip-view__size">{e.dir ? '' : formatBytes(e.size)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Calendar events, one card each, in file order. */
export function IcsView({ text }: { text: string }): JSX.Element {
  const events = useMemo(() => parseIcs(text), [text]);
  if (!events.length) return <p className="artv__handoff">This calendar file has no events in it.</p>;
  return (
    <ul className="ics-view">
      {events.map((e, i) => (
        <li key={i} className="ics-view__event">
          <p className="ics-view__when">
            {e.start}
            {e.end && e.end !== e.start ? ` – ${e.end}` : ''}
            {e.allDay ? ' · all day' : ''}
            {e.recurring ? ' · repeats' : ''}
          </p>
          <p className="ics-view__title">{e.summary || 'Untitled event'}</p>
          {e.location ? <p className="ics-view__meta">{e.location}</p> : null}
          {e.organizer || e.attendees.length ? (
            <p className="ics-view__meta">
              {[e.organizer && `Organiser: ${e.organizer}`, e.attendees.length ? `${e.attendees.length} invited` : '']
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
          {e.description ? <p className="ics-view__desc">{e.description}</p> : null}
        </li>
      ))}
    </ul>
  );
}
