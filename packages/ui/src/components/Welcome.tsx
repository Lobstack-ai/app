import { useEffect, useRef, useState } from 'react';
import { LobMascot } from './avatars.js';
import { LobstackMark } from './LobstackMark.js';
import { topJobs } from '../lib/starterJobs.js';
import './welcome.css';

/**
 * The welcome: one full-screen step before the first agent, once, on a new
 * workspace only (lib/uiMode.ts decides; App shows it).
 *
 * 2026-12-15, approved design ("First run"): one question -- what should
 * your first agent do? -- six jobs, and "Or set up a whole team", which opens
 * the team setup that already exists. It replaced four team cards, eight jobs
 * and a paragraph about what agents are: a new person should see an approval
 * and a receipt within a minute, and every choice on a first screen is a
 * moment before that. Picking a job makes its agent from the job's template
 * under the job's own name and opens its conversation with the first task
 * typed in the box (FirstBot's `startJobAgent`). Renaming is a click on the
 * name in the conversation header.
 *
 * Skip is always there: the welcome is never owed again and Home opens.
 * Nothing is created unless a job is picked.
 *
 * While an agent is being made, nothing else on the welcome works -- not
 * Skip, not Escape -- and a second pick is ignored. If the welcome is gone by
 * the time a make fails (the new agent arriving closes it), the failure is
 * handed to `onLostError` to say somewhere else.
 */

export interface WelcomeScreen {
  title: string;
  lead: string;
}

export const WELCOME_SCREEN: WelcomeScreen = {
  title: 'What should your first agent do?',
  lead: 'Pick one. It asks before it changes anything, and you get a receipt for every job.',
};

export type StartTeam = (templateId: string) => Promise<{ ok: true } | { ok: false; message: string }>;
/** Make one agent for a starter job and open its conversation (FirstBot's `startJobAgent`). */
export type StartJob = (jobId: string) => Promise<{ ok: true } | { ok: false; message: string }>;

/**
 * One pick of a job, at most one at a time. Pulled out of the component so
 * the rules hold without a DOM: a pick while one is going is ignored, a
 * success leaves `making` set (the welcome is closing), and a failure resets
 * it -- or, when the welcome is already gone, goes to `lost`.
 */
export async function pickTeam(
  id: string,
  deps: {
    busy: { current: boolean };
    onStartTeam?: StartJob;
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

/** The six jobs and the way to a whole team. `making` is the job being made. */
function StartChoices({
  making,
  error,
  onPick,
  canJob,
  onTeams,
}: {
  making: string | null;
  error: string | null;
  onPick: (jobId: string) => void;
  canJob: boolean;
  onTeams: () => void;
}): JSX.Element {
  const locked = making !== null;
  return (
    <div className="welcome__start" aria-busy={locked ? true : undefined}>
      <div className="welcome__jobs" role="group" aria-label="Jobs for your first agent">
        {topJobs().map((job) => (
          <button
            key={job.id}
            type="button"
            className={`welcome__job${making === job.id ? ' is-making' : ''}`}
            disabled={locked || !canJob}
            onClick={() => onPick(job.id)}
          >
            <span className="welcome__job-name">{job.ask}</span>
            <span className="welcome__job-blurb">{making === job.id ? 'Setting up your agent…' : job.blurb}</span>
          </button>
        ))}
      </div>
      <button type="button" className="welcome__teams" onClick={onTeams} disabled={locked}>
        Or set up a whole team →
      </button>
      {error ? (
        <p className="welcome__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Welcome({
  onDone,
  onStartJob,
  onTeams,
  onLostError,
  initialMaking = null,
}: {
  /** Skipped: Home comes next. */
  onDone: () => void;
  /** Make one agent for a job; on success App leaves the welcome for its conversation. */
  onStartJob?: StartJob;
  /** "Or set up a whole team": the team setup (views/NewChannel.tsx). */
  onTeams?: () => void;
  /** A make that failed after the welcome had gone: said somewhere else (App's toasts). */
  onLostError?: (message: string) => void;
  /** A job id already being made (fixtures and tests; the welcome sets it itself on a pick). */
  initialMaking?: string | null;
}): JSX.Element {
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
  const screen = WELCOME_SCREEN;
  const locked = making !== null;
  const done = (): void => {
    if (!busy.current) onDone();
  };
  const pick = (jobId: string): void => {
    void pickTeam(jobId, {
      busy,
      onStartTeam: onStartJob,
      setMaking,
      setError,
      mounted: () => mounted.current,
      lost: (message) => onLostError?.(message),
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!busy.current && e.key === 'Escape') onDone();
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  });

  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <button type="button" className="btn btn--quiet welcome__skip" onClick={done} disabled={locked}>
        Skip
      </button>
      {/* The brand, top left as on every first-run screen (Phase 4, item 1):
          the agent in the picture below is an agent, not the company. */}
      <LobstackMark size={24} className="welcome__brand" />
      <div className="welcome__body welcome__body--start">
        <LobMascot size={72} state="working" label="" className="welcome__lob" />
        <div>
          <h1 className="welcome__title" id="welcome-title">
            {screen.title}
          </h1>
          <p className="welcome__lead">{screen.lead}</p>
        </div>
        <StartChoices
          making={making}
          error={error}
          onPick={pick}
          canJob={!!onStartJob}
          onTeams={() => {
            if (!busy.current) (onTeams ?? onDone)();
          }}
        />
      </div>
    </div>
  );
}
