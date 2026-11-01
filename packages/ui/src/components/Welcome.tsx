import { useEffect, useRef, useState } from 'react';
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
 *
 * While a team is being made, nothing else on the welcome works -- not Skip,
 * not Back, not the keys -- and a second pick is ignored: leaving and coming
 * back to the choice used to make a second team. If the welcome is gone by
 * the time a make fails (the new agents arriving close it), the failure is
 * handed to `onLostError` to say somewhere else.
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

/**
 * One pick of a team, at most one at a time. Pulled out of the component so
 * the rules hold without a DOM: a pick while one is going is ignored, a
 * success leaves `making` set (the welcome is closing), and a failure resets
 * it -- or, when the welcome is already gone, goes to `lost`.
 */
export async function pickTeam(
  id: string,
  deps: {
    busy: { current: boolean };
    onStartTeam?: StartTeam;
    setMaking: (id: string | null) => void;
    setError: (message: string | null) => void;
    mounted: () => boolean;
    lost?: (message: string) => void;
  },
): Promise<void> {
  if (!deps.onStartTeam || deps.busy.current) return;
  deps.busy.current = true;
  deps.setMaking(id);
  deps.setError(null);
  const r = await deps.onStartTeam(id);
  // On success the welcome is gone (App), so there is nothing to reset.
  if (r.ok) return;
  deps.busy.current = false;
  if (!deps.mounted()) {
    deps.lost?.(r.message);
    return;
  }
  deps.setMaking(null);
  deps.setError(r.message);
}

function StartChoices({
  making,
  error,
  onPick,
  canStart,
  onOneAgent,
}: {
  making: string | null;
  error: string | null;
  onPick: (id: string) => void;
  canStart: boolean;
  onOneAgent: () => void;
}): JSX.Element {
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
              disabled={making !== null || !canStart}
              onClick={() => onPick(team.id)}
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
  onLostError,
  initial = 0,
  initialMaking = null,
}: {
  /** Skipped, or "Make one agent": the job picker comes next. */
  onDone: () => void;
  /** Make a team from a template; on success App leaves the welcome for the team's home. */
  onStartTeam?: StartTeam;
  /** A make that failed after the welcome had gone: said somewhere else (App's toasts). */
  onLostError?: (message: string) => void;
  initial?: number;
  /** A team already being made (fixtures and tests; the welcome sets it itself on a pick). */
  initialMaking?: string | null;
}): JSX.Element {
  const [at, setAt] = useState(Math.min(Math.max(initial, 0), WELCOME_SCREENS.length - 1));
  const [making, setMaking] = useState<string | null>(initialMaking);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(initialMaking !== null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const screen = WELCOME_SCREENS[at]!;
  const last = at === WELCOME_SCREENS.length - 1;
  const locked = making !== null;
  const done = (): void => {
    if (!busy.current) onDone();
  };
  const next = (): void => (last ? done() : setAt((n) => n + 1));
  const back = (): void => {
    if (!busy.current) setAt((n) => Math.max(0, n - 1));
  };
  const pick = (id: string): void =>
    void pickTeam(id, { busy, onStartTeam, setMaking, setError, mounted: () => mounted.current, lost: onLostError });

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (busy.current) return;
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
      <button type="button" className="btn btn--quiet welcome__skip" onClick={done} disabled={locked}>
        Skip
      </button>
      <div className={`welcome__body welcome__body--${screen.id}`} key={screen.id}>
        {screen.id === 'meet' ? <MeetPicture /> : null}
        <h1 className="welcome__title" id="welcome-title">
          {screen.title}
        </h1>
        <p className="welcome__lead">{screen.lead}</p>
        {screen.id === 'start' ? <StartChoices making={making} error={error} onPick={pick} canStart={!!onStartTeam} onOneAgent={done} /> : null}
      </div>
      <div className="welcome__foot">
        <ol className="welcome__dots" aria-label={`Step ${at + 1} of ${WELCOME_SCREENS.length}`}>
          {WELCOME_SCREENS.map((s, i) => (
            <li key={s.id} className={i === at ? 'is-on' : undefined} />
          ))}
        </ol>
        <div className="welcome__btns">
          {at > 0 ? (
            <button type="button" className="btn btn--tall" onClick={back} disabled={locked}>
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
