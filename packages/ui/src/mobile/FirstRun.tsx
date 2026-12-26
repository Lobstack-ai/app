import { useEffect, useRef, useState, type ReactNode } from 'react';
import { pickTeam, type StartJob } from '../components/Welcome.js';
import { topJobs } from '../lib/starterJobs.js';
import { Btn } from './parts.js';
import { Ic, m } from './m.js';

/**
 * The first run at phone size, on the design's own first screens: hello, then
 * one thing to choose. The design's other steps pair a phone with a computer;
 * they arrive with syncing and are not acted out here.
 */

function Frame({ step, onBack, children }: { step: string; onBack?: () => void; children: ReactNode }): JSX.Element {
  return (
    <div id="m-mo" data-step={step} role="main" aria-label="Set up Lobstack">
      {onBack ? (
        <div className={m('mo-bar')}>
          <button type="button" className={m('mo-bk')} aria-label="Back" onClick={onBack}>
            <Ic i="back" s={22} />
          </button>
        </div>
      ) : null}
      <div className={m('mo-in')}>{children}</div>
    </div>
  );
}

function Hello({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Frame step="hi">
      <div className={m('mo-hi')}>
        <span className={m('mo-mark')} />
        <h1>Lobstack</h1>
        <p>
          Your computers do the work.
          <br />
          Your phone is where you say yes
        </p>
      </div>
      <div className={m('mo-foot')}>{children}</div>
    </Frame>
  );
}

/** The paired phone with no account on it yet. Until syncing ships, each button opens the sample account. */
export function PhoneLogIn({ onIn, start = 'hello' }: { onIn: () => void; start?: 'hello' | 'new' | 'have' }): JSX.Element {
  const [at, setAt] = useState(start);
  if (at === 'hello') {
    return (
      <Hello>
        <Btn kind="white" onClick={() => setAt('new')}>
          Get Started
        </Btn>
        <Btn onClick={() => setAt('have')}>I Already Have an Account</Btn>
      </Hello>
    );
  }
  return (
    <Frame step="acct" onBack={() => setAt('hello')}>
      <div className={m('mo-top')}>
        <h2>{at === 'have' ? 'Log In' : 'Log In or Make an Account'}</h2>
        <p>Use the same account as your computer, so the phone can find it</p>
      </div>
      <div className={m('mo-col')}>
        <Btn kind="mo-sso" onClick={onIn}>
          <AppleMark />
          Continue with Apple
        </Btn>
        <Btn kind="white" onClick={onIn}>
          {at === 'have' ? 'Log In' : 'Create an Account'}
        </Btn>
      </div>
      <p className={m('mo-fine')}>Lobstack never sees your Apple password</p>
    </Frame>
  );
}

const AppleMark = (): JSX.Element => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9s-1.9-.9-3.1-.8c-1.6 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3.1.7 2-1.1 2.8-2.3c.9-1.3 1.2-2.5 1.3-2.6 0 0-2.5-1-2.5-3.8zM14.1 5.8c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2.1-.5 2.7-1.3z" />
  </svg>
);

/** A new workspace in a window the size of a phone: hello, then your first agent. */
export function FirstRun({ onDone, onStartJob, onTeams, onLostError, start = 'hello' }: { onDone: () => void; onStartJob: StartJob; onTeams: () => void; onLostError: (message: string) => void; start?: 'hello' | 'agent' }): JSX.Element {
  const [at, setAt] = useState(start);
  const [making, setMaking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const locked = making !== null;
  const pick = (id: string): void => void pickTeam(id, { busy, onStartTeam: onStartJob, setMaking, setError, mounted: () => mounted.current, lost: onLostError });
  return (
    <div className="mob">
      <div className={m('scr')}>
        {at === 'hello' ? (
          <Hello>
            <Btn kind="white" onClick={() => setAt('agent')}>
              Get Started
            </Btn>
          </Hello>
        ) : (
          <Frame step="agent" onBack={() => !locked && setAt('hello')}>
            <div className={m('mo-top')}>
              <h2>Pick Your First Agent</h2>
              <p>It asks before it changes anything, and you get a receipt for every job</p>
            </div>
            <div className={m('mo-list')} role="group" aria-label="Jobs for your first agent">
              {topJobs().map((job) => (
                <button key={job.id} type="button" className={`${m('mo-row')} mob-wide`} disabled={locked} onClick={() => pick(job.id)}>
                  <span className={m('grow')}>
                    <b>{job.ask}</b>
                    <small>{making === job.id ? 'Setting up your agent…' : job.blurb}</small>
                  </span>
                  <Ic i="chev" s={18} />
                </button>
              ))}
            </div>
            {error ? (
              <p className={m('mo-fine')} role="alert">
                {error}
              </p>
            ) : null}
            <div className={m('mo-foot')}>
              <Btn disabled={locked} onClick={onTeams}>
                Set Up a Whole Team
              </Btn>
              <Btn kind="mo-link" disabled={locked} onClick={onDone}>
                Not Now
              </Btn>
            </div>
          </Frame>
        )}
      </div>
    </div>
  );
}
