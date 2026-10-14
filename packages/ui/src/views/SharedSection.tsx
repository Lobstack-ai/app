import { useCallback, useEffect, useState } from 'react';
import type { SharedAvailable, SharedMembers } from '@harness/core';
import { isSharedAdmin } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { ROLE_MEANS, ROLE_WORD, sharingStatus } from '../lib/sharing.js';
import { Alert, Check, Refresh, Spinner } from '../components/Icon.js';
import { LobstackSignIn } from '../components/LobstackSignIn.js';
import { Select } from '../components/Select.js';
import '../components/sharedui.css';

/**
 * Settings › Sharing, the top half: this workspace and your Lobstack team.
 *
 * Not shared: what sharing does, the Share button, and "Shared with you".
 * Shared: whether it is in step, what needs doing here (Readiness), the
 * members and their roles, invites, and Leave or Stop sharing -- both of which
 * leave everyone with a copy on their own computer.
 */
export function SharedSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const view = state.sharing;

  if (!view.signedIn && !view.shared) {
    return (
      <section className="sect">
        <h3 className="sect__title">Share with your team</h3>
        <p className="hint pack__lede">
          Share this workspace with your Lobstack team and everyone gets the same agents, skills and routines, kept in
          step. Each person connects their own accounts, and conversations stay on each computer. Sharing needs Sign in
          with Lobstack.
        </p>
        <LobstackSignIn variant="compact" />
      </section>
    );
  }

  if (!view.shared) {
    return (
      <section className="sect">
        <h3 className="sect__title">Share with your team</h3>
        <p className="hint pack__lede">
          Your team gets the same agents, skills, templates, knowledge page and routines, kept in step through
          lobstack.ai. Sign-ins, conversations and what agents remember stay on this computer.
        </p>
        <div className="pack__actions">
          <button type="button" className="btn btn--primary" onClick={() => actions.openShareDialog(true)}>
            Share this workspace…
          </button>
        </div>
        <SharedWithYou />
      </section>
    );
  }

  return <SharedDetails />;
}

/** "Shared with you: Lobstack Eng [Add]". Asked for when shown, never in the background. */
export function SharedWithYou({ compact = false, onAdded }: { compact?: boolean; onAdded?: () => void }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [list, setList] = useState<SharedAvailable[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const signedIn = state.sharing.signedIn;

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void actions.sharedAvailable().then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, [actions, signedIn]);

  if (!signedIn || !list || list.length === 0) return null;

  const add = async (w: SharedAvailable): Promise<void> => {
    setBusy(w.id);
    const ok = await actions.addShared(w.id, w.name);
    setBusy(null);
    if (ok) onAdded?.();
  };

  return (
    <div className={`shy${compact ? ' shy--compact' : ''}`}>
      <h4 className="shy__title">Shared with you</h4>
      <ul className="shy__list">
        {list.map((w) => (
          <li key={w.id} className="shy__row">
            <span className="shy__what">
              <span className="shy__name">{w.name}</span>
              <span className="shy__meta">
                {compact
                  ? `${w.team.name} · ${w.items === 1 ? '1 item' : `${w.items} items`}`
                  : `${w.team.name} · shared by ${w.createdBy} · ${w.items === 1 ? '1 item' : `${w.items} items`}`}
              </span>
            </span>
            <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => void add(w)}>
              {busy === w.id ? <Spinner size={12} /> : null}
              Add
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const YOU_ARE = { owner: 'you are the owner', admin: 'you are an admin', member: 'you are a member', viewer: 'you are a viewer' } as const;

function SharedDetails(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const view = state.sharing;
  const shared = view.shared!;
  const admin = isSharedAdmin(shared.role);
  const [members, setMembers] = useState<SharedMembers | null>(null);
  const [membersProblem, setMembersProblem] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [confirm, setConfirm] = useState<'leave' | 'stop' | null>(null);
  const [ending, setEnding] = useState(false);

  const loadMembers = useCallback(async () => {
    const r = await actions.sharedMembers();
    if (r.ok) {
      setMembers(r.members);
      setMembersProblem(null);
    } else setMembersProblem(r.message);
  }, [actions]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const end = async (): Promise<void> => {
    setEnding(true);
    if (confirm === 'stop') await actions.stopSharing();
    else await actions.leaveShared();
    setEnding(false);
    setConfirm(null);
  };

  return (
    <>
      <section className="sect">
        <h3 className="sect__title">Shared with {shared.team.name}</h3>
        <div className="shs__status">
          <span className={`shs__dot${shared.problem ? ' is-bad' : shared.waiting > 0 ? ' is-waiting' : ''}`} aria-hidden="true" />
          <span className="shs__line">
            <strong>{shared.name}</strong> · {YOU_ARE[shared.role]} · {sharingStatus(view)}
          </span>
          <button
            type="button"
            className="btn btn--sm btn--quiet"
            disabled={syncing}
            onClick={() => {
              setSyncing(true);
              void actions.syncShared().finally(() => setSyncing(false));
            }}
          >
            {syncing ? <Spinner size={12} /> : <Refresh size={12} />}
            Check now
          </button>
        </div>
        <p className="hint">
          You {ROLE_MEANS[shared.role]}. A teammate’s change can never make an agent on this computer ask you less: it
          arrives as a suggestion.
        </p>

        {view.needs.length > 0 ? (
          <div className="pack__group">
            <h4 className="pack__group-title">Before these agents can work here</h4>
            <ul className="pack__needs">
              {view.needs.map((line) => (
                <li key={line} className="pack__need">
                  <Alert size={14} />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {view.suggestions.length > 0 ? (
          <div className="pack__group">
            <h4 className="pack__group-title">Your call</h4>
            <ul className="pack__choices">
              {view.suggestions.map((s) => (
                <li key={s.id} className="pack__choice">
                  <span className="pack__choice-text">{s.message}</span>
                  <span className="shs__answers">
                    <button type="button" className="btn btn--sm" onClick={() => void actions.answerSuggestion(s.id, true)}>
                      {s.applyLabel}
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm btn--quiet"
                      onClick={() => void actions.answerSuggestion(s.id, false)}
                    >
                      {s.keepLabel}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="sect">
        <h3 className="sect__title">People</h3>
        {membersProblem ? (
          <p className="pack__problem" role="alert">
            {membersProblem}
          </p>
        ) : !members ? (
          <p className="shd__waiting">
            <Spinner size={14} /> Asking lobstack.ai…
          </p>
        ) : (
          <>
            <ul className="shs__people">
              {members.members.map((m) => (
                <li key={`${m.name}-${m.email ?? ''}`} className="shs__person">
                  <span className="shs__avatar" aria-hidden="true">
                    {Array.from(m.name)[0]?.toUpperCase() ?? '?'}
                  </span>
                  <span className="shs__who">
                    <span className="shs__name">
                      {m.name}
                      {m.you ? <span className="shs__you"> (you)</span> : null}
                    </span>
                    {m.email ? <span className="shs__email">{m.email}</span> : null}
                  </span>
                  <span className="shs__role">{ROLE_WORD[m.role]}</span>
                </li>
              ))}
              {members.invites.map((i) => (
                <li key={`invite-${i.email}`} className="shs__person is-invited">
                  <span className="shs__avatar" aria-hidden="true">
                    @
                  </span>
                  <span className="shs__who">
                    <span className="shs__name">{i.email}</span>
                    <span className="shs__email">Invited, not joined yet</span>
                  </span>
                  <span className="shs__role">{ROLE_WORD[i.role as keyof typeof ROLE_WORD] ?? i.role}</span>
                </li>
              ))}
            </ul>
            <p className="hint">Roles are changed on lobstack.ai, in your team’s settings.</p>
            {members.canInvite ? <InviteForm onInvited={() => void loadMembers()} /> : null}
          </>
        )}
      </section>

      <section className="sect">
        <h3 className="sect__title">{admin ? 'Leave or stop sharing' : 'Leave'}</h3>
        <p className="hint">
          Either way, everyone keeps a copy of these agents on their own computer. Leave stops this computer receiving
          changes.{admin ? ' Stop sharing ends it for everyone.' : ''}
        </p>
        {confirm ? (
          <div className="shs__confirm" role="alertdialog" aria-label="Confirm">
            <span>
              {confirm === 'stop'
                ? `Stop sharing ${shared.name} with ${shared.team.name}? Nobody gets changes after this.`
                : `Leave ${shared.name}? This computer keeps its copy and stops getting changes.`}
            </span>
            <button type="button" className="btn btn--quiet btn--sm" disabled={ending} onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn--danger-solid btn--sm" disabled={ending} onClick={() => void end()}>
              {ending ? <Spinner size={12} /> : null}
              {confirm === 'stop' ? 'Stop sharing' : 'Leave'}
            </button>
          </div>
        ) : (
          <div className="pack__actions">
            <button type="button" className="btn btn--danger" onClick={() => setConfirm('leave')}>
              Leave
            </button>
            {admin ? (
              <button type="button" className="btn btn--danger" onClick={() => setConfirm('stop')}>
                Stop sharing
              </button>
            ) : null}
          </div>
        )}
      </section>
    </>
  );
}

function InviteForm({ onInvited }: { onInvited: () => void }): JSX.Element {
  const actions = useActions();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'member' | 'admin' | 'viewer'>('member');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async (): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const r = await actions.inviteToShared(email.trim(), role);
    setBusy(false);
    if (r.ok) {
      setSaid({
        ok: true,
        text: r.emailDelivered ? `Invited ${email.trim()}.` : `Invited ${email.trim()}. The email did not go; send them the link from lobstack.ai.`,
      });
      setEmail('');
      onInvited();
    } else setSaid({ ok: false, text: r.message });
  };

  return (
    <form
      className="shs__invite"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim()) void send();
      }}
    >
      <label className="stack shs__invite-email">
        <span className="label">Invite by email</span>
        <input
          className="field"
          type="email"
          value={email}
          placeholder="dana@lobstack.ai"
          disabled={busy}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <div className="stack shs__invite-role">
        <span className="label">As</span>
        <Select
          value={role}
          ariaLabel="Role"
          onChange={(v) => setRole(v)}
          options={[
            { value: 'member', label: 'Member', note: 'changes agents' },
            { value: 'viewer', label: 'Viewer', note: 'receives only' },
            { value: 'admin', label: 'Admin', note: 'invites and deletes' },
          ]}
        />
      </div>
      <button type="submit" className="btn" disabled={busy || !email.trim()}>
        {busy ? <Spinner size={12} /> : null}
        Invite
      </button>
      {said ? (
        <span className={said.ok ? 'saved' : 'pack__problem'} role="status">
          {said.ok ? <Check size={12} /> : null}
          {said.text}
        </span>
      ) : null}
    </form>
  );
}
