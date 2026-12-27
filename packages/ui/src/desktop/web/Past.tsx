import { useEffect, useMemo, useState } from 'react';
import type { WebVisit } from '@harness/core';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import type { Web } from './useWeb.js';
import { byDay, clockOf, shortAddress, siteOf } from './webText.js';

/** Words on the page, and the pages opened before. */
export function FindBar({ web, id, onClose }: { web: Web; id: string; onClose: () => void }): JSX.Element {
  const [text, setText] = useState('');
  const [spot, setSpot] = useState<{ at: number; of: number } | null>(null);
  const look = (words: string, step: 1 | -1 | 0): void => void web.tell('web.find', { id, text: words, step }).then((r) => r && setSpot(words ? r : null));
  useEffect(() => {
    const t = setTimeout(() => look(text, 1), 120);
    return () => clearTimeout(t);
  }, [text, id]);
  return (
    <div className="os-webfind" role="search">
      <input
        autoFocus
        value={text}
        placeholder="Find on page"
        aria-label="Find on page"
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            look(text, e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className={p('muted num')} role="status">
        {spot ? (spot.of ? `${spot.at} of ${spot.of}` : 'Not found') : ''}
      </span>
      <Btn kind="ghost icon sm" aria-label="Previous" title="Previous" disabled={!spot?.of} onClick={() => look(text, -1)}>
        <G d="M6 15l6-6 6 6" s={14} />
      </Btn>
      <Btn kind="ghost icon sm" aria-label="Next" title="Next" disabled={!spot?.of} onClick={() => look(text, 1)}>
        <G d="M6 9l6 6 6-6" s={14} />
      </Btn>
      <Btn kind="ghost icon sm" aria-label="Close" onClick={onClose}>
        <G i="x" s={14} />
      </Btn>
    </div>
  );
}

export function History({ web, onOpen, onClear, onClose }: { web: Web; onOpen: (url: string, behind: boolean) => void; onClear: () => void; onClose: () => void }): JSX.Element {
  const [q, setQ] = useState('');
  const [visits, setVisits] = useState<WebVisit[] | null>(null);
  const rev = web.state?.rev;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void web.tell('web.history', { q, limit: 300 }).then((r) => live && r && setVisits(r.visits)), q ? 120 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, rev]);
  const days = useMemo(() => byDay(visits ?? []), [visits]);
  return (
    <div className="os-webhist" role="region" aria-label="History" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className={p('row g8')}>
        <b className={p('grow')}>History</b>
        <Btn kind="ghost" onClick={onClear}>
          Clear Browsing Data…
        </Btn>
        <Btn kind="ghost icon" aria-label="Close History" onClick={onClose}>
          <G i="x" s={14} />
        </Btn>
      </div>
      <label className={p('search')}>
        <G i="search" s={14} />
        <input autoFocus value={q} placeholder="Search history" aria-label="Search history" onChange={(e) => setQ(e.target.value)} />
      </label>
      {visits && visits.length === 0 ? <p className={p('muted')}>{q ? `Nothing matches “${q}”` : 'Pages you open show up here. Only this computer keeps them'}</p> : null}
      {days.map((d) => (
        <section key={d.day}>
          <small className={p('muted')}>{d.day}</small>
          {d.visits.map((v) => (
            <div key={v.id} className="os-webvisit">
              <small className={p('muted num')}>{clockOf(v.at)}</small>
              <button type="button" title={v.url} onClick={(e) => onOpen(v.url, e.ctrlKey || e.metaKey)}>
                <span className={p('clip')}>{v.title || shortAddress(v.url)}</span>
                <small className={p('muted clip')}>{siteOf(v.url)}</small>
              </button>
              <Btn kind="ghost icon sm" aria-label={`Remove ${v.title || v.url} from history`} title="Remove" onClick={() => (setVisits((was) => was?.filter((x) => x.id !== v.id) ?? null), void web.tell('web.forget', { visit: v.id }))}>
                <G i="x" s={12} />
              </Btn>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
