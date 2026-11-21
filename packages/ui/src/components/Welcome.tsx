import { useEffect, useRef, useState } from 'react';
import { BOT_TEMPLATES, TEAM_TEMPLATES, teamAgentNames } from '@harness/core';
import { LobMascot } from './avatars.js';
import { LobstackMark } from './LobstackMark.js';
import { topJobs } from '../lib/starterJobs.js';
import './welcome.css';

/**
 * The welcome: one full-screen step before the first agent, once, on a new
 * workspace only (lib/uiMode.ts decides; App shows it).
 *
 * 2026-11-04, UX 7, one agent, one click: "Make one agent" used to lead to a
 * second screen of jobs (with the same teams again as a card), and then the
 * agent asked what to call it. Now it is all here: the four teams, the six
 * everyday jobs and "See all". Picking a job makes its agent under the job's
 * own name and opens its conversation with a first task typed in the box
 * (FirstBot's `startJobAgent`), as a team opens with its starter question.
 * Renaming is a click on the name in the conversation header.
 *
 * 2026-11-02, install-to-first-answer: Lob and the paragraph about what
 * agents are sit at the top of the choice; there is no Next.
 *
 * Skip is always there: the welcome is never owed again and Home opens.
 * "See all" opens every written-up job. Nothing is created unless a team or a
 * job is picked.
 *
 * While a team or an agent is being made, nothing else on the welcome works --
 * not Skip, not Escape -- and a second pick is ignored: leaving and coming
 * back to the choice used to make a second team. If the welcome is gone by
 * the time a make fails (the new agents arriving close it), the failure is
 * handed to `onLostError` to say somewhere else.
 */

export interface WelcomeScreen {
  title: string;
  lead: string;
}

export const WELCOME_SCREEN: WelcomeScreen = {
  title: 'Meet your agents',
  lead: 'Agents are helpers that do real work for you: they read, write, look things up and use the apps you connect. They work on your computer, and they ask before anything is sent, changed or paid for. Start with a team, where the right agent answers, or with one agent for one job.',
};

export type StartTeam = (templateId: string) => Promise<{ ok: true } | { ok: false; message: string }>;
/** Make one agent for a starter job and open its conversation (FirstBot's `startJobAgent`). */
export type StartJob = (jobId: string) => Promise<{ ok: true } | { ok: false; message: string }>;

/** Lob, large, saying hello, with two teammates a step behind. */
function MeetPicture(): JSX.Element {
  return (
    <div className="welcome__pic welcome__pic--meet" aria-hidden="true">
      <LobMascot size={64} colour="teal" label="" className="welcome__mate welcome__mate--left" />
      <LobMascot size={112} colour="blue" label="" className="welcome__lob" />
      <LobMascot size={64} colour="violet" label="" className="welcome__mate welcome__mate--right" />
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
    onStartTeam?: StartTeam | StartJob;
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

/** Teams and jobs share one lock: `making` is `team:<id>` or `job:<id>`. */
function StartChoices({
  making,
  error,
  onPick,
  canStart,
  canJob,
  onBrowse,
}: {
  making: string | null;
  error: string | null;
  onPick: (key: string) => void;
  canStart: boolean;
  canJob: boolean;
  onBrowse: () => void;
}): JSX.Element {
  const locked = making !== null;
  return (
    <div className="welcome__start" aria-busy={locked ? true : undefined}>
      <section className="welcome__teams" aria-label="Start a team">
        <h2 className="welcome__group">Start a team</h2>
        <div className="welcome__grid">
          {TEAM_TEMPLATES.map((team) => (
            <button
              key={team.id}
              type="button"
              className={`welcome__team${making === `team:${team.id}` ? ' is-making' : ''}`}
              disabled={locked || !canStart}
              onClick={() => onPick(`team:${team.id}`)}
            >
              <span className="welcome__team-name">{team.name}</span>
              <span className="welcome__team-blurb">{making === `team:${team.id}` ? 'Setting up your team…' : team.blurb}</span>
              <span className="welcome__team-agents">{teamAgentNames(team).join(', ')}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="welcome__one" aria-label="Or one agent for one job">
        <h2 className="welcome__group">Or one agent for one job</h2>
        <div className="welcome__jobs">
          {topJobs().map((job) => (
            <button
              key={job.id}
              type="button"
              className={`welcome__job${making === `job:${job.id}` ? ' is-making' : ''}`}
              disabled={locked || !canJob}
              onClick={() => onPick(`job:${job.id}`)}
            >
              <span className="welcome__team-name">{job.ask}</span>
              <span className="welcome__team-blurb">{making === `job:${job.id}` ? 'Setting up your agent…' : job.blurb}</span>
            </button>
          ))}
        </div>
        <button type="button" className="btn btn--quiet welcome__all" onClick={onBrowse} disabled={locked}>
          See all {BOT_TEMPLATES.length} jobs
        </button>
      </section>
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
  onStartTeam,
  onStartJob,
  onBrowse,
  onLostError,
  initialMaking = null,
}: {
  /** Skipped: Home comes next. */
  onDone: () => void;
  /** Make a team from a template; on success App leaves the welcome for the team's home. */
  onStartTeam?: StartTeam;
  /** Make one agent for a job; on success App leaves the welcome for its conversation. */
  onStartJob?: StartJob;
  /** "See all": every written-up job (FirstBot's catalogue). */
  onBrowse?: () => void;
  /** A make that failed after the welcome had gone: said somewhere else (App's toasts). */
  onLostError?: (message: string) => void;
  /** `team:<id>` or `job:<id>` already being made (fixtures and tests; the welcome sets it itself on a pick). */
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
  const pick = (key: string): void => {
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    const start = kind === 'job' ? onStartJob : onStartTeam;
    void pickTeam(id, {
      busy,
      onStartTeam: start,
      setMaking: (m) => setMaking(m === null ? null : key),
      setError,
      mounted: () => mounted.current,
      lost: (message) => onLostError?.(kind === 'team' ? `Your team was not set up: ${message}` : message),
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
          the agents in the picture below are agents, not the company. */}
      <LobstackMark size={24} className="welcome__brand" />
      <div className="welcome__body welcome__body--start">
        <MeetPicture />
        <h1 className="welcome__title" id="welcome-title">
          {screen.title}
        </h1>
        <p className="welcome__lead">{screen.lead}</p>
        <StartChoices
          making={making}
          error={error}
          onPick={pick}
          canStart={!!onStartTeam}
          canJob={!!onStartJob}
          onBrowse={() => {
            if (!busy.current) (onBrowse ?? onDone)();
          }}
        />
      </div>
    </div>
  );
}
