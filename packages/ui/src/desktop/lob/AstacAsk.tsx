import { useMemo } from 'react';
import { readAstacCard } from '@harness/core';
import { p } from '../p.js';
import { TeamRows } from '../os/agents/AstacAbout.js';

/**
 * A request to install an Astac agent, or a new version of one, on the
 * design's card. A yes here is a yes to the whole program, so what it can do
 * and how it would have done are always in sight and the program is one press
 * away: nothing the service wrote is left out.
 */
export function AstacAsk({ detail }: { detail: string }): JSX.Element {
  const card = useMemo(() => readAstacCard(detail), [detail]);
  const [asked, ...can] = card.about;
  return (
    <div className="lob-astac">
      {asked ? <div className={p('apr-x')}>{asked}</div> : null}
      {card.team.length > 0 ? (
        <div className={p('pbk-sum')}>
          <b>What Each One Can Do</b>
          <TeamRows team={card.team} plain />
          <p className={p('muted')}>Together they can do nothing that isn’t in this list</p>
        </div>
      ) : null}
      {card.learned ? (
        <div className={p('pbk-sum')}>
          <b>What It Learned</b>
          <p>{card.learned.words}</p>
          <p className={p('muted')}>Its own words, from {card.learned.from} you declined</p>
        </div>
      ) : null}
      {can.length > 0 ? (
        <div className={p('pbk-sum')}>
          <b>{card.team.length > 0 ? 'All Together' : 'What It Can Do'}</b>
          {can.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      ) : null}
      {card.tested ? (
        <div className={p('pbk-sum')}>
          <b>How It Was Tested</b>
          <p>{card.tested}</p>
        </div>
      ) : null}
      {card.past ? (
        <div className={p('pbk-sum')} role="group" aria-label="On past runs">
          <b>On Past Runs</b>
          <p>{card.past.count}</p>
          {card.past.unseen ? <p className={p('muted')}>{card.past.unseen}</p> : null}
        </div>
      ) : null}
      {card.past && card.past.changes.length > 0 ? (
        <details className={p('mn-wd')}>
          <summary>See What Would Change</summary>
          <div className="lob-plain">{card.past.changes.join('\n')}</div>
        </details>
      ) : null}
      {card.program ? (
        <details className={p('mn-wd')}>
          <summary>The Program</summary>
          <pre className="lob-cmd">{card.program}</pre>
        </details>
      ) : null}
    </div>
  );
}
