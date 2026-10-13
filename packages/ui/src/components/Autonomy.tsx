import { useCallback, useEffect, useState } from 'react';
import { isLiveGrant, type AutonomyGrant, type Id, type MethodResults } from '@harness/core';
import { useActions } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { Confirm } from './Menu.js';
import './autonomy.css';
import { CodeText } from './CodeText.js';

/**
 * "Does without asking" (bots that learn, step 4): the calls a bot earned
 * the right to make without asking, and that a person kept. Each one is an
 * exact call -- this command, this file, this message -- never a kind of
 * thing. Revoke takes one back at once; so does any no, correction or
 * failure on it, by itself.
 */

type List = MethodResults['autonomy.list'];

const REASON: Record<NonNullable<AutonomyGrant['revokedReason']>, string> = {
  denied: 'you said no to it',
  corrected: 'you corrected it',
  failed: 'it failed',
  expired: 'the 7-day trial ended',
  undone: 'you undid it',
  revoked: 'you took it back',
};

export function useAutonomy(botId: Id): { list: List | null; reload: () => void } {
  const actions = useActions();
  const [list, setList] = useState<List | null>(null);
  const reload = useCallback(() => {
    void actions.ask('autonomy.list', { botId }).then((r) => r && setList(r));
  }, [actions, botId]);
  useEffect(() => {
    reload();
    return actions.listen('autonomy.updated', (p) => {
      if (p.botId === botId) reload();
    });
  }, [actions, botId, reload]);
  return { list, reload };
}

export function BotAutonomy({ botId, who }: { botId: Id; who: string }): JSX.Element | null {
  const actions = useActions();
  const { list, reload } = useAutonomy(botId);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  if (!list) return null;
  const revoke = (id: string): void => {
    setWorking(true);
    void actions.ask('autonomy.revoke', { grantId: id }).finally(() => {
      setWorking(false);
      setConfirming(null);
      reload();
    });
  };
  return <AutonomyView list={list} who={who} confirming={confirming} working={working} onAsk={setConfirming} onRevoke={revoke} />;
}

/** The list itself, from data: what `BotAutonomy` draws, and what tests render. */
export function AutonomyView({
  list,
  who,
  confirming = null,
  working = false,
  onAsk = () => undefined,
  onRevoke = () => undefined,
  now = Date.now(),
}: {
  list: List;
  who: string;
  confirming?: string | null;
  working?: boolean;
  onAsk?: (id: string | null) => void;
  onRevoke?: (id: string) => void;
  now?: number;
}): JSX.Element {
  return (
    <section className="earned" aria-label="Does without asking">
      <h4 className="earned__title">Does without asking</h4>
      {list.live.length === 0 ? (
        <p className="hint">
          Nothing yet. When {who} has asked for the same thing enough times and you said yes every time, it offers to
          stop asking. You decide.
        </p>
      ) : (
        <ul className="earned__list">
          {list.live.map((g) => (
            <li key={g.id} className="earned__item">
              <div className="earned__what">
                <span className="earned__label"><CodeText text={g.label} /></span>
                <span className="earned__meta">
                  Earned {formatRelative(g.grantedAt)} · used {g.uses} {g.uses === 1 ? 'time' : 'times'}
                  {g.expiresAt && isLiveGrant(g, now) ? ` · trial, ends ${formatRelative(g.expiresAt)}` : ''}
                </span>
                {g.attendedOnly ? (
                  <span className="chip earned__tag" title="Commands run without asking only while you are here, never on a schedule.">
                    only while you’re here
                  </span>
                ) : null}
              </div>
              {confirming === g.id ? (
                <Confirm
                  tone="plain"
                  text={`${who} will ask again before it does this.`}
                  confirmLabel="Revoke"
                  working={working}
                  onConfirm={() => onRevoke(g.id)}
                  onCancel={() => onAsk(null)}
                />
              ) : (
                <button type="button" className="btn btn--sm btn--quiet" onClick={() => onAsk(g.id)}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.history.length > 0 ? (
        <details className="earned__history">
          <summary>History</summary>
          <ul className="earned__list">
            {list.history.map((g) => (
              <li key={g.id} className="earned__item earned__item--past">
                <div className="earned__what">
                  <span className="earned__label"><CodeText text={g.label} /></span>
                  <span className="earned__meta">
                    Asks again since {formatRelative(g.revokedAt ?? g.expiresAt ?? g.grantedAt)}
                    {g.revokedReason ? `, because ${REASON[g.revokedReason]}` : g.expiresAt ? `, because ${REASON.expired}` : ''}
                    {` · used ${g.uses} ${g.uses === 1 ? 'time' : 'times'}`}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
