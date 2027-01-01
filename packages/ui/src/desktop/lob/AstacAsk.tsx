import { useEffect, useMemo, useState } from 'react';
import { readAstacCard, type AstacKeep } from '@harness/core';
import { useActions } from '../../state/app.js';
import { p } from '../p.js';
import { CHANGE } from './asks.js';
import { Btn } from '../parts.js';
import { TeamRows } from '../os/agents/AstacAbout.js';

/**
 * A request to install an Astac agent, or a new version of one, on the
 * design's card. A yes here is a yes to the whole program, so what it can do
 * and how it would have done are always in sight and the program is one press
 * away: nothing the service wrote is left out.
 */
export function AstacAsk({ detail, approvalId, bare = false }: { /** Without the question it opens with: what is around it asks. */ bare?: boolean; detail: string; /** Absent where there is nothing to answer. */ approvalId?: string }): JSX.Element {
  const card = useMemo(() => readAstacCard(detail), [detail]);
  const [first, ...can] = card.about;
  const asked = first?.replace(CHANGE, '');
  return (
    <div className="lob-astac">
      {asked && !bare ? <div className={p(asked === first ? 'apr-x' : 'sm muted')}>{asked === first ? asked : asked.replace(/\.$/, '')}</div> : null}
      {card.less.length > 0 ? <Less checks={card.less} approvalId={approvalId} /> : null}
      {card.fooled ? (
        <div className={p('pbk-sum')} role="group" aria-label={card.fooled.worse ? 'Easier to fool than before' : 'Tried against a stranger'}>
          <b>{card.fooled.worse ? 'Easier to Fool Than Before' : 'Tried Against a Stranger'}</b>
          {card.fooled.lines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          {card.fooled.notes.map((line, i) => (
            <p key={i} className={p('muted')}>
              {line}
            </p>
          ))}
        </div>
      ) : null}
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

/**
 * What the version before checked first and this one doesn't, worked out by the
 * language from both programs. One that can be a rule is one press from being
 * kept, for every agent, whatever their programs say.
 */
function Less({ checks, approvalId }: { checks: readonly string[]; approvalId: string | undefined }): JSX.Element {
  const actions = useActions();
  const [keep, setKeep] = useState<readonly AstacKeep[]>([]);
  const [kept, setKept] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!approvalId) return undefined;
    let on = true;
    /* Somebody who can't change the rules is still told what is gone. */
    void actions.transport.request('astacRules.keepable', { approvalId }).then((r) => on && setKeep(r.keep), () => undefined);
    return () => {
      on = false;
    };
  }, [actions, approvalId]);
  const set = async (k: AstacKeep, yes: boolean): Promise<void> => {
    setBusy(true);
    const ok = yes ? await actions.ask('astacRules.set', { code: k.code }) : await actions.ask('astacRules.remove', { name: k.name });
    setBusy(false);
    if (ok) setKept(yes ? [...kept, k.name] : kept.filter((n) => n !== k.name));
  };
  return (
    <div className={p('pbk-sum')} role="group" aria-label="It checks less than before">
      <b>It Checks Less Than Before</b>
      {checks.map((check, i) => {
        const k = keep.find((x) => x.check === check);
        const done = k && kept.includes(k.name);
        return (
          <div key={i} className="lob-less">
            <p>{check}</p>
            {k && done ? (
              <>
                <p role="status">
                  Now a rule: <b>{k.name}</b>
                </p>
                <p className={p('muted')}>In Settings, What Agents Can Do. You can take it away there</p>
                <Btn disabled={busy} onClick={() => void set(k, false)}>
                  Undo
                </Btn>
              </>
            ) : k ? (
              <>
                <Btn disabled={busy} onClick={() => void set(k, true)}>
                  Keep This Check as a Rule
                </Btn>
                <p className={p('muted')}>Then it holds for every agent here, whatever its program says: {k.name}</p>
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
