import { useState } from 'react';
import type { PackSuggestion, SharedConflict } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { sharedAgo } from '../lib/sharing.js';
import { Alert, Spinner } from './Icon.js';
import { SharedModal } from './SharedModal.js';

/**
 * What a teammate changed that did not apply here, and what two people
 * changed at once.
 *
 * A change that would make a bot on this computer ask less, reach more, spend
 * more or switch on arrives as a suggestion: "Maaz set Coder to Never ask.
 * [Apply here] [Keep asking]". Ignoring it changes nothing. A change that
 * met a newer version is a conflict, settled in the dialog: keep theirs, keep
 * mine, or keep both.
 */
export function SharedBanner(): JSX.Element | null {
  const state = useAppState();
  const [open, setOpen] = useState<string | null>(null);
  const { suggestions, conflicts } = state.sharing;
  if (!state.sharing.shared || (suggestions.length === 0 && conflicts.length === 0)) return null;
  const shown = suggestions.slice(0, 3);
  const more = suggestions.length - shown.length;
  const conflict = conflicts.find((c) => c.itemId === open) ?? null;

  return (
    <>
      <section className="shb" aria-label="Changes from your team">
        {conflicts.map((c) => (
          <div key={c.itemId} className="shb__row shb__row--conflict">
            <Alert size={14} />
            <span className="shb__text">
              {c.message} <span className="shb__quiet">Your change to {c.name} has not been sent.</span>
            </span>
            <button type="button" className="btn btn--sm" onClick={() => setOpen(c.itemId)}>
              Choose…
            </button>
          </div>
        ))}
        {shown.map((s) => (
          <SuggestionRow key={s.id} s={s} />
        ))}
        {more > 0 ? (
          <p className="shb__more">
            {more === 1 ? '1 more change' : `${more} more changes`} waiting in Settings › Sharing.
          </p>
        ) : null}
      </section>
      {conflict ? <ConflictDialog conflict={conflict} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function SuggestionRow({ s }: { s: PackSuggestion }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState<'apply' | 'keep' | null>(null);
  const answer = async (accept: boolean): Promise<void> => {
    setBusy(accept ? 'apply' : 'keep');
    await actions.answerSuggestion(s.id, accept);
    setBusy(null);
  };
  return (
    <div className="shb__row">
      <span className="shb__text">{s.message}</span>
      <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => void answer(true)}>
        {busy === 'apply' ? <Spinner size={12} /> : null}
        {s.applyLabel}
      </button>
      <button type="button" className="btn btn--sm btn--quiet" disabled={busy !== null} onClick={() => void answer(false)}>
        {busy === 'keep' ? <Spinner size={12} /> : null}
        {s.keepLabel}
      </button>
    </div>
  );
}

/** Settles one conflict. Nothing on this computer changes until a choice is made. */
export function ConflictDialog({ conflict, onClose }: { conflict: SharedConflict; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState<'theirs' | 'mine' | 'both' | null>(null);
  const who = conflict.editedBy ?? 'A teammate';
  const choose = async (choice: 'theirs' | 'mine' | 'both'): Promise<void> => {
    setBusy(choice);
    const ok = await actions.resolveConflict(conflict.itemId, choice);
    setBusy(null);
    if (ok) onClose();
  };
  return (
    <SharedModal
      title={`${conflict.name} was changed in two places`}
      labelId="conflict-title"
      lede={conflict.message}
      onClose={onClose}
      width="narrow"
      footer={
        <>
          <button type="button" className="btn btn--quiet" onClick={onClose} disabled={busy !== null}>
            Decide later
          </button>
        </>
      }
    >
      <div className="shc">
        <ChoiceButton
          title="Keep theirs"
          body={
            conflict.deleted
              ? `${who} deleted ${conflict.name}. It goes from this computer too.`
              : `Use ${who}’s version here. Your change is dropped.`
          }
          busy={busy === 'theirs'}
          disabled={busy !== null}
          onClick={() => void choose('theirs')}
        />
        <ChoiceButton
          title="Keep mine"
          body={
            conflict.deleted
              ? `Bring ${conflict.name} back for everyone, with your change.`
              : `Send your change on top of ${who}’s. Fields you did not touch keep ${who}’s version.`
          }
          busy={busy === 'mine'}
          disabled={busy !== null}
          onClick={() => void choose('mine')}
        />
        {conflict.canKeepBoth ? (
          <ChoiceButton
            title="Keep both"
            body={`Yours becomes “${conflict.name} (mine)”, shared as a new ${conflict.kind}. Theirs stays as ${conflict.name}.`}
            busy={busy === 'both'}
            disabled={busy !== null}
            onClick={() => void choose('both')}
          />
        ) : null}
      </div>
      <p className="hint shc__when">
        {who}’s version is from {sharedAgo(conflict.editedAt) || 'a moment ago'}. Yours was changed on this computer and has
        not been sent.
      </p>
    </SharedModal>
  );
}

function ChoiceButton({
  title,
  body,
  busy,
  disabled,
  onClick,
}: {
  title: string;
  body: string;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <button type="button" className="shc__choice" disabled={disabled} onClick={onClick}>
      <span className="shc__choice-title">
        {busy ? <Spinner size={12} /> : null}
        {title}
      </span>
      <span className="shc__choice-body">{body}</span>
    </button>
  );
}
