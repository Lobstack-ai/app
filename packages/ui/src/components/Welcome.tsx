import { useEffect, useState } from 'react';
import { TEAM_TEMPLATES, teamAgentNames } from '@harness/core';
import { LobMascot } from './avatars.js';
import './welcome.css';

/**
 * The welcome: two full-screen steps before the first agent, once, on a new
 * workspace only (lib/uiMode.ts decides; App shows it).
 *
 * 2026-11-01, around teams and Lob. First Lob says hello -- the mascot, large,
 * with two teammates behind it, because what the app gives you is a team --
 * and one paragraph says what agents are: they do real work on your computer
 * and ask before anything goes out. Then the one real choice: start a team
 * from one of the four templates (core/teams.ts, `team.create`), which lands
 * on that team's home with "Ask your team anything" focused, or make one agent
 * (the job picker, as before).
 *
 * Skip is always there, and Skip and "Make one agent" do the same thing: the
 * welcome is never owed again and the job picker opens. Nothing is created
 * unless a team is picked.
 */

export interface WelcomeScreen {
  id: string;
  title: string;
  lead: string;
}

export const WELCOME_SCREENS: readonly WelcomeScreen[] = [
  {
    id: 'meet',
    title: 'Meet your agents',
    lead: 'Agents are helpers that do real work for you: they read, write, look things up and use the apps you connect. They work on your computer, and they ask before anything is sent, changed or paid for.',
  },
  {
    id: 'start',
    title: 'How do you want to start?',
    lead: 'A team is a few agents who work together, with a lead who hands out the work. Ask it anything and the right one answers. Or start with one agent and add more later.',
  },
];

export type StartTeam = (templateId: string) => Promise<{ ok: true } | { ok: false; message: string }>;

/** Lob, large, saying hello, with two teammates a step behind. */
function MeetPicture(): JSX.Element {
  return (
    <div className="welcome__pic welcome__pic--meet" aria-hidden="true">
      <LobMascot size={84} colour="teal" label="" className="welcome__mate welcome__mate--left" />
      <LobMascot size={156} colour="blue" label="" className="welcome__lob" />
      <LobMascot size={84} colour="violet" label="" className="welcome__mate welcome__mate--right" />
    </div>
  );
}

function StartChoices({ onStartTeam, onOneAgent }: { onStartTeam?: StartTeam; onOneAgent: () => void }): JSX.Element {
  const [making, setMaking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = async (id: string): Promise<void> => {
    if (!onStartTeam || making) return;
    setMaking(id);
    setError(null);
    const r = await onStartTeam(id);
    // On success the welcome is gone (App), so there is nothing to reset.
    if (!r.ok) {
      setMaking(null);
      setError(r.message);
    }
  };

  return (
    <div className="welcome__start">
      <section className="welcome__teams" aria-label="Start a team" aria-busy={making ? true : undefined}>
        <h2 className="welcome__group">Start a team</h2>
        <div className="welcome__grid">
          {TEAM_TEMPLATES.map((team) => (
            <button
              key={team.id}
              type="button"
              className={`welcome__team${making === team.id ? ' is-making' : ''}`}
              disabled={making !== null || !onStartTeam}
              onClick={() => void start(team.id)}
            >
              <span className="welcome__team-name">{team.name}</span>
              <span className="welcome__team-blurb">{making === team.id ? 'Setting up your team…' : team.blurb}</span>
              <span className="welcome__team-agents">{teamAgentNames(team).join(', ')}</span>
            </button>
          ))}
        </div>
        {error ? (
          <p className="welcome__error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
      <section className="welcome__one" aria-label="Make one agent">
        <h2 className="welcome__group">Or one agent</h2>
        <button type="button" className="welcome__single" onClick={onOneAgent} disabled={making !== null}>
          <LobMascot size={48} colour="apricot" label="" />
          <span className="welcome__team-name">Make one agent</span>
          <span className="welcome__team-blurb">Pick one job it does for you. You can add it to a team later.</span>
        </button>
      </section>
    </div>
  );
}

export function Welcome({
  onDone,
  onStartTeam,
  initial = 0,
}: {
  /** Skipped, or "Make one agent": the job picker comes next. */
  onDone: () => void;
  /** Make a team from a template; on success App leaves the welcome for the team's home. */
  onStartTeam?: StartTeam;
  initial?: number;
}): JSX.Element {
  const [at, setAt] = useState(Math.min(Math.max(initial, 0), WELCOME_SCREENS.length - 1));
  const screen = WELCOME_SCREENS[at]!;
  const last = at === WELCOME_SCREENS.length - 1;
  const next = (): void => (last ? onDone() : setAt((n) => n + 1));
  const back = (): void => setAt((n) => Math.max(0, n - 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Nothing is focused on arrival (an autofocused Next showed the focus
      // ring before anyone touched the keyboard), so Enter on the bare screen
      // means Next -- on the first step only: the last one is a choice.
      const bare = !document.activeElement || document.activeElement === document.body;
      if (!last && (e.key === 'ArrowRight' || (e.key === 'Enter' && bare))) next();
      else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'Escape') onDone();
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  });

  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <button type="button" className="btn btn--quiet welcome__skip" onClick={onDone}>
        Skip
      </button>
      <div className={`welcome__body welcome__body--${screen.id}`} key={screen.id}>
        {screen.id === 'meet' ? <MeetPicture /> : null}
        <h1 className="welcome__title" id="welcome-title">
          {screen.title}
        </h1>
        <p className="welcome__lead">{screen.lead}</p>
        {screen.id === 'start' ? <StartChoices onStartTeam={onStartTeam} onOneAgent={onDone} /> : null}
      </div>
      <div className="welcome__foot">
        <ol className="welcome__dots" aria-label={`Step ${at + 1} of ${WELCOME_SCREENS.length}`}>
          {WELCOME_SCREENS.map((s, i) => (
            <li key={s.id} className={i === at ? 'is-on' : undefined} />
          ))}
        </ol>
        <div className="welcome__btns">
          {at > 0 ? (
            <button type="button" className="btn btn--tall" onClick={back}>
              Back
            </button>
          ) : null}
          {last ? null : (
            <button type="button" className="btn btn--primary btn--tall" onClick={next}>
              Next
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
