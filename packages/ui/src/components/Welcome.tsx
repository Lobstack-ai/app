import { useEffect, useState } from 'react';
import { Orb } from './Orb.js';
import { Check } from './Icon.js';
import { starterJob } from '../lib/starterJobs.js';
import './welcome.css';

/**
 * The welcome: three full-screen cards before the first agent, once, on a new
 * workspace only (lib/uiMode.ts decides; App shows it).
 *
 * One idea per screen, a picture, a title, two buttons -- the shape Brandon
 * liked in Grok Bot's first run. The words are ours: Lobstack's agents work
 * on YOUR computer (not one of their own), and they ask before they act.
 * The mascot is the orb; the "agents" in the second screen are orbs, not
 * characters.
 *
 * Skip is always there, and Skip and finishing do the same thing: the welcome
 * is never owed again. Nothing is created by any of it.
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
    lead: 'Agents are helpers that do real work for you: they read, write, look things up and use the apps you connect. They work on your computer, and you can see every step they take.',
  },
  {
    id: 'jobs',
    title: 'Give each one a job',
    lead: 'One agent, one job, in your words. Each one starts out knowing how to do it, and you can change anything about it later.',
  },
  {
    id: 'asks',
    title: 'They ask before they act',
    lead: 'Anything that sends, changes or spends waits for your yes. Reading and drafting don’t, and you can look back at everything an agent did.',
  },
];

/** The three example jobs on the second screen, from the same list the picker uses. */
const EXAMPLE_JOBS = ['sales-follow-up', 'support-inbox', 'research-company'];

function MeetPicture(): JSX.Element {
  return (
    <div className="welcome__pic welcome__pic--meet">
      <Orb size={132} state="working" seed={3} />
    </div>
  );
}

function JobsPicture(): JSX.Element {
  return (
    <div className="welcome__pic welcome__pic--jobs">
      {EXAMPLE_JOBS.map((id, i) => {
        const job = starterJob(id);
        return (
          <div key={id} className="welcome__agent">
            <Orb size={64} state="idle" seed={11 + i * 7} />
            <span className="welcome__job">{job?.ask ?? id}</span>
          </div>
        );
      })}
    </div>
  );
}

/** An approval card, drawn: not a real one, and nothing on it can be pressed. */
function AsksPicture(): JSX.Element {
  return (
    <div className="welcome__pic welcome__pic--asks" aria-hidden="true">
      <div className="welcome__card">
        <div className="welcome__card-head">
          <Orb size={16} state="waiting" seed={5} />
          <span className="welcome__card-title">Send the follow-up to Dana at Harlow Foods</span>
        </div>
        <dl className="welcome__card-fields">
          <div>
            <dt>To</dt>
            <dd>dana@harlowfoods.com</dd>
          </div>
          <div>
            <dt>Subject</dt>
            <dd>Thanks for today, and the pricing you asked for</dd>
          </div>
        </dl>
        <div className="welcome__card-acts">
          <span className="btn btn--primary">
            <Check /> Approve
          </span>
          <span className="welcome__card-gap" />
          <span className="btn">Deny</span>
        </div>
      </div>
    </div>
  );
}

const PICTURES: Record<string, () => JSX.Element> = {
  meet: MeetPicture,
  jobs: JobsPicture,
  asks: AsksPicture,
};

export function Welcome({ onDone, initial = 0 }: { onDone: () => void; initial?: number }): JSX.Element {
  const [at, setAt] = useState(Math.min(Math.max(initial, 0), WELCOME_SCREENS.length - 1));
  const screen = WELCOME_SCREENS[at]!;
  const last = at === WELCOME_SCREENS.length - 1;
  const Picture = PICTURES[screen.id]!;
  const next = (): void => (last ? onDone() : setAt((n) => n + 1));
  const back = (): void => setAt((n) => Math.max(0, n - 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Nothing is focused on arrival (an autofocused Next showed the focus
      // ring before anyone touched the keyboard), so Enter on the bare screen
      // means Next. A focused button handles its own Enter.
      const bare = !document.activeElement || document.activeElement === document.body;
      if (e.key === 'ArrowRight' || (e.key === 'Enter' && bare)) next();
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
      <div className="welcome__body" key={screen.id}>
        <Picture />
        <h1 className="welcome__title" id="welcome-title">
          {screen.title}
        </h1>
        <p className="welcome__lead">{screen.lead}</p>
      </div>
      <div className="welcome__foot">
        <ol className="welcome__dots" aria-label={`Screen ${at + 1} of ${WELCOME_SCREENS.length}`}>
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
          <button type="button" className="btn btn--primary btn--tall" onClick={next}>
            {last ? 'Get started' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
