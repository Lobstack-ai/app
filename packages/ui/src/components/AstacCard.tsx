import { useMemo } from 'react';
import { readAstacCard } from '@harness/core';
import { ChevronRight } from './Icon.js';
import './approval.css';

/**
 * A request to install an Astac agent, or a new version of one: what it can do
 * and what it asks about, how it would have done on work already done, and the
 * program itself. The daemon writes the words (server astacTools.ts); this only
 * sets out their parts, and leaves none of them out.
 */
export function AstacCardBody({ detail }: { detail: string }): JSX.Element {
  const card = useMemo(() => readAstacCard(detail), [detail]);
  return (
    <div className="apr-astac">
      {card.about.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
      {card.less.length > 0 ? (
        <div className="apr-astac__past" role="group" aria-label="It checks less than before">
          <p className="apr-astac__count">It Checks Less Than Before</p>
          {card.less.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      ) : null}
      {card.fooled ? (
        <div className="apr-astac__past" role="group" aria-label={card.fooled.worse ? 'Easier to fool than before' : 'Tried against a stranger'}>
          <p className="apr-astac__count">{card.fooled.worse ? 'Easier to Fool Than Before' : 'Tried Against a Stranger'}</p>
          {[...card.fooled.lines, ...card.fooled.notes].map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      ) : null}
      {card.team.length > 0 ? (
        <div className="apr-astac__past" role="group" aria-label="What each one can do">
          <p className="apr-astac__count">What Each One Can Do</p>
          {card.team.map((m, i) => (
            <p key={m.name}>
              {i === 0 ? `${m.name}, who you talk to` : m.name}: {[m.can, m.asks ? `Asks first: ${m.asks}` : ''].filter(Boolean).join('. ')}
            </p>
          ))}
        </div>
      ) : null}
      {card.tested ? <p>{card.tested}</p> : null}
      {card.learned ? (
        <div className="apr-astac__past" role="group" aria-label="What it learned">
          <p className="apr-astac__count">What It Learned</p>
          <p>{card.learned.words}</p>
          <p>Its own words, from {card.learned.from} you declined</p>
        </div>
      ) : null}
      {card.past ? (
        <div className="apr-astac__past" role="group" aria-label="On past runs">
          <p className="apr-astac__count">{card.past.count}</p>
          {card.past.unseen ? <p>{card.past.unseen}</p> : null}
          {card.past.changes.length > 0 ? (
            <Fold label="See What Would Change">
              <p className="apr-astac__lines">{card.past.changes.join('\n')}</p>
            </Fold>
          ) : null}
        </div>
      ) : null}
      {card.program ? (
        <Fold label="The Program">
          <pre className="code">{card.program}</pre>
        </Fold>
      ) : null}
    </div>
  );
}

function Fold({ label, children }: { label: string; children: JSX.Element }): JSX.Element {
  return (
    <details className="apr-astac__fold">
      <summary>
        <ChevronRight size={14} />
        {label}
      </summary>
      {children}
    </details>
  );
}
