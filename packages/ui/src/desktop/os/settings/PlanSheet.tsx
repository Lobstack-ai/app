import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PLAN_SELLER, type ModelsView, type PayWay, type PlanId, type PlanProgress } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { copyText } from '../../../lib/clipboard.js';
import { showLoginPage, type LoginShowing } from '../../../lib/loginPage.js';
import { openUrl } from '../../../lib/openUrl.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { BrandTile } from '../../Brand.js';
import { changeModels, modelFor, modelOf, planOf, planWords, startPlan, type PlanWords } from '../../models.js';
import { G, p } from '../../p.js';
import { isDesktopShell } from '../../../lib/platform.js';
import { Btn, Toggle, stage } from '../../parts.js';

/**
 * Connecting a plan, in the design's four steps. Logging in happens on the
 * company's own page, shown here in the sheet (lib/loginPage.ts): nothing
 * typed there passes through Lobstack. Where the page can't be shown it opens
 * in the person's own browser, by itself.
 */

type Step = 'intro' | 'login' | 'key' | 'allow' | 'agents';
const NAMES = ['Before You Start', 'Log In', 'Allow', 'Choose Agents'] as const;
const AT: Record<Step, number> = { intro: 0, login: 1, key: 1, allow: 2, agents: 3 };
const CAPS = [10, 25, 50, 100] as const;
/** Long enough to say that it is still coming. */
const LATE_MS = 15_000;
/**
 * No page, no word and no download by now: something is wrong, and the person
 * is told. A company's program can take two minutes to start the first time on
 * a slower computer, and Try Again would only start it over, so it isn't
 * offered before the service itself has given up (runtime START_MS).
 */
const SLOW_MS = 170_000;

/** The later of two steps. One comes as news and one as the answer to pressing Continue, in either order. */
export const later = (was: PlanProgress | null, now: PlanProgress): PlanProgress => (was && was.plan === now.plan && was.n > now.n ? was : now);

/** Where the person last chose to log in: in LobstackOS, or in their own browser. */
const WHERE = 'lobstack.login.where';
const wantsTheirs = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(WHERE) === 'yours';
  } catch {
    return false;
  }
};
const keepWhere = (where: 'here' | 'yours'): void => {
  try {
    globalThis.localStorage?.setItem(WHERE, where);
  } catch {
    /* not kept: asked again next time */
  }
};

export function PlanSheet({ id, v, onConnected }: { id: PlanId; v: ModelsView; onConnected: (id: PlanId) => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const w = planWords(id);
  const credits = id === 'openrouter';
  const [step, setStep] = useState<Step>('intro');
  const [got, setGot] = useState<PlanProgress | null>(null);
  const [key, setKey] = useState('');
  const [cap, setCap] = useState<number>(25);
  const [keep, setKeep] = useState(true);
  const [agents, setAgents] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  /** Their own browser: they asked for it, or the page couldn't be shown here. */
  const [outside, setOutside] = useState(wantsTheirs);
  /** It has given a page at least once, so "checking" now means the answer, not the start. */
  const [paged, setPaged] = useState(false);
  const [slow, setSlow] = useState(false);
  const [late, setLate] = useState(false);
  const started = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const bots = state.bots.filter((b) => !b.archived);

  const close = (): void => {
    if (started.current && step !== 'agents') void actions.transport.request('plan.cancel', { plan: id }).catch(() => undefined);
    startPlan(null);
  };
  const latest = useRef(close);
  latest.current = close;

  useEffect(() => {
    const off = actions.transport.on('plan.step', (s) => {
      if (s.plan !== id) return;
      setGot((was) => later(was, s));
      if (s.state === 'ready') setStep((at) => (at === 'login' ? 'allow' : at));
    });
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      latest.current();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => {
      off();
      globalThis.removeEventListener('keydown', esc, true);
    };
  }, [actions, id]);
  useEffect(() => box.current?.querySelector<HTMLElement>(`.${p('lf-f')} .${p('white')}, input`)?.focus(), [step]);

  const login = async (): Promise<void> => {
    if (w.keyOnly) return setStep('key');
    setGot(null);
    setPaged(false);
    setOutside(wantsTheirs());
    setStep('login');
    started.current = true;
    try {
      const s = await actions.transport.request('plan.start', { plan: id });
      setGot((was) => later(was, s));
      if (s.state === 'ready') setStep('allow');
    } catch (err) {
      setGot({ plan: id, n: Number.MAX_SAFE_INTEGER, state: 'error', url: null, code: null, progress: null, message: err instanceof Error ? err.message : String(err), account: null, planName: null });
    }
  };
  const useKey = async (): Promise<void> => {
    setBusy(true);
    const ok = await changeModels(actions, 'plan.key', { plan: id, key: key.trim() });
    setBusy(false);
    setKey('');
    if (ok) setStep(credits ? 'allow' : 'agents');
  };
  const finish = async (): Promise<void> => {
    setBusy(true);
    const ok = await changeModels(actions, 'plan.finish', { plan: id, agents, ...(credits ? { capUsd: cap, keepPrivate: keep } : {}) });
    setBusy(false);
    if (!ok) return;
    const names = bots.filter((b) => agents.includes(b.id)).map((b) => b.name);
    const plan = credits ? `$${cap} a month` : (got?.planName ?? '');
    actions.store.toast('info', `${w.name}${plan ? ` ${plan}` : ''} is connected${names.length ? `. ${names.join(', ')} use${names.length === 1 ? 's' : ''} it now` : ''}`);
    startPlan(null);
    onConnected(id);
  };

  const url = step === 'login' && got?.state === 'waiting' && !got.needsKey ? got.url : null;
  const here = url !== null && !outside && isDesktopShell();
  /* Not shown here, so opened there: once for each page, never left for the person to find. */
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!url || here || opened.current === url) return;
    opened.current = url;
    void openUrl(url).catch(() => undefined);
  }, [url, here]);
  useEffect(() => {
    if (url) setPaged(true);
  }, [url]);
  /* Nothing yet, and nothing coming down either. */
  const idle = step === 'login' && !url && (got === null || got.state === 'checking' || got.state === 'waiting') && !got?.needsKey;
  useEffect(() => {
    setSlow(false);
    setLate(false);
    if (!idle) return undefined;
    const l = setTimeout(() => setLate(true), LATE_MS);
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(l);
      clearTimeout(t);
    };
  }, [idle, got?.n]);
  /* Its program isn't here and can't be fetched: a key does the same job. */
  useEffect(() => {
    if (step === 'login' && got?.needsKey && w.keysAt) setStep('key');
  }, [step, got, w]);

  const at = AT[step];
  const cancel = (
    <Btn kind="ghost" onClick={close}>
      Cancel
    </Btn>
  );
  let body: JSX.Element;
  let foot: JSX.Element;
  if (step === 'intro') {
    body = <Intro w={w} v={v} />;
    foot = (
      <>
        {w.keysAt && !w.keyOnly ? (
          <Btn kind="ghost" style={{ marginRight: 'auto' }} onClick={() => setStep('key')}>
            Use a Key Instead
          </Btn>
        ) : null}
        {cancel}
        <Btn kind="white" onClick={() => void login()}>
          Continue to {w.keyOnly ? w.keysAt : w.host}
        </Btn>
      </>
    );
  } else if (step === 'login') {
    body = here && got ? <Here key={url} w={w} url={url} code={got.code} onCant={() => setOutside(true)} /> : <LogIn w={w} got={got} credits={credits} paged={paged} slow={slow} late={late} onAgain={() => void login()} onPaste={async (text) => void (await actions.transport.request('plan.paste', { plan: id, text }))} />;
    foot = (
      <>
        {here ? (
          <Btn
            kind="ghost"
            style={{ marginRight: 'auto' }}
            onClick={() => {
              keepWhere('yours');
              setOutside(true);
            }}
          >
            Use My Own Browser
          </Btn>
        ) : url && isDesktopShell() ? (
          <Btn
            kind="ghost"
            style={{ marginRight: 'auto' }}
            onClick={() => {
              keepWhere('here');
              setOutside(false);
            }}
          >
            Log In Here Instead
          </Btn>
        ) : null}
        <Btn kind="ghost" onClick={() => setStep('intro')}>
          Back
        </Btn>
        {cancel}
      </>
    );
  } else if (step === 'key') {
    body = (
      <>
        <p className={p('muted')} style={{ margin: 0 }}>
          Make a key on{' '}
          <button type="button" className={p('link')} onClick={() => void openUrl(w.keysPage ?? `https://${w.keysAt}`)}>
            {w.keysAt}
          </button>{' '}
          and paste it here. {w.why && got === null ? w.why : `${w.by} bills you for what agents use`}
        </p>
        {got?.needsKey && got.message ? <small className={p('muted lf-note')}>{got.message}</small> : null}
        <label className={p('fld')}>
          <span>{w.by} key</span>
          <input type="password" value={key} autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && !busy && void useKey()} />
        </label>
        <small className={p('muted lf-note')}>Kept in this computer’s own password store. Agents use it without seeing it</small>
      </>
    );
    foot = (
      <>
        <Btn kind="ghost" onClick={() => setStep('intro')}>
          Back
        </Btn>
        <Btn kind="white" disabled={!key.trim() || busy} onClick={() => void useKey()}>
          {busy ? 'Checking' : 'Continue'}
        </Btn>
      </>
    );
  } else if (step === 'allow') {
    body = credits ? <Credits got={got} cap={cap} keep={keep} onCap={setCap} onKeep={setKeep} /> : <Allow w={w} got={got} left={planOf(v, id)?.used !== null && planOf(v, id)?.used !== undefined} />;
    foot = (
      <>
        <Btn kind="ghost" onClick={close}>
          {credits ? 'Cancel' : 'Don’t Allow'}
        </Btn>
        <Btn kind="white" onClick={() => setStep('agents')}>
          {credits ? 'Continue' : 'Allow'}
        </Btn>
      </>
    );
  } else {
    body = (
      <>
        <p className={p('muted')} style={{ margin: 0 }}>
          {bots.length ? `Pick the agents that should think with ${w.name}. You can change this later` : `You have no agents yet. New ones can use ${w.name} when you make them`}
        </p>
        <div className={p('lf-ags')}>
          {bots.map((b) => {
            const on = agents.includes(b.id);
            return (
              <button key={b.id} type="button" className={p('lf-ag', on && 'on')} aria-pressed={on} onClick={() => setAgents(on ? agents.filter((x) => x !== b.id) : [...agents, b.id])}>
                <BotSigil id={b.id} name={b.name} avatar={b.avatar} size={28} />
                <span className={p('two grow')}>
                  <span>{b.name}</span>
                  <small className={p('muted')}>{modelOf(v, modelFor(v, b.id)).name} now</small>
                </span>
                <i className={p('lf-ck')}>
                  <G i="check" s={12} w={2.4} />
                </i>
              </button>
            );
          })}
        </div>
      </>
    );
    foot = (
      <>
        <Btn kind="ghost" onClick={() => setStep('allow')}>
          Back
        </Btn>
        <Btn kind="white" disabled={busy} onClick={() => void finish()}>
          Finish
        </Btn>
      </>
    );
  }
  const flow = (
    <div className={`${p('pl-flow')}${here ? ' os-lfhere' : ''}`}>
      <div className={p('st-scrim')} onClick={close} />
      <div ref={box} className={p('st-sheet pl-sheet lf')} role="dialog" aria-modal="true" aria-label={`Connect ${w.name}`}>
        <div className={p('lf-h')}>
          <CompanyLogo id={w.brand} name={w.name} size={40} />
          <span className={p('two grow')}>
            <b>Connect {w.name}</b>
            <small className={p('muted')}>
              Step {at + 1} of 4 · {credits && step === 'allow' ? 'Set a Limit' : step === 'key' ? 'Paste a Key' : NAMES[at]}
            </small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={close}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('lf-prog')}>
          <i style={{ width: `${(at + 1) * 25}%` }} />
        </div>
        <div className={p('lf-b')}>{body}</div>
        <div className={p('lf-f')}>{foot}</div>
      </div>
    </div>
  );
  /* Over the whole window, its sidebar too. */
  const inner = here ? stage() : document.querySelector(`#win-settings .${p('inner')}`);
  return inner ? createPortal(flow, inner) : flow;
}

function Intro({ w, v }: { w: PlanWords; v: ModelsView }): JSX.Element {
  const credits = w.id === 'openrouter';
  const steps: ReadonlyArray<readonly [string, string]> = credits
    ? [
        ['Log in on openrouter.ai', `OpenRouter’s own page opens ${isDesktopShell() ? 'right here' : 'in your browser'}. What you type there goes to OpenRouter, not to Lobstack`],
        ['Set a monthly limit', 'OpenRouter isn’t a plan. You load credits there, and agents spend them. They stop at your limit'],
        ['Pick which agents use it', 'The others keep using what they use now'],
      ]
    : w.keyOnly
    ? [
        [`Make a key on ${w.keysAt}`, w.why ?? `${w.by} doesn’t let other apps use a ${w.name} plan, so this uses a key. ${w.by} bills you for what agents use`],
        ['Paste it here', 'It’s kept in this computer’s own password store. Agents use it without seeing it'],
        ['Pick which agents use it', 'The others keep using what they use now'],
      ]
    : [
        [`Log in on ${w.host}`, `${w.by}’s own page opens ${isDesktopShell() ? 'right here' : 'in your browser'}. What you type there goes to ${w.by}, not to Lobstack`],
        ['Allow Lobstack to use your plan', PLAN_SELLER[w.id] ? `Lobstack gets a key that can only ask ${w.name}’s models for answers. ${w.by} bills what goes past your plan` : 'Agents’ work goes to your plan through its maker’s own program. Lobstack can’t read your chats'],
        ['Pick which agents use it', 'The others keep using what they use now'],
      ];
  return (
    <>
      <div className={p('lf-steps')}>
        {steps.map(([t, s], i) => (
          <div key={t} className={p('lf-s')}>
            <span className={p('lf-n')}>{i + 1}</span>
            <span className={p('two')}>
              <b>{t}</b>
              <small className={p('muted')}>{s}</small>
            </span>
          </div>
        ))}
      </div>
      <p className={p('muted lf-note')}>
        {credits
          ? v.openrouterCount
            ? `One login for ${v.openrouterCount} models by every big maker`
            : 'One login for models by every big maker'
          : w.keyOnly
            ? 'You can take the key away any time, here or there'
            : `Lobstack finds out which ${w.name} plan you have after you log in. You don’t need to pick it`}
      </p>
    </>
  );
}

function LogIn({ w, got, credits, paged, slow, late, onAgain, onPaste }: { w: PlanWords; got: PlanProgress | null; credits: boolean; paged: boolean; slow: boolean; late: boolean; onAgain: () => void; onPaste: (text: string) => Promise<void> }): JSX.Element {
  const bad = got?.state === 'error' || got?.state === 'cancelled';
  const waiting = got?.state === 'installing' ? `Getting ${w.by}’s program${got.progress === null ? '' : ` · ${Math.round(got.progress * 100)}%`}` : got?.url ? `Waiting for you on ${w.host}` : paged && got?.state === 'checking' ? (credits ? 'Checking your credits' : 'Checking your plan') : `Getting ${w.by}’s page`;
  return (
    <div className={p('lf-win')}>
      <div className={p('lf-bar')}>
        <span className={p('lf-dots')}>
          <i />
          <i />
          <i />
        </span>
        <G i="lock" s={12} c="#7FB894" />
        <span className={p('mono')}>{w.host}</span>
        <span className={p('grow')} />
        <small className={p('muted')}>Your browser</small>
      </div>
      <div className={p('lf-page')}>
        <CompanyLogo id={w.brand} name={w.name} size={48} />
        <b>{w.by}’s log-in page</b>
        <small className={p('muted')}>{bad ? (got.message ?? 'That didn’t finish') : slow ? (got?.state === 'waiting' ? `If ${w.host} opened in your browser, log in there and this goes on by itself. If nothing opened, try again` : `${w.by}’s page hasn’t come. Try again${w.keysAt ? ', or go back and use a key' : ''}`) : got?.url ? `${w.host} opened in your browser. Log in there and come back. Lobstack can’t read or type on that page` : paged ? 'You’re logged in there. One more moment' : late ? `Still getting it. The first time can take a minute or two${got?.state === 'waiting' ? `. If ${w.host} opened in your browser, log in there` : ''}` : 'This takes a few seconds, and longer the first time'}</small>
        {got?.code && !bad ? (
          <>
            <Code code={got.code} />
            {w.id === 'openai' ? <small className={p('muted')}>Type this code there. If ChatGPT says codes are turned off, turn on device codes in its Security settings, then try again</small> : null}
          </>
        ) : null}
        {got?.paste && got.url && !bad ? <PasteBack key={got.url} w={w} what={got.paste} onPaste={onPaste} /> : null}
        {bad || slow ? (
          <Btn kind="white" onClick={onAgain}>
            Try Again
          </Btn>
        ) : (
          <span className={p('lf-wait')} role="status">
            <i className={p('pl-spin')} />
            {waiting}
          </span>
        )}
        {got?.url && got.state === 'waiting' ? (
          <button type="button" className={p('link')} onClick={() => void openUrl(got.url!)}>
            Open the Page Again
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** This app is on another computer than the browser, so the page's answer is carried here by hand. */
function PasteBack({ w, what, onPaste }: { w: PlanWords; what: 'code' | 'address'; onPaste: (text: string) => Promise<void> }): JSX.Element {
  const [text, setText] = useState('');
  const [at, setAt] = useState<'typing' | 'sending' | 'sent'>('typing');
  const [wrong, setWrong] = useState<string | null>(null);
  const send = async (): Promise<void> => {
    if (!text.trim() || at !== 'typing') return;
    setAt('sending');
    setWrong(null);
    try {
      await onPaste(text);
      setText('');
      setAt('sent');
    } catch (err) {
      setWrong(err instanceof Error ? err.message : String(err));
      setAt('typing');
    }
  };
  return (
    <form
      className="os-lfpaste"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label className={p('fld')}>
        <span>{what === 'code' ? `After you log in, ${w.by} shows a code. Paste it here` : 'After you log in, your browser says it can’t open a page on localhost. That’s expected. Copy that page’s address and paste it here'}</span>
        <input value={text} autoComplete="off" spellCheck={false} disabled={at !== 'typing'} aria-invalid={wrong !== null} onChange={(e) => setText(e.target.value)} />
      </label>
      {wrong ? <small role="alert">{wrong}</small> : null}
      <Btn kind="white" type="submit" disabled={!text.trim() || at !== 'typing'}>
        {at === 'typing' ? 'Continue' : 'Checking'}
      </Btn>
    </form>
  );
}

/** The company's page itself, in the frame. */
function Here({ w, url, code, onCant }: { w: PlanWords; url: string; code: string | null; onCant: () => void }): JSX.Element {
  const slot = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<LoginShowing | null>(null);
  const cant = useRef(onCant);
  cant.current = onCant;
  useEffect(() => {
    let page: { end: () => void } | null = null;
    let gone = false;
    let was = false;
    /* A frame later: the sheet has its size by then. */
    const t = setTimeout(() => {
      if (!slot.current) return;
      void showLoginPage(url, slot.current, (s) => {
        /* The page closed itself: the person can still finish in their own browser. */
        if (was && !s.open) return cant.current();
        was = s.open;
        setNow(s);
      }).then((got) => {
        if (gone) got?.end();
        else if (got) page = got;
        else cant.current();
      });
    }, 220);
    return () => {
      gone = true;
      clearTimeout(t);
      page?.end();
    };
  }, [url]);
  /* A page that has come back to the program on this computer has no company's name to show. */
  const back = now?.open === true && !now.secure && now.host !== null;
  return (
    <>
      {code ? (
        <div className="os-lfcode">
          <span className={p('grow')}>{w.by} asks for this code. Check that its page shows the same one, or type it there</span>
          <Code code={code} />
        </div>
      ) : null}
      <div className={p('lf-win')}>
        <div className={p('lf-bar')}>
          <span className={p('lf-dots')}>
            <i />
            <i />
            <i />
          </span>
          {now?.secure ? <G i="lock" s={12} c="#7FB894" /> : null}
          <span className={p('mono clip')}>{back ? 'This computer' : (now?.host ?? w.host)}</span>
          <span className={p('grow')} />
          <small className={p('muted')}>Private window</small>
        </div>
        <div ref={slot} className="os-lfslot" role="group" aria-label={`${w.by}’s log-in page`}>
          <i className={p('pl-spin')} />
        </div>
      </div>
    </>
  );
}

function Code({ code }: { code: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <span className="os-lfcopy">
      <b className={p('mono')}>{code}</b>
      <button type="button" className={p('link')} onClick={() => void copyText(code).then(() => setCopied(true))}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

function Found({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className={p('lf-found')}>
      <G i="check" s={16} w={2.2} c="#7FB894" />
      <span>{children}</span>
    </div>
  );
}

function Allow({ w, got, left }: { w: PlanWords; got: PlanProgress | null; left: boolean }): JSX.Element {
  const can = [`Send agents’ work to ${w.models}`, ...(left ? ['See how much of your plan is left'] : []), 'Stop when your plan runs out'];
  const cant = [`Read your chats on ${w.host}`, 'Change your plan or billing', 'See your password'];
  return (
    <>
      <Found>
        Found your{' '}
        <b>
          {w.name}
          {got?.planName ? ` ${got.planName}` : ''}
        </b>{' '}
        plan{got?.account ? ` · ${got.account}` : ''}
      </Found>
      <div className={p('lf-cols')}>
        <div>
          <small className={p('muted')}>Lobstack will be able to</small>
          {can.map((x) => (
            <div key={x} className={p('lf-li')}>
              <G i="check" s={14} w={2} c="#7FB894" />
              {x}
            </div>
          ))}
        </div>
        <div>
          <small className={p('muted')}>It can’t</small>
          {cant.map((x) => (
            <div key={x} className={p('lf-li')}>
              <G i="x" s={14} w={2} c="var(--t3)" />
              {x}
            </div>
          ))}
        </div>
      </div>
      <small className={p('muted lf-note')}>{w.by}’s own terms still apply to what agents send. You can log out here any time</small>
    </>
  );
}

function Credits({ got, cap, keep, onCap, onKeep }: { got: PlanProgress | null; cap: number; keep: boolean; onCap: (n: number) => void; onKeep: (on: boolean) => void }): JSX.Element {
  return (
    <>
      <Found>Logged in{got?.account ? ` as ${got.account}` : ' to OpenRouter'}</Found>
      <div className={p('or-row')}>
        <span className={p('two grow')}>
          <span>Monthly limit</span>
          <small className={p('muted')}>Agents stop here and ask you</small>
        </span>
        <span className={p('seg')}>
          {CAPS.map((n) => (
            <button key={n} type="button" className={p(cap === n && 'on')} aria-pressed={cap === n} onClick={() => onCap(n)}>
              ${n}
            </button>
          ))}
        </span>
      </div>
      <div className={p('or-row')}>
        <span className={p('two grow')}>
          <span>Only hosts that don’t keep your work</span>
          <small className={p('muted')}>Some models, mostly free ones, won’t be available</small>
        </span>
        <Toggle on={keep} label="Only hosts that don’t keep your work" onChange={onKeep} />
      </div>
      <small className={p('muted lf-note')}>Lobstack gets a key it can only spend with. It can’t add credits, see your cards or change your account. You can cancel the key on openrouter.ai any time</small>
    </>
  );
}

export const WAYS: Record<PayWay, readonly [string, string]> = {
  plans: ['Your plans', 'Nothing extra to pay'],
  credits: ['OpenRouter credits', 'Up to the monthly limit you set'],
  local: ['Models on this computer', 'Free, and works offline'],
  gateway: ['Lobstack', 'Provider price plus 50%, up to your monthly limit'],
};
