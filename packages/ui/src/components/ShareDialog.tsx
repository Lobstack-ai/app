import { useEffect, useState } from 'react';
import type { SharedTeam } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { parseEmails, ROLE_WORD } from '../lib/sharing.js';
import { openUrl } from '../lib/openUrl.js';
import { Check, Spinner } from './Icon.js';
import { LobstackSignIn } from './LobstackSignIn.js';
import { SharedModal } from './SharedModal.js';

/**
 * "Share this workspace…": pick your Lobstack team, invite people by email.
 *
 * Said plainly before anything goes: what is shared (the bots, skills,
 * templates, knowledge page and routines) and what never leaves this computer
 * (sign-ins, conversations, what bots remember). Sharing needs Sign in with
 * Lobstack, and without it this says so and offers the sign-in.
 */
export function ShareDialogHost(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (!state.shareDialog) return null;
  return <ShareDialog onClose={() => actions.openShareDialog(false)} />;
}

type Teams = { step: 'loading' } | { step: 'problem'; message: string } | { step: 'ready'; teams: SharedTeam[] };

export function ShareDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const signedIn = state.sharing.signedIn;
  const [teams, setTeams] = useState<Teams>({ step: 'loading' });
  const [teamId, setTeamId] = useState<string | null>(null);
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void actions.sharedTeams().then((r) => {
      if (!live) return;
      if (!r.ok) setTeams({ step: 'problem', message: r.message });
      else {
        setTeams({ step: 'ready', teams: r.teams });
        const first = r.teams.find((t) => t.canShare);
        if (first) setTeamId(first.id);
      }
    });
    return () => {
      live = false;
    };
  }, [actions, signedIn]);

  const name = state.workspace?.name ?? 'this workspace';
  const parsed = parseEmails(invite);
  const team = teams.step === 'ready' ? teams.teams.find((t) => t.id === teamId) : undefined;

  async function share(): Promise<void> {
    if (!teamId) return;
    setBusy(true);
    setProblem(null);
    const r = await actions.startSharing(teamId, parsed.emails);
    setBusy(false);
    if (!r.ok) setProblem(r.message);
    else setDone(`${name} is shared with ${team?.name ?? 'your team'}.`);
  }

  const footer = done ? (
    <>
      <p className="shm__status" role="status">
        <Check size={13} /> {done}
      </p>
      <button type="button" className="btn btn--primary" onClick={onClose}>
        Done
      </button>
    </>
  ) : (
    <>
      <p className="shm__status shm__status--bad" role="alert">
        {problem ?? (parsed.bad.length > 0 ? `Not an email address: ${parsed.bad.join(', ')}` : '')}
      </p>
      <button type="button" className="btn btn--quiet" onClick={onClose} disabled={busy}>
        Cancel
      </button>
      <button
        type="button"
        className="btn btn--primary"
        disabled={!signedIn || !team?.canShare || busy || parsed.bad.length > 0}
        onClick={() => void share()}
      >
        {busy ? <Spinner size={14} /> : null}
        Share
      </button>
    </>
  );

  return (
    <SharedModal
      title="Share this workspace"
      labelId="share-title"
      lede={`Your team gets the same agents as ${name}, kept in step through lobstack.ai.`}
      onClose={onClose}
      footer={footer}
    >
      <div className="shd__cols">
        <div className="shd__col">
          <h3 className="shd__col-title">Shared with your team</h3>
          <ul className="shd__list">
            <li>Agents: their instructions, skills and approval setting</li>
            <li>Skills, templates and the knowledge page</li>
            <li>Routines, which arrive switched off on other computers</li>
          </ul>
        </div>
        <div className="shd__col">
          <h3 className="shd__col-title">Stays on this computer</h3>
          <ul className="shd__list">
            <li>Your sign-ins and connector tokens</li>
            <li>Conversations and what agents remember</li>
            <li>Approvals: they go to whoever runs the agent</li>
          </ul>
        </div>
      </div>

      {!signedIn ? (
        <div className="shd__signin">
          <p className="hint">Sharing needs Sign in with Lobstack, so lobstack.ai knows which team you are in.</p>
          <LobstackSignIn variant="compact" />
        </div>
      ) : teams.step === 'loading' ? (
        <p className="shd__waiting">
          <Spinner size={14} /> Finding your teams…
        </p>
      ) : teams.step === 'problem' ? (
        <p className="shd__problem" role="alert">
          {teams.message}
        </p>
      ) : teams.teams.length === 0 ? (
        <div className="shd__empty">
          <p className="hint">
            You are not in a Lobstack team yet. Make one on lobstack.ai, then come back and share with it.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => void openUrl('https://www.lobstack.ai/dashboard/settings').catch(() => undefined)}
          >
            Open lobstack.ai
          </button>
        </div>
      ) : (
        <>
          <fieldset className="shd__teams">
            <legend className="label">Your Lobstack team</legend>
            {teams.teams.map((t) => (
              <label key={t.id} className={`shd__team${t.canShare ? '' : ' is-off'}`}>
                <input
                  type="radio"
                  name="share-team"
                  value={t.id}
                  checked={teamId === t.id}
                  disabled={!t.canShare || busy || Boolean(done)}
                  onChange={() => setTeamId(t.id)}
                />
                <span className="shd__team-name">{t.name}</span>
                <span className="shd__team-role">
                  {t.canShare ? ROLE_WORD[t.role] : `${ROLE_WORD[t.role]} · only an owner or admin can share`}
                </span>
              </label>
            ))}
          </fieldset>
          <label className="stack">
            <span className="label">Invite by email (optional)</span>
            <input
              className="field"
              type="text"
              inputMode="email"
              value={invite}
              disabled={busy || Boolean(done)}
              placeholder="maaz@lobstack.ai, dana@lobstack.ai"
              onChange={(e) => setInvite(e.target.value)}
            />
            <span className="hint">
              They join {team?.name ?? 'the team'} as members and see this workspace under Shared with you.
            </span>
          </label>
        </>
      )}
    </SharedModal>
  );
}
