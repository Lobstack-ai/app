import { useCallback, useEffect, useState } from 'react';
import type { FeedbackEvent, Id, MemoryItem, TasteProposal } from '@harness/core';
import { useActions } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { Check, Cross, Spinner } from './Icon.js';
import './taste.css';

/*
 * Taste (E7): what a bot -- or the person, across bots -- has been noticed
 * preferring, and what has been kept.
 *
 * A proposal is a suggestion with its evidence ("from 4 of your edits"), and
 * nothing happens to it until the person keeps it (as it is, or reworded) or
 * dismisses it. A kept preference is a pinned memory of kind taste, read
 * before every piece of work; forgetting it here forgets it everywhere.
 */

const SOURCE_WORD: Partial<Record<FeedbackEvent['kind'], string>> = {
  edit: 'edit',
  correction: 'correction',
  deny_reason: 'reason you gave',
  thumb_down: 'thumbs down',
  thumb_up: 'thumbs up',
  reject: 'discarded job',
  accept: 'accepted job',
  reroute: 'rerouted message',
};

/** A memory line as words: no bullet, no pin marker. */
export const plain = (text: string): string => text.replace(/^\s*[-*+]\s+/, '').replace(/^\[pin\]\s*/i, '').trim();

function evidenceLine(p: TasteProposal, events: Map<Id, FeedbackEvent>): string {
  const kinds = new Map<string, number>();
  for (const id of p.evidence) {
    const k = events.get(id)?.kind;
    const w = k ? (SOURCE_WORD[k] ?? k) : 'event';
    kinds.set(w, (kinds.get(w) ?? 0) + 1);
  }
  const parts = [...kinds].map(([w, n]) => `${n} ${w}${n === 1 ? '' : w.endsWith('s') ? '' : 's'}`);
  return `Noticed from ${parts.join(' and ')}${p.source === 'model' ? ', by the light model' : ''}`;
}

export function useTaste(botId: Id | null): {
  proposals: TasteProposal[];
  kept: MemoryItem[];
  events: Map<Id, FeedbackEvent>;
  reload: () => void;
  loaded: boolean;
} {
  const actions = useActions();
  const [data, setData] = useState<{ proposals: TasteProposal[]; kept: MemoryItem[]; events: FeedbackEvent[] } | null>(null);
  const reload = useCallback(() => {
    void actions.ask('taste.list', botId ? { botId } : {}).then((d) => d && setData(d));
  }, [actions, botId]);
  useEffect(() => {
    reload();
    const off1 = actions.listen('taste.updated', reload);
    const off2 = actions.listen('memory.changed', reload);
    return () => {
      off1();
      off2();
    };
  }, [actions, reload]);
  return {
    proposals: data?.proposals.filter((p) => p.status === 'proposed') ?? [],
    kept: data?.kept ?? [],
    events: new Map((data?.events ?? []).map((e) => [e.id, e])),
    reload,
    loaded: data !== null,
  };
}

export function TasteProposals({ botId, limit, compact = false }: { botId: Id | null; limit?: number; compact?: boolean }): JSX.Element | null {
  const actions = useActions();
  const taste = useTaste(botId);
  const [editing, setEditing] = useState<{ id: Id; text: string } | null>(null);
  const [busy, setBusy] = useState<Id | null>(null);
  const shown = limit ? taste.proposals.slice(0, limit) : taste.proposals;
  if (shown.length === 0) return null;
  const act = (id: Id, fn: () => Promise<unknown>): void => {
    setBusy(id);
    void fn().finally(() => {
      setBusy(null);
      setEditing(null);
      taste.reload();
    });
  };
  return (
    <ul className={`taste__list${compact ? ' is-compact' : ''}`} aria-label="Suggested preferences">
      {shown.map((p) => (
        <li key={p.id} className="taste__item is-proposed">
          {editing?.id === p.id ? (
            <input
              className="field taste__edit"
              value={editing.text}
              autoFocus
              aria-label="Reword this preference"
              onChange={(e) => setEditing({ id: p.id, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && editing.text.trim()) act(p.id, () => actions.ask('taste.keep', { proposalId: p.id, text: editing.text }));
                if (e.key === 'Escape') setEditing(null);
              }}
            />
          ) : (
            <span className="taste__text">{p.text}</span>
          )}
          <span className="taste__why">{evidenceLine(p, taste.events)}</span>
          <span className="taste__actions">
            {busy === p.id ? <Spinner /> : null}
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={busy !== null}
              onClick={() => act(p.id, () => actions.ask('taste.keep', { proposalId: p.id, ...(editing?.id === p.id ? { text: editing.text } : {}) }))}
            >
              <Check size={11} /> Keep
            </button>
            {editing?.id === p.id ? null : (
              <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => setEditing({ id: p.id, text: p.text })}>
                Reword
              </button>
            )}
            <button type="button" className="btn btn--sm btn--quiet" disabled={busy !== null} onClick={() => act(p.id, () => actions.ask('taste.dismiss', { proposalId: p.id }))}>
              Dismiss
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The whole panel: suggestions, then what is kept, and a way to look now. */
export function TastePanel({ botId, who }: { botId: Id | null; who: string }): JSX.Element {
  const actions = useActions();
  const taste = useTaste(botId);
  const [looking, setLooking] = useState(false);
  const [looked, setLooked] = useState<number | null>(null);
  return (
    <div className="taste">
      <TasteProposals botId={botId} />
      {taste.kept.length > 0 ? (
        <ul className="taste__list" aria-label="Kept preferences">
          {taste.kept.map((m) => (
            <li key={m.id} className="taste__item">
              <span className="taste__text">{plain(m.text)}</span>
              <span className="taste__why">Kept {formatRelative(m.createdAt)}</span>
              <span className="taste__actions">
                <button
                  type="button"
                  className="btn btn--sm btn--quiet"
                  aria-label={`Forget: ${plain(m.text)}`}
                  onClick={() => void actions.ask('memory.forget', { id: m.id }).then(() => taste.reload())}
                >
                  <Cross size={11} /> Forget
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {taste.loaded && taste.kept.length === 0 && taste.proposals.length === 0 ? (
        <p className="hint">
          Nothing yet. When you edit what {who} makes, give a thumbs down with a reason, or correct a reply, the patterns
          show up here as suggestions. Nothing is kept until you keep it.
        </p>
      ) : null}
      <div className="taste__foot">
        <button
          type="button"
          className="btn btn--sm"
          disabled={looking}
          onClick={() => {
            setLooking(true);
            void actions
              .ask('taste.learn', botId ? { botId } : {})
              .then((got) => setLooked(got?.length ?? 0))
              .finally(() => {
                setLooking(false);
                taste.reload();
              });
          }}
        >
          {looking ? <Spinner /> : null}
          Look for Patterns Now
        </button>
        {looked !== null ? <span className="hint">{looked === 0 ? 'Nothing new.' : `${looked} new suggestion${looked === 1 ? '' : 's'}.`}</span> : null}
      </div>
    </div>
  );
}
