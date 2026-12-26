import { useEffect, useRef, useState } from 'react';
import { templateAvatar } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { LobstackSignIn } from '../components/LobstackSignIn.js';
import { RuntimeList } from '../components/RuntimeList.js';
import { BotSigil } from '../components/Sigil.js';
import { WindowButtons } from '../components/TitleBar.js';
import { pickTeam, type StartJob } from '../components/Welcome.js';
import { topJobs } from '../lib/starterJobs.js';
import { zoomIn, zoomLevel, zoomReset } from '../lib/zoom.js';
import { readLock, useLock } from './machine.js';
import { MakePin } from './MakePin.js';
import { G, p } from './p.js';
import { Btn, Older } from './parts.js';
import { useChromeKind } from './shell/Bar.js';
import { lettersOf } from './shell/Launch.js';
import './prototype.css';
import './os.css';
import './inside.css';

/**
 * Setting up LobstackOS, in the design's own setup: the wallpaper and a
 * heading on one side, what to choose on the other.
 *
 * The design has twelve steps. These are the ones that do something here;
 * the computer already has its Wi-Fi and language, and is not asked again.
 */

type Step = 'hello' | 'acct' | 'secure' | 'models' | 'rules' | 'agent';
const STEPS: readonly Step[] = ['hello', 'acct', 'secure', 'models', 'rules', 'agent'];
const WORDS: Record<Exclude<Step, 'hello'>, readonly [title: string, line: string]> = {
  acct: ['Your account', 'Use the same agents on your phone and other computers'],
  secure: ['Lock it to you', 'A PIN for the lock screen, and to send money to someone'],
  models: ['How agents think', 'Use plans you already pay for, or your own key'],
  rules: ['Your rules for agents', 'The lines agents can’t cross without you'],
  agent: ['Pick your first agent', 'It asks before it changes anything, and you get a receipt for every job'],
};
/** Hello, as it is said. */
const HELLO: ReadonlyArray<readonly [word: string, lang: string]> = [
  ['Hello', 'en'],
  ['Hola', 'es'],
  ['Olá', 'pt'],
  ['Bonjour', 'fr'],
  ['Hallo', 'de'],
  ['你好', 'zh'],
  ['こんにちは', 'ja'],
  ['안녕하세요', 'ko'],
  ['नमस्ते', 'hi'],
];
/** What always asks, whatever an agent is allowed to do (core hardAsks.ts). */
const LOCKED = ['Sending email or messages as you', 'Paying someone new', 'Deleting files', 'Installing anything'];
/** How far along the wallpaper each step looks. */
const LOOK: Record<Step, string> = { hello: 'none', acct: 'scale(1.5) translate3d(7.6%, -1.8%, 0)', secure: 'scale(1.6) translate3d(5%, 1%, 0)', models: 'scale(1.4) translate3d(3%, 2%, 0)', rules: 'scale(1.5) translate3d(-3%, 4%, 0)', agent: 'scale(1.3) translate3d(-6%, 0, 0)' };

export function Setup({
  onDone,
  onStartJob,
  onTeams,
  onLostError,
  start = 'hello',
}: {
  /** Skipped at the last step: the desktop comes next. */
  onDone: () => void;
  onStartJob: StartJob;
  onTeams: () => void;
  onLostError: (message: string) => void;
  /** For tests. */
  start?: Step;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const chrome = useChromeKind();
  useEffect(() => void readLock(actions), [actions]);
  const [step, setStep] = useState<Step>(start);
  const [hello, setHello] = useState(0);
  const [ax, setAx] = useState(false);
  const [zoom, setZoom] = useState(zoomLevel);
  const [making, setMaking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const main = useRef<HTMLDivElement>(null);
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const at = STEPS.indexOf(step);
  const full = at === 0;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (step !== 'hello' || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setHello((n) => (n + 1) % HELLO.length), 1800);
    return () => clearInterval(t);
  }, [step]);
  useEffect(() => {
    main.current?.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [step]);

  const go = (by: number): void => setStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, at + by))]!);
  const pick = (id: string): void =>
    void pickTeam(id, { busy, onStartTeam: onStartJob, setMaking, setError, mounted: () => mounted.current, lost: onLostError });

  const wall = (
    <div className={p('ob-wall')} style={{ transform: LOOK[step] }} aria-hidden="true">
      <div className="os-wall" />
    </div>
  );
  const top = (
    <div className={p('ob-tr')}>
      <span className={p('row')}>
        <button type="button" className={p('ob-ax')} aria-label="Accessibility" aria-expanded={ax} onClick={() => setAx((v) => !v)}>
          <G i="acc" s={18} />
          <span>Accessibility</span>
        </button>
        {chrome === 'custom' ? <WindowButtons /> : null}
      </span>
      {ax ? (
        <div className={p('ob-axp')} role="dialog" aria-label="Accessibility">
          <button type="button" className={p(zoom > 1 && 'on')} aria-pressed={zoom > 1} onClick={() => void (zoom > 1 ? zoomReset() : zoomIn()).then(() => setZoom(zoomLevel()))}>
            Larger Text
          </button>
        </div>
      ) : null}
    </div>
  );

  let body: JSX.Element;
  if (step === 'hello') {
    const [word, lang] = HELLO[hello]!;
    body = (
      <>
        {wall}
        {top}
        <div className={p('ob-main in')} ref={main} tabIndex={-1}>
          <div className={p('ob-hello')}>
            <div className={p('ob-hi')} lang={lang} aria-hidden="true">
              {word}
            </div>
            <h1 className="sr-only">Hello</h1>
            <p>This is LobstackOS. Setting it up takes about two minutes</p>
            <button type="button" className={p('ob-go')} onClick={() => go(1)}>
              Get Started
            </button>
          </div>
        </div>
      </>
    );
  } else {
    const [title, line] = WORDS[step];
    body = (
      <>
        <div className={p('ob-art')}>
          {wall}
          <div className={p('ob-step num')}>
            <span>
              {at} of {STEPS.length - 1}
            </span>
            <i style={{ '--w': at / (STEPS.length - 1) } as React.CSSProperties} />
          </div>
          <div className={p('ob-h')}>
            <h1 id="ob-title">{title}</h1>
            <p>{line}</p>
          </div>
        </div>
        <div className={p('ob-side')}>
          {top}
          <div className={p('ob-main in')} key={step} ref={main} tabIndex={-1}>
            <div className={p('ob-body')}>
              {step === 'acct' ? (
                <div className={p('ob-form')}>
                  <div className={p('row g12')}>
                    <span className={`${p('ob-av')} os-you`} aria-hidden="true">
                      {account ? lettersOf(account.name || account.email || '?') : <G i="user" s={28} />}
                    </span>
                    <span className={p('two grow')}>
                      <b>{account ? account.name || account.email : 'You’re not logged in'}</b>
                      <small className={p('muted')}>{account ? 'Logged in to Lobstack' : 'You can also use LobstackOS on this computer only'}</small>
                    </span>
                  </div>
                  <Older className="ob-old">
                    <LobstackSignIn />
                  </Older>
                </div>
              ) : null}
              {step === 'secure' ? <MakePin onMade={() => go(1)} /> : null}
              {step === 'models' ? (
                <Older className="os-settings ob-old">
                  <RuntimeList plans />
                </Older>
              ) : null}
              {step === 'rules' ? (
                <>
                  <div className={p('ob-rules')}>
                    {LOCKED.map((name) => (
                      <div key={name} className={p('ob-prow')}>
                        <span className={p('grow')}>
                          <b>{name}</b>
                          <small>Always asks</small>
                        </span>
                        <span className={p('ob-lock')}>
                          <G d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" s={13} />
                          Locked
                        </span>
                      </div>
                    ))}
                  </div>
                  <small className={p('ob-note')}>An agent or an app can’t turn these off. What each agent may spend is on its own page</small>
                </>
              ) : null}
              {step === 'agent' ? (
                <>
                  <div className={p('ob-plans')} role="group" aria-label="Jobs for your first agent" aria-busy={making !== null || undefined}>
                    {topJobs().map((job) => (
                      <button key={job.id} type="button" className={p('ob-plan', making === job.id && 'on')} disabled={making !== null} onClick={() => pick(job.id)}>
                        <BotSigil id={job.templateId} name={job.ask} size={36} avatar={templateAvatar(job.templateId)} />
                        <span className={p('grow')}>
                          <b>{job.ask}</b>
                          <small>{making === job.id ? 'Setting up your agent…' : job.blurb}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                  <button type="button" className={p('ob-link')} disabled={making !== null} onClick={onTeams}>
                    Or set up a whole team
                  </button>
                  {error ? (
                    <p className={p('ob-warn')} role="alert">
                      {error}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
          <div className={p('ob-foot')}>
            <Btn kind="ghost" disabled={making !== null} onClick={() => go(-1)}>
              Back
            </Btn>
            <span className={p('grow')} />
            {step === 'agent' ? (
              <Btn disabled={making !== null} onClick={onDone}>
                Skip
              </Btn>
            ) : (
              <Btn kind="white" onClick={() => go(1)}>
                {step === 'acct' && !account ? 'This Computer Only' : step === 'secure' && !lock?.hasPin ? 'Without a PIN' : 'Continue'}
              </Btn>
            )}
          </div>
        </div>
      </>
    );
  }
  return (
    <div className="lobos">
      <div className={p('stage')}>
        <div id="oobe" className={p(full && 'full')} data-step={step} role="dialog" aria-modal="true" aria-label="Set up LobstackOS">
          {body}
        </div>
      </div>
    </div>
  );
}
