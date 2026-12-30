import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DAY_LIMIT_USD, type LocalOffer, type SetupState, type SharedAvailable } from '@harness/core';
import { useActions, useAppState, type Actions } from '../../state/app.js';
import { WindowButtons } from '../../components/TitleBar.js';
import { openUrl } from '../../lib/openUrl.js';
import { FROM, fromSaid, localDo, moveDo, useLocalOffer, useMove } from '../bring.js';
import { openSystemSettings, readLock, readMachine, setLock, useLock, useMachine } from '../machine.js';
import { CompanyLogo } from '../CompanyLogo.js';
import { changeModels, PLANS, planOf, startPlan, useConnecting, useModels } from '../models.js';
import { Face, paint, useMe } from '../os/settings/me.js';
import { PlanSheet } from '../os/settings/PlanSheet.js';
import { errorText } from '../os/settings/rows.js';
import { G, p } from '../p.js';
import { Btn, Pick, stage, Toggle } from '../parts.js';
import { easePrefs, mePrefs, regionPrefs } from '../prefs.js';
import { useChromeKind } from '../shell/Bar.js';
import { Ease, sayAloud } from '../shell/Ease.js';
import { TellHost } from '../shell/Tell.js';
import { setupAgain, useSetupAgain } from '../setupAgain.js';
import { smaller } from '../wallpaper.js';
import { Wallpaper } from '../Wall.js';
import { BrandTile } from '../Brand.js';
import { setupKept } from './kept.js';
import { addPicks, finishApps, offers, type Offer } from './picks.js';
import { PinPad } from './Pin.js';
import { cityOf, HELLOS, LANGS, ownRegion, REGIONS } from './places.js';
import { canGo, FULL, SKIPS, stepsFor, wordCount, WORDS, type AccountWay, type Mode, type StepId, type Who } from './plan.js';
import { Letters, Scene } from './Scene.js';
import { Opt, Tick } from './bits.js';
import { Joining, useNets } from './Nets.js';
import { WordsStep } from './Words.js';
import '../setup.css';

/**
 * First setup, in the design's steps. Each answer is kept when you leave its
 * step, so going back, stopping or running it again never loses anything.
 */

const HEAD: Partial<Record<StepId, readonly [title: string, line: string]>> = {
  lang: ['Choose your language', 'Dates and money follow this. Agents answer in it too'],
  net: ['Get online', 'Pick a network. LobstackOS works offline too'],
  who: ['Who is this computer for?', 'Your answer changes the next steps'],
  acct: ['Make your account', 'Your agents, files and receipts belong to this login'],
  code: ['Finish in your browser', ''],
  restore: ['We found your things', 'Pick what to bring to this computer'],
  secure: ['Make a PIN', 'You’ll use it to log in and to approve payments'],
  words: ['Write down your recovery words', `These ${WORDS} words get you back in if you forget your PIN, and open your backups on any computer. Lobstack can’t see or reset them`],
  priv: ['Your privacy', 'Everything starts off except keeping things on this computer'],
  models: ['How agents think', 'Use the model on this computer, plans you already pay for, or both'],
  move: ['Bring your things', 'From the computer you had. Nothing is removed from it'],
  store: ['Pick a few to start', 'From the Store. Nothing is added without your yes, and this is your yes'],
  rules: ['Your rules for agents', 'The lines agents can’t cross without you'],
  people: ['Who else uses it?', 'Each person gets their own login. They make their own PIN'],
  forgot: ['Get back in', `Type your ${WORDS} recovery words, then make a new PIN`],
};
/** What always asks, whatever an agent is allowed to do (core hardAsks.ts). */
const LOCKED: ReadonlyArray<readonly [string, string]> = [
  ['Sending email or messages as you', 'Always asks'],
  ['Paying someone new', 'Always asks, with your PIN or face'],
  ['Deleting files', 'Always asks'],
  ['Installing anything', 'Always asks'],
];
const BIG = 2_000;
const BAG = 'M4 8h16v12H4zM9 8V5h6v3M4 13h16';
const CHIP = 'M6 7h12v10H6zM9 3v4M15 3v4M9 17v4M15 17v4';
const LOCK = 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z';
const first = (name: string): string => name.trim().split(/\s+/)[0] ?? '';
const gb = (n: number): string => `${(n / 1e9).toFixed(1)} GB`;

/** Run over from Settings or Help, on top of the desktop. */
export function SetupAgain(): JSX.Element | null {
  const on = useSetupAgain();
  return on ? createPortal(<Setup mode="again" onQuit={() => setupAgain(false)} onDone={() => setupAgain(false)} />, stage()) : null;
}
/** A computer with no agents yet: setup is the whole window. */
export function FirstSetup({ onDone }: { onDone: () => void }): JSX.Element | null {
  const actions = useActions();
  const [mode, setMode] = useState<Mode | null>(null);
  const over = useRef(onDone);
  over.current = onDone;
  useEffect(() => {
    let here = true;
    void actions.transport.request('setup.state', {}).then(
      /* Done before, though this window has forgotten: never twice. */
      (s) => here && (s.done ? over.current() : setMode(s.before ? 'person' : 'new')),
      () => here && setMode('new'),
    );
    return () => {
      here = false;
    };
  }, [actions]);
  return (
    <div className="lobos">
      <div className={p('stage')}>
        {mode ? <Setup mode={mode} onQuit={onDone} onDone={onDone} /> : null}
        <Ease />
        <TellHost showsApproval={() => false} />
      </div>
    </div>
  );
}

export function Setup({ mode, onDone, onQuit, start = 0, onOpen }: { mode: Mode; onDone: () => void; onQuit: () => void; /** For tests. */ start?: number; /** Forgot: open the lock with the new PIN. */ onOpen?: (pin: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const machine = useMachine();
  const chrome = useChromeKind();
  const ease = easePrefs.use();
  const region = regionPrefs.use();
  const told = setupKept.use();
  const me = mePrefs.use();
  const user = useMe();
  const view = useModels();
  const connecting = useConnecting();
  const offer = useLocalOffer();
  const move = useMove();
  const again = mode === 'again';

  const [at, setAt] = useState(start);
  const [hello, setHello] = useState(0);
  const [ax, setAx] = useState(false);
  const [out, setOut] = useState(false);
  const [here, setHere] = useState<SetupState | null>(null);
  const [offline, setOffline] = useState(false);
  const [way, setWay] = useState<AccountWay>('new');
  const [asked, setAsked] = useState(false);
  /** Logging in with this company, on lobstack.ai's own page. */
  const [via, setVia] = useState<string | null>(null);
  const [name, setName] = useState(me.name);
  const [email, setEmail] = useState('');
  const [color, setColor] = useState(me.name || again ? me.color : 0);
  const [photo, setPhoto] = useState(me.photo);
  const [photoSaid, setPhotoSaid] = useState<string | null>(null);
  const [found, setFound] = useState<SharedAvailable[]>([]);
  const [leave, setLeave] = useState<ReadonlySet<string>>(new Set());
  const pin = useRef<string | null>(null);
  const [pinSet, setPinSet] = useState(false);
  const [redo, setRedo] = useState<'now' | 'first' | null>(null);
  const [face, setFace] = useState<0 | 1 | 2>(0);
  const [faceSaid, setFaceSaid] = useState<string | null>(null);
  const [known, setKnown] = useState(false);
  const [typed, setTyped] = useState('');
  const [typedSaid, setTypedSaid] = useState<string | null>(null);
  const [noUsage, setNoUsage] = useState(false);
  const [share, setShare] = useState(false);
  const [moveFrom, setMoveFrom] = useState<'' | 'win' | 'mac' | 'los'>('');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [lastPick, setLastPick] = useState<string | null>(null);
  const [limit, setLimit] = useState<{ now: number; to: number }>({ now: DAY_LIMIT_USD, to: DAY_LIMIT_USD });
  const [limitPin, setLimitPin] = useState('');
  const [limitSaid, setLimitSaid] = useState<string | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  const shownCode = useRef('');
  const nets = useNets();

  const account = state.account?.status === 'ready' ? state.account.account : null;
  const loggedIn = account !== null || state.provider?.lobstack.hasKey === true;
  const phase = state.engineSignIn;
  if (phase.kind === 'waiting') shownCode.current = phase.code;
  useEffect(() => {
    if (phase.kind === 'connected') void actions.refreshAccount();
  }, [phase.kind, actions]);
  const online = !offline && (machine?.wifi ? machine.wifi.ssid !== null || globalThis.navigator?.onLine !== false : globalThis.navigator?.onLine !== false);
  const [lang, setLang] = useState(told.speak);
  const place = region.region || ownRegion();
  const facts = { online, who: told.who, way, asked: asked || !loggedIn, found: found.length };
  const steps = stepsFor(mode, facts);
  const i = Math.min(at, steps.length - 1);
  const step = steps[i]!;
  const full = FULL.has(step);
  const counted = steps.filter((x) => !FULL.has(x));
  const nth = counted.indexOf(step);

  /* ---- what is true now ---- */
  const loadPeople = useCallback(() => void actions.transport.request('machine.people', {}).then((r) => setOthers(r.people.map((x) => x.name)), () => undefined), [actions]);
  useEffect(() => {
    void readLock(actions);
    void readMachine(actions);
    if (mode === 'forgot') return;
    const t = actions.transport;
    void t.request('setup.state', {}).then((s) => {
      setHere(s);
      if (again && s.hasWords) setKnown(true);
    }, () => undefined);
    void t.request('money.spending', {}).then((m) => setLimit({ now: m.limitUsd, to: m.limitUsd }), () => undefined);
    void t.request('nexShare.get', {}).then((n) => setShare(n.on), () => undefined);
    void actions.refreshCatalog();
    loadPeople();
  }, [actions, mode, again, loadPeople]);
  useEffect(() => {
    if (lock?.hasPin && mode !== 'forgot') setPinSet(true);
  }, [lock?.hasPin, mode]);
  useEffect(() => {
    if (account && !name.trim()) setName(account.name);
    if (account) setEmail(account.email);
  }, [account]);
  useEffect(() => {
    if (way === 'have' && loggedIn && !again) void actions.transport.request('share.available', {}).then((r) => setFound(r.workspaces), () => undefined);
  }, [way, loggedIn, again, actions]);
  useEffect(() => {
    if (step !== 'people') return undefined;
    globalThis.addEventListener('focus', loadPeople);
    return () => globalThis.removeEventListener('focus', loadPeople);
  }, [step, loadPeople]);

  const list = useMemo(() => offers(state.catalog ?? [], state.connectors), [state.catalog, state.connectors]);
  const chosen = list.filter((o) => picked.includes(o.id));
  /* Everything starts off except this one. */
  const firstLocal = useRef(false);
  useEffect(() => {
    if (step !== 'priv' || again || firstLocal.current || !view || !here || here.done) return;
    firstLocal.current = true;
    if (view.order[0] !== 'local') void changeModels(actions, 'models.order', { order: ['local', ...view.order.filter((x) => x !== 'local')] });
  }, [step, again, view, here, actions]);
  /* The model comes while the rest is asked, as the design has it. "Don’t Download" is right there. */
  const began = useRef(false);
  useEffect(() => {
    if (step !== 'models' || began.current || again || !offer) return;
    began.current = true;
    if (offer.model && !offer.have && !offer.getting && !offer.problem && online) void localDo(actions, 'local.get');
  }, [step, offer, again, online, actions]);

  /* ---- moving through it ---- */
  useEffect(() => {
    if (step !== 'hello' || mode === 'person' || ease.still || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setInterval(() => setHello((n) => (n + 1) % HELLOS.length), 1800);
    return () => clearInterval(t);
  }, [step, mode, ease.still]);
  const head = HEAD[step];
  const title = step === 'acct' && again ? 'Your account' : step === 'secure' && mode === 'forgot' ? 'Make a new PIN' : (head?.[0] ?? '');
  const line = step === 'code' ? (email.trim() ? `Log in on lobstack.ai as ${email.trim()}. This page waits for you` : 'Log in on lobstack.ai. This page waits for you') : (head?.[1] ?? '');
  useEffect(() => {
    const el = main.current;
    el?.scrollTo(0, 0);
    const to = el?.querySelector<HTMLElement>('input:not([type=range]):not([type=file]):not([data-try]):not([readonly]), textarea, .p-ob-go') ?? el;
    to?.focus({ preventScroll: true });
    if (easePrefs.get().aloud && title) sayAloud(`${title}. ${line}`);
  }, [step]);

  const ready = canGo(step, { name, email, way, online, joining: nets.joining !== null, loggedIn, pinSet, wordsKnown: known, typedWords: typed });
  const by = (d: number): void => setAt(Math.max(0, i + d));
  const skip = (): void => {
    if (step === 'store') setPicked([]);
    if (step === 'models' && offer?.getting) void localDo(actions, 'local.drop');
    by(1);
  };
  const next = async (): Promise<void> => {
    if (!ready || busy) return;
    if (step === 'acct') {
      mePrefs.set({ name: name.trim(), color, photo });
      if (way !== 'local' && online && !loggedIn && !again) {
        setAsked(true);
        void actions.engineSignIn();
      }
    }
    if (step === 'lang') await speak(actions, lang);
    if (step === 'restore') {
      setBusy(true);
      for (const w of found.filter((x) => !leave.has(x.id))) await actions.transport.request('share.add', { sharedId: w.id }).catch((err: unknown) => actions.store.toast('warn', errorText(err)));
      setBusy(false);
    }
    if (step === 'forgot') {
      setBusy(true);
      const bad = await actions.transport.request('lock.forgot', { words: typed }).then(() => null, errorText);
      setBusy(false);
      setTypedSaid(bad);
      if (bad) return;
    }
    if (step === 'rules' && limit.to !== limit.now) {
      const mine = pin.current ?? limitPin;
      if (limit.to > limit.now && lock?.hasPin && mine.length < 6) return setLimitSaid('Type your PIN to raise it');
      setBusy(true);
      const bad = await actions.transport.request('money.limit', { dayUsd: limit.to, ...(mine ? { pin: mine } : {}) }).then(() => null, errorText);
      setBusy(false);
      setLimitSaid(bad);
      if (bad) return;
      setLimit((l) => ({ ...l, now: l.to }));
    }
    by(1);
  };
  const finish = async (): Promise<void> => {
    if (mode === 'forgot') return onOpen?.(pin.current ?? '');
    setBusy(true);
    await actions.transport.request('setup.done', { name, hasWords: known }).catch(() => undefined);
    await addPicks(actions, chosen);
    setOut(true);
    const apps = chosen.filter((o) => !o.agent);
    setTimeout(() => {
      onDone();
      const hi = again ? 'Saved' : first(name) ? `Welcome, ${first(name)}` : 'Welcome';
      setTimeout(() => finishApps(actions, apps, hi), 300);
    }, 260);
  };
  const quit = (): void => {
    if (again) {
      setOut(true);
      setTimeout(onQuit, 260);
      return;
    }
    void actions.engineSignInCancel();
    onQuit();
    if (mode !== 'forgot') setTimeout(() => actions.store.toast('info', 'You can run setup any time, from Help', { label: 'Run It Now', run: () => setupAgain(true) }), 600);
  };
  const latest = useRef({ next, quit, step, ax });
  latest.current = { next, quit, step, ax };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (document.querySelector('.p-lf, #tbmenu')) return;
      const l = latest.current;
      if (e.key === 'Escape') {
        if (l.ax) setAx(false);
        else if (l.step === 'hello' && again) l.quit();
        else return;
        e.preventDefault();
        e.stopImmediatePropagation();
      } else if (e.key === 'Enter' && !(e.target as Element).closest?.('button, textarea, form, a') && !e.isComposing) {
        e.preventDefault();
        if (l.step !== 'done') void l.next();
      }
    };
    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, [again]);

  /* ---- small actions ---- */
  const savePin = async (six: string): Promise<string | null> => {
    try {
      if (mode === 'forgot') await actions.transport.request('lock.forgot', { words: typed, pin: six });
      else setLock(await actions.transport.request('lock.setPin', { pin: six, ...(pin.current && lock?.hasPin ? { current: pin.current } : {}) }));
      pin.current = six;
      setPinSet(true);
      setRedo(null);
      return null;
    } catch (err) {
      return errorText(err);
    }
  };
  /** Setting a PIN to itself is how the service says whether it is right. */
  const checkPin = async (six: string): Promise<string | null> => {
    try {
      await actions.transport.request('backup.words', { pin: six });
      pin.current = six;
      return null;
    } catch (err) {
      return errorText(err);
    }
  };
  const addFace = async (): Promise<void> => {
    setFace(1);
    setFaceSaid(null);
    try {
      await actions.transport.request('lock.unlock', { device: true });
      setFace(2);
    } catch (err) {
      setFace(0);
      setFaceSaid(errorText(err));
    }
  };
  const localFirst = view?.order[0] === 'local';
  const near = cityOf(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const leaves: Array<readonly [string, string]> = [
    ...(told.crash ? [['Crash reports', 'After a crash'] as const] : []),
    ...(told.placeNote ? [['Your city', 'When an agent asks'] as const] : []),
    ...(share ? [['Receipts, without names or amounts', 'Once a week'] as const] : []),
  ];
  const connected = view ? PLANS.filter((w) => planOf(view, w.id)?.by != null) : [];
  /* A login name is often written small. */
  const login = here?.user ? here.user[0]!.toUpperCase() + here.user.slice(1) : '';
  const hi = first(mode === 'forgot' ? user.name : name);
  const localName = offer?.model && (offer.have || offer.getting) ? offer.model.name : null;

  const picture = (size: number): ReactNode =>
    name.trim() || photo ? (
      <Face size={size} letters={letters(name)} color={color} photo={photo} />
    ) : (
      <span className={p('ob-av none')} style={{ width: size, height: size }}>
        <G i="user" s={Math.round(size * 0.42)} w={1.4} />
      </span>
    );

  /* ---- the steps ---- */
  const body = ((): ReactNode => {
    switch (step) {
      case 'lang':
        return (
          <div className={p('ob-grid2 ob-lg')}>
            <div>
              <div className={p('ob-lbl')}>Language</div>
              <div className={p('ob-list')}>
                {LANGS.map((l) => (
                  <Opt
                    key={l.tag}
                    on={lang === l.tag}
                    onClick={() => {
                      setLang(l.tag);
                      regionPrefs.set({ region: l.region === ownRegion() ? '' : l.region });
                    }}
                  >
                    <bdi lang={l.tag}>{l.name}</bdi>
                    {l.tag === 'en' ? null : <small>{l.en}</small>}
                  </Opt>
                ))}
              </div>
            </div>
            <div className={p('ob-form')}>
              <div className={p('ob-fld')}>
                <span>Region</span>
                <span className="os-obpick">
                  <Pick label="Region" value={place} options={REGIONS.map(([c, n]) => [c, n] as const)} onPick={(c) => regionPrefs.set({ region: c === ownRegion() ? '' : c })} />
                </span>
              </div>
              <div className={p('ob-fld')}>
                <span>Keyboard</span>
                <button type="button" className={p('dd ob-sel')} onClick={() => void openSystemSettings(actions, 'language')}>
                  <span className={p('dd-v')}>The one this computer uses</span>
                  <G i="chevd2" s={12} />
                </button>
              </div>
              <label className={p('ob-fld')}>
                <span>Try it</span>
                <input data-try placeholder="Type a few letters" autoComplete="off" spellCheck={false} />
                {lang === 'en' ? null : <small>Agents answer in {LANGS.find((l) => l.tag === lang)!.en}. LobstackOS’s own words are in English for now</small>}
              </label>
            </div>
          </div>
        );
      case 'net':
        return <Joining nets={nets} offline={offline} setOffline={setOffline} />;
      case 'who':
        return (
          <div className={p('ob-list')}>
            {(
              [
                ['me', 'Just Me', 'You’re the only one who logs in', <G key="i" i="user" s={20} w={1.5} />],
                ['family', 'Me and My Household', 'You’ll add the others at the end', <G key="i" i="people" s={20} w={1.5} />],
                ['work', 'My Work', 'You’ll log in with your work account', <G key="i" d={BAG} s={20} w={1.5} />],
              ] as ReadonlyArray<readonly [Who, string, string, ReactNode]>
            ).map(([id, t, note, icon]) => (
              <Opt
                key={id}
                on={told.who === id}
                onClick={() => {
                  setupKept.set({ who: id });
                  if (id === 'work' && way === 'local') setWay('new');
                }}
              >
                <span className={p('ob-ci')}>{icon}</span>
                <span className={p('grow')}>
                  <b>{t}</b>
                  <small>{note}</small>
                </span>
              </Opt>
            ))}
          </div>
        );
      case 'acct': {
        const local = way === 'local' || !online;
        const cur = local ? 'local' : way;
        const tabs = ([['new', 'New Account'], ['have', 'I Have One'], ['local', 'This Computer Only']] as const).filter(([id]) => !(told.who === 'work' && id === 'local' && online));
        return (
          <div className={p('ob-form')}>
            <div className={p('ob-pic')}>
              {picture(72)}
              <div className={p('ob-picr')}>
                <span className={p('ob-swatch')}>
                  {[0, 1, 2, 3, 4, 5].map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={p(color === c && !photo && 'on')}
                      style={{ background: paint(c) }}
                      aria-label={`Color ${c + 1}`}
                      aria-pressed={color === c && !photo}
                      onClick={() => {
                        setColor(c);
                        setPhoto('');
                      }}
                    />
                  ))}
                </span>
                <label className={p('ob-link')}>
                  <G i="img" s={16} />
                  {photo ? 'Change Photo' : 'Choose a Photo'}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      setPhotoSaid(null);
                      if (f) void smaller(f, 256).then(setPhoto, () => setPhotoSaid('Pick a picture file'));
                    }}
                  />
                </label>
              </div>
            </div>
            {photoSaid ? (
              <small className={p('ob-warn')} role="alert">
                {photoSaid}
              </small>
            ) : null}
            <label className={p('ob-fld')}>
              <span>Your name</span>
              <input value={name} placeholder="First and last name" autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </label>
            <label className={p('ob-fld')}>
              <span>Login name</span>
              <input value={here?.user ?? ''} placeholder="This computer’s own" readOnly spellCheck={false} />
              <small>
                This computer’s own. Your files are in <span className={p('mono')}>{here?.home ?? '…'}</span>
              </small>
            </label>
            {again ? null : (
              <div>
                <div className={p('ob-lbl')}>Lobstack account</div>
                <div className={p('ob-seg')} role="tablist" aria-label="Lobstack account">
                  {tabs.map(([id, l]) => (
                    <button key={id} type="button" role="tab" aria-selected={cur === id} className={p(cur === id && 'on')} disabled={id !== 'local' && !online} onClick={() => setWay(id)}>
                      {l}
                    </button>
                  ))}
                </div>
                <p className={p('ob-exp')}>
                  {!online
                    ? 'Accounts need the internet. You can add one later in Settings'
                    : cur === 'local'
                      ? 'Nothing about you leaves this computer. If you lose it, only a backup brings your agents back'
                      : cur === 'have'
                        ? 'Uses your plan here, and shows this computer beside your others'
                        : 'One login for your phone and every computer, with models from any maker'}
                </p>
              </div>
            )}
            {local ? null : loggedIn ? (
              <div className={p('ob-sso-ok')}>
                <G i="check" s={16} w={2} />
                <span className={p('grow')}>{account?.email ? `Logged in as ${account.email}` : 'Logged in to Lobstack'}</span>
                {again ? null : (
                  <button type="button" className={p('ob-link')} onClick={() => void actions.engineSignOut().then((r) => !r.ok && actions.store.toast('warn', r.message))}>
                    Undo
                  </button>
                )}
              </div>
            ) : again ? (
              <div className={p('ob-sso-ok')}>
                <span className={p('grow')}>This computer only</span>
                <button type="button" className={p('ob-link')} onClick={() => void actions.engineSignIn()}>
                  {phase.kind === 'waiting' ? `Waiting. The page shows ${phase.code}` : phase.kind === 'starting' ? 'Opening…' : 'Log In'}
                </button>
              </div>
            ) : (
              <>
                <label className={p('ob-fld')}>
                  <span>{told.who === 'work' ? 'Work email' : 'Email'}</span>
                  <input type="email" value={email} placeholder="you@example.com" autoComplete="off" onChange={(e) => setEmail(e.target.value)} />
                  {phase.kind === 'failed' ? <small role="alert">{phase.message}</small> : null}
                </label>
                <div className={p('ob-sso')}>
                  {['Google', 'Apple', 'GitHub'].map((x) => (
                    <Btn
                      key={x}
                      disabled={via === x && (phase.kind === 'starting' || phase.kind === 'waiting')}
                      onClick={() => {
                        setVia(x);
                        void actions.engineSignIn();
                      }}
                    >
                      {via === x && (phase.kind === 'starting' || phase.kind === 'waiting') ? 'Opening…' : `Use ${x}`}
                    </Btn>
                  ))}
                </div>
                {via && phase.kind === 'waiting' ? (
                  <p className={p('ob-exp')} role="status">
                    {phase.openFailed ? 'Your browser didn’t open. ' : ''}Pick {via} on lobstack.ai, and check that it shows <b className={p('num')}>{phase.code}</b> before you press Connect.{' '}
                    <button type="button" className={p('link')} onClick={() => void openUrl(phase.url).catch(() => undefined)}>
                      Open It Again
                    </button>
                  </p>
                ) : null}
              </>
            )}
          </div>
        );
      }
      case 'code':
        return (
          <div className={p('ob-form')}>
            <label className={p('ob-fld')}>
              <span>Code on the page</span>
              <input className={p('ob-code num')} readOnly tabIndex={-1} value={phase.kind === 'waiting' ? phase.code : loggedIn ? shownCode.current : ''} placeholder="······" />
            </label>
            {loggedIn ? (
              <div className={p('ob-sso-ok')} role="status">
                <G i="check" s={16} w={2} />
                <span>{account?.email ? `${account.email} is yours` : 'You’re logged in'}</span>
              </div>
            ) : (
              <p className={p('ob-exp')} role={phase.kind === 'failed' ? 'alert' : undefined}>
                {phase.kind === 'failed' ? phase.message : phase.kind === 'waiting' && phase.openFailed ? 'Your browser didn’t open. Press Open It Again, or go to lobstack.ai yourself' : 'Check that lobstack.ai shows this same code, then press Connect there. If it shows another one, close it: that isn’t you'}
              </p>
            )}
            {loggedIn ? null : (
              <div className={p('ob-rowl')}>
                <button type="button" className={p('ob-link')} onClick={() => (phase.kind === 'waiting' ? void openUrl(phase.url).catch(() => undefined) : void actions.engineSignIn())}>
                  Open It Again
                </button>
                <button
                  type="button"
                  className={p('ob-link')}
                  onClick={() => {
                    actions.engineSignInCancel();
                    setAsked(false);
                    by(-1);
                  }}
                >
                  Use a Different Email
                </button>
              </div>
            )}
          </div>
        );
      case 'restore':
        return (
          <>
            <div className={p('ob-privlist')}>
              {found.map((w) => (
                <Prow key={w.id} name={w.name} note={`${w.team.name}. ${w.items === 1 ? '1 agent, skill or rule' : `${w.items} agents, skills and rules`}`}>
                  <Toggle
                    on={!leave.has(w.id)}
                    label={w.name}
                    onChange={(on) =>
                      setLeave((l) => {
                        const n = new Set(l);
                        if (on) n.delete(w.id);
                        else n.add(w.id);
                        return n;
                      })
                    }
                  />
                </Prow>
              ))}
            </div>
            <p className={p('ob-exp')}>Wallet keys, saved passwords and files stay on your other computer. Bring those from a backup, or in the step after next</p>
          </>
        );
      case 'secure':
        return (
          <>
            <PinPad
              from={redo ?? 'first'}
              set={pinSet && redo === null}
              onPin={savePin}
              onNow={checkPin}
              onRedo={() => {
                setPinSet(false);
                setRedo(lock?.hasPin && !pin.current && mode !== 'forgot' ? 'now' : 'first');
              }}
            />
            {mode === 'forgot' ? null : (
              <div className={p('ob-facer')}>
                <G i="face" s={24} w={1.5} />
                <span className={p('grow')}>
                  <b>{!lock?.deviceCheck ? 'Log in with your face too' : [`Log in with ${lock.deviceCheck} too`, 'Look at the camera…', `${lock.deviceCheck} works here`][face]}</b>
                  <small role={faceSaid ? 'alert' : undefined}>{faceSaid ?? (!lock?.deviceCheck ? 'This computer has no way LobstackOS can use yet' : face === 2 ? 'Kept only on this computer' : 'Quicker than typing. Your PIN still works')}</small>
                </span>
                {lock?.deviceCheck && face === 0 ? <Btn onClick={() => void addFace()}>Add</Btn> : null}
              </div>
            )}
          </>
        );
      case 'words':
        return <WordsStep name={name} pin={pin} known={known} hasPin={lock?.hasPin === true} onKnown={setKnown} onPin={checkPin} />;
      case 'priv':
        return (
          <>
            <div className={p('ob-privlist w560')}>
              <Prow name="Keep everything on this computer when possible" note="Agents use the local model first. Only work you send to a plan leaves">
                <Toggle on={localFirst} disabled={!view} label="Keep everything on this computer when possible" onChange={(on) => view && void changeModels(actions, 'models.order', { order: on ? ['local', ...view.order.filter((x) => x !== 'local')] : [...view.order.filter((x) => x !== 'local'), 'local'] })} />
              </Prow>
              <Prow name="Send crash reports" note="What crashed and when. No files, no messages, no screen">
                <Toggle on={told.crash} label="Send crash reports" onChange={(crash) => setupKept.set({ crash })} />
              </Prow>
              <Prow name="Help improve Lobstack" note={noUsage ? 'LobstackOS doesn’t count what you use, so there’s nothing to send' : 'Which features get used, counted on this computer and sent once a week'}>
                <Toggle on={false} label="Help improve Lobstack" onChange={() => setNoUsage(true)} />
              </Prow>
              <Prow name="Location" note={near ? `Lets agents use your city, ${near}, for weather, time zones and travel` : 'This computer’s time zone doesn’t name a city'}>
                <Toggle on={told.placeNote !== ''} disabled={!near && !told.placeNote} label="Location" onChange={(on) => void placeNote(actions, on ? near : null)} />
              </Prow>
              <Prow name="Help make Lobstack better" note="Off unless you turn it on. Receipts are stripped of names and amounts first">
                <Toggle on={share} label="Help make Lobstack better" onChange={(on) => void actions.transport.request('nexShare.set', { on }).then((n) => setShare(n.on), (err: unknown) => actions.store.toast('warn', errorText(err)))} />
              </Prow>
            </div>
            <small className={p('ob-note w560')}>Change any of these in Settings › Privacy and Security. The Privacy Report shows what left this computer and why</small>
          </>
        );
      case 'models':
        return (
          <div className={p('ob-models w620')}>
            <Local offer={offer} online={online} />
            <div className={p('ob-lbl')} style={{ marginTop: 20 }}>
              Log in to plans you already pay for
            </div>
            <div className={p('ob-plans')}>
              {PLANS.filter((w) => !w.more && w.id !== 'deepseek').map((w) => {
                const x = view ? planOf(view, w.id) : undefined;
                const on = x?.by != null;
                return (
                  <button
                    key={w.id}
                    type="button"
                    className={p('ob-plan', on && 'on')}
                    aria-pressed={on}
                    disabled={!view || (!online && !on)}
                    onClick={() => (on ? void changeModels(actions, 'plan.logout', { plan: w.id }).then((ok) => ok && actions.store.toast('info', `Logged out of ${w.name}`, { label: 'Log In Again', run: () => startPlan(w.id) })) : startPlan(w.id))}
                  >
                    <CompanyLogo id={w.brand} name={w.name} size={32} />
                    <span className={p('grow')}>
                      <b>{w.name}</b>
                      <small>{on ? 'Logged in' : w.by}</small>
                    </span>
                    {on ? <G i="check" s={16} w={2.2} c="var(--os-ok)" /> : <span className={p('ob-li')}>Log In</span>}
                  </button>
                );
              })}
            </div>
            <small className={p('ob-note')}>You log in on their site. Lobstack never sees your password and uses your plan’s own limits</small>
          </div>
        );
      case 'move':
        return (
          <>
            <div className={p('ob-list')}>
              {([['', 'Start Fresh', 'You can move things in later, from Settings'], ...(['win', 'mac', 'los'] as const).map((k) => [k, FROM[k][0], FROM[k][1]] as const)] as const).map(([k, t, note]) => (
                <Opt
                  key={k}
                  on={moveFrom === k}
                  onClick={() => {
                    setMoveFrom(k);
                    void moveDo(actions, k || 'move.stop');
                  }}
                >
                  <span className={p('grow')}>
                    <b>{t}</b>
                    <small>{note}</small>
                  </span>
                </Opt>
              ))}
            </div>
            {moveFrom ? (
              <p className={p('ob-exp')} role="status">
                {move.problem ? (
                  move.problem
                ) : move.step === 'code' ? (
                  <>
                    Does {fromSaid(moveFrom)} show <b className={p('num')}>{move.code}</b>?{' '}
                    <button type="button" className={p('link')} onClick={() => void moveDo(actions, 'move.agree')}>
                      The Codes Match
                    </button>
                  </>
                ) : move.step === 'choosing' ? (
                  `Connected. Choose the folders on ${fromSaid(moveFrom)}, and they copy while you finish setup`
                ) : move.step === 'moving' || move.step === 'done' ? (
                  `${move.files.toLocaleString()} of ${move.totalFiles.toLocaleString()} files are here`
                ) : (
                  <>
                    On {fromSaid(moveFrom)}, open <b>{move.address}</b> in its browser and check that it shows the same code as here. Your files copy while you finish setup. Passwords and bookmarks come after, from Settings
                  </>
                )}
              </p>
            ) : null}
          </>
        );
      case 'store':
        return (
          <>
            <div className={p('ob-store')}>
              {(
                [
                  ['Apps', list.filter((o) => !o.agent)],
                  ['Agents', list.filter((o) => o.agent)],
                ] as const
              ).map(([label, xs]) =>
                xs.length ? (
                  <div key={label}>
                    <div className={p('ob-lbl')}>{label}</div>
                    <div className={p('ob-picks')}>
                      {xs.map((o) => {
                        const on = picked.includes(o.id);
                        return (
                          <button
                            key={o.id}
                            type="button"
                            className={p('ob-pick', on && 'on')}
                            aria-pressed={on}
                            onClick={() => {
                              setLastPick(on ? null : o.id);
                              setPicked((l) => (on ? l.filter((x) => x !== o.id) : [...l, o.id]));
                            }}
                          >
                            {o.tile(36)}
                            <span className={p('grow')}>
                              <b>{o.name}</b>
                              <small>{o.note}</small>
                            </span>
                            <Tick />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
            <small className={p('ob-note')}>{chosen.length ? `${chosen.length} to add when you finish. Each app asks you to log in to it first, and every one asks before it touches anything of yours` : 'Skip for now. The Store is in the dock'}</small>
          </>
        );
      case 'rules':
        return (
          <>
            <div className={p('ob-rules w560')}>
              <Prow name="Agents can spend up to" note="Each day, across every agent. More than this always asks">
                <span className={p('ob-spend')}>
                  <input type="range" min={0} max={Math.max(BIG, limit.now)} step={50} value={limit.to} aria-label="Daily limit" style={{ '--p': `${(limit.to / Math.max(BIG, limit.now)) * 100}%` } as CSSProperties} onChange={(e) => setLimit((l) => ({ ...l, to: Number(e.target.value) }))} />
                  <b className={p('num')}>${limit.to.toLocaleString()}</b>
                </span>
              </Prow>
              {limit.to > limit.now && lock?.hasPin && !pin.current ? (
                <label className={`${p('ob-fld')} os-limitpin`}>
                  <span>Your PIN, to raise it</span>
                  <input type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={limitPin} onChange={(e) => setLimitPin(e.target.value.replace(/\D/g, ''))} />
                </label>
              ) : null}
              {limitSaid ? (
                <small className={p('ob-warn')} role="alert">
                  {limitSaid}
                </small>
              ) : null}
              {LOCKED.map(([t, note]) => (
                <Prow key={t} name={t} note={note}>
                  <span className={p('ob-lock')}>
                    <G d={LOCK} s={13} />
                    Locked
                  </span>
                </Prow>
              ))}
            </div>
            <small className={p('ob-note w560')}>Locked rules protect you and can’t be turned off by an agent or an app. Lobstack plans the work, gives each part to an agent, and writes a receipt for everything</small>
          </>
        );
      case 'people':
        return (
          <div className={p('ob-form')}>
            <div className={p('ob-privlist')}>
              <div className={p('ob-prow')}>
                {picture(32)}
                <span className={p('grow')}>
                  <b>{name.trim() || here?.user || 'You'}</b>
                  <small>You</small>
                </span>
              </div>
              {others.map((n, k) => (
                <div key={n} className={p('ob-prow')}>
                  <Letters name={n} color={k + 1} size={32} />
                  <span className={p('grow')}>
                    <b>{n}</b>
                    <small>Makes a PIN the first time they open LobstackOS</small>
                  </span>
                  <button type="button" className={p('ob-link')} onClick={() => void openSystemSettings(actions, 'people')}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <form
              className={p('ob-addf')}
              onSubmit={(e) => {
                e.preventDefault();
                const n = other.trim();
                if (!n) return;
                if ([name, ...others].some((x) => x.trim().toLowerCase() === n.toLowerCase())) return actions.store.toast('warn', 'That name is already on the list');
                void navigator.clipboard?.writeText(n).catch(() => undefined);
                void openSystemSettings(actions, 'people');
                setOther('');
                actions.store.toast('info', `Add ${n} on the page that opened. The name is copied`);
              }}
            >
              <input placeholder="Their name" aria-label="Their name" autoComplete="off" value={other} onChange={(e) => setOther(e.target.value)} />
              <Btn type="submit">Add</Btn>
            </form>
            <p className={p('ob-exp')}>This computer keeps its own list of people, so Add opens it. They show up here when you come back. You can also do this later in Settings › Accounts</p>
          </div>
        );
      case 'forgot':
        return (
          <div className={p('ob-form')}>
            <label className={p('ob-fld')}>
              <span>{WORDS} recovery words</span>
              <textarea
                rows={5}
                data-secret
                spellCheck={false}
                autoComplete="off"
                placeholder="harbor violet candle…"
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setTypedSaid(null);
                }}
              />
              <small className={p(typedSaid && 'ob-warn')} role={typedSaid ? 'alert' : undefined}>
                {typedSaid ?? `In the order you wrote them. ${wordCount(typed)} of ${WORDS}`}
              </small>
            </label>
          </div>
        );
      default:
        return null;
    }
  })();

  const access = (
    <div className={p('ob-tr')}>
      <span className={p('row')}>
        <button type="button" className={p('ob-ax')} aria-label="Accessibility" aria-expanded={ax} onClick={() => setAx((v) => !v)}>
          <G i="acc" s={18} />
          <span>Accessibility</span>
        </button>
        {chrome === 'custom' && !again && mode !== 'forgot' ? <WindowButtons /> : null}
      </span>
      {ax ? (
        <div className={p('ob-axp')} role="dialog" aria-label="Accessibility">
          {(
            [
              ['Larger Text', ease.text > 0, { text: ease.text ? 0 : 2 }],
              ['Live Captions', ease.captions, { captions: !ease.captions }],
              ['Strong Focus', ease.focus, { focus: !ease.focus }],
              ['Bigger Buttons', ease.targets, { targets: !ease.targets }],
              ['Read Each Screen Aloud', ease.aloud, { aloud: !ease.aloud }],
            ] as ReadonlyArray<readonly [string, boolean, Partial<typeof ease>]>
          ).map(([label, on, change]) => (
            <button key={label} type="button" className={p(on && 'on')} aria-pressed={on} onClick={() => easePrefs.set(change)}>
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
  const wall = (style?: CSSProperties): JSX.Element => (
    <div className={p('ob-wall')} style={style} aria-hidden="true">
      <Wallpaper />
    </div>
  );

  let screen: JSX.Element;
  if (step === 'hello') {
    const [word, tag] = HELLOS[hello]!;
    screen = (
      <>
        {wall()}
        {access}
        <div className={p('ob-main in')} ref={main} tabIndex={-1}>
          {mode === 'person' ? (
            <div className={p('ob-hello')}>
              <Letters name={here?.user ?? '?'} color={1} size={72} />
              <div className={p('ob-hi still')}>Hi{login ? `, ${login}` : ''}</div>
              <p>{here?.before ?? 'Somebody'} set up this computer. Making your login takes about two minutes</p>
              <button type="button" className={p('ob-go')} onClick={() => by(1)}>
                Get Started
              </button>
              <button type="button" className={p('ob-link')} onClick={() => void actions.transport.request('machine.switchPerson', {}).catch((err: unknown) => actions.store.toast('warn', errorText(err)))}>
                Not {login || 'you'}? Go Back
              </button>
            </div>
          ) : (
            <div className={p('ob-hello')}>
              <div key={hello} className={p('ob-hi ob-w')} lang={tag} dir={tag === 'ar' ? 'rtl' : undefined} aria-hidden="true">
                {word}
              </div>
              <h1 className="sr-only">Hello</h1>
              <p>{again ? 'Go through setup again. Your agents, files and receipts stay as they are' : 'This is LobstackOS. Setup takes about five minutes'}</p>
              <button type="button" className={p('ob-go')} onClick={() => by(1)}>
                Get Started
              </button>
              <button type="button" className={p('ob-link')} onClick={quit}>
                {again ? 'Cancel' : 'Set It Up Later'}
              </button>
            </div>
          )}
        </div>
      </>
    );
  } else if (step === 'done') {
    const said: ReadonlyArray<readonly [string, ReactNode]> =
      mode === 'forgot'
        ? [['Your PIN was changed', <G key="i" i="shield" s={18} />]]
        : [
            [account?.email ?? (loggedIn ? 'Logged in to Lobstack' : 'This computer only, no account'), <G key="i" i="user" s={18} />],
            [`PIN${face === 2 ? ` and ${lock?.deviceCheck}` : ''}`, <G key="i" i="shield" s={18} />],
            [offer?.getting && offer.model ? `${offer.model.name} is downloading, ${Math.floor((offer.getting.received / offer.getting.total) * 100)}%` : offer?.have && offer.model ? `${offer.model.name} is ready` : 'No model on this computer', <G key="i" i="chip" s={18} />],
            [connected.length ? `${connected.map((w) => w.name).join(', ')} connected` : 'No plans connected yet', <G key="i" i="card" s={18} />],
            ...(chosen.length ? [[`${chosen.length} from the Store`, <G key="i" i="dl" s={18} />] as const] : []),
            ...(told.who === 'family' && others.length ? [[`${others.map(first).join(', ')} can log in from the lock screen`, <G key="i" i="people" s={18} />] as const] : []),
            ...(move.step !== 'idle' ? [[move.step === 'done' ? `Your things from ${fromSaid(move.from)} are here` : move.step === 'moving' ? `Moving your things from ${fromSaid(move.from)}` : `Waiting for ${fromSaid(move.from)}`, <G key="i" i="dl" s={18} />] as const] : []),
          ];
    screen = (
      <>
        {wall()}
        {access}
        <div className={p('ob-main in')} ref={main} tabIndex={-1}>
          <div className={p('ob-hello')}>
            {mode === 'forgot' ? <Face size={72} /> : picture(72)}
            <div className={p('ob-hi still')} role="heading" aria-level={1}>
              You’re all set{hi ? `, ${hi}` : ''}
            </div>
            <ul className={p('ob-sum2')}>
              {said.map(([t, icon]) => (
                <li key={t}>
                  {icon}
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <button type="button" className={p('ob-go')} disabled={busy} onClick={() => void finish()}>
              {busy ? 'One Moment…' : mode === 'forgot' ? 'Log In' : 'Go to Your Desktop'}
            </button>
          </div>
        </div>
      </>
    );
  } else {
    const x = nth / Math.max(1, counted.length - 1);
    screen = (
      <>
        <div className={p('ob-art')}>
          {wall({ transform: `scale(1.5) translate3d(${(12 - x * 24).toFixed(2)}%, ${(-4 + x * 12).toFixed(2)}%, 0)` })}
          <div className={p('ob-step num')}>
            <span>
              {nth + 1} of {counted.length}
            </span>
            <i style={{ '--w': (nth + 1) / counted.length } as CSSProperties} />
          </div>
          <div className={p('ob-sc in')} key={step} aria-hidden="true">
            <Scene
              step={step}
              f={{ lang, region: place, online: online && nets.joining === null, who: told.who, name, me: picture, account: way !== 'local' && online, others, pinSet, leaves, local: localName, plans: connected.map((w) => w.name), picks: chosen.map((o) => ({ id: o.id, tile: o.tile(40), agent: o.agent })), lastPick, limit: limit.to }}
            />
          </div>
          <div className={p('ob-h')}>
            <h1>{title}</h1>
            <p>{line}</p>
          </div>
        </div>
        <div className={p('ob-side')}>
          {access}
          <div className={p('ob-main in')} key={step} ref={main} tabIndex={-1}>
            <div className={p('ob-body')}>{body}</div>
          </div>
          <div className={p('ob-foot')}>
            <Btn kind="ghost" disabled={busy} onClick={() => (i === 0 ? onQuit() : by(-1))}>
              Back
            </Btn>
            <span className={p('grow')} />
            {SKIPS.has(step) ? (
              <Btn kind="ghost" onClick={skip}>
                Skip
              </Btn>
            ) : null}
            <Btn kind="white" disabled={!ready || busy} onClick={() => void next()}>
              Continue
            </Btn>
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <div id="oobe" className={p(full && 'full', out && 'out')} data-step={step} role="dialog" aria-modal="true" aria-label="Set up LobstackOS">
        {screen}
      </div>
      {connecting && view && step === 'models' ? createPortal(<div className="os-obsheet"><PlanSheet key={connecting} id={connecting} v={view} onConnected={() => undefined} /></div>, stage()) : null}
    </>
  );
}

const letters = (name: string): string => name.trim().split(/\s+/).map((w) => [...w][0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
const Prow = ({ name, note, children }: { name: string; note: string; children: ReactNode }): JSX.Element => (
  <div className={p('ob-prow')}>
    <span className={p('grow')}>
      <b>{name}</b>
      <small>{note}</small>
    </span>
    {children}
  </div>
);

/** The model for this computer, downloading while the rest is asked. */
function Local({ offer, online }: { offer: LocalOffer | null; online: boolean }): JSX.Element {
  const actions = useActions();
  const m = offer?.model ?? null;
  const share = offer?.getting ? (offer.getting.received / offer.getting.total) * 100 : offer?.have ? 100 : 0;
  const on = offer?.have === true || offer?.getting != null;
  return (
    <div className={p('ob-local', on && 'on')}>
      <span className={p('ob-ci')}>
        <G d={CHIP} s={22} w={1.5} />
      </span>
      <span className={p('grow')}>
        <b>{m ? `${m.name}, on this computer` : 'A model on this computer'}</b>
        <small role={offer?.problem ? 'alert' : undefined}>{offer?.problem ?? (m && offer ? `Free and private. ${gb(m.bytes)}, by ${m.by}. Fits your ${offer.memoryGb} GB of memory` : 'Looking at this computer’s memory')}</small>
        {on ? (
          <>
            <span className={p('ob-bar')}>
              <i style={{ width: `${share}%` }} />
            </span>
            <small className={p('num')}>{offer?.have ? 'Ready' : `Downloading in the background · ${Math.floor(share)}%`}</small>
          </>
        ) : null}
      </span>
      {m && !offer?.have ? (
        <Btn disabled={!online && !on} onClick={() => void localDo(actions, offer?.getting ? 'local.drop' : 'local.get')}>
          {offer?.getting ? 'Don’t Download' : offer?.problem ? 'Try Again' : 'Download'}
        </Btn>
      ) : null}
    </div>
  );
}

/** Agents read it as something you told them. It is on What Agents Remember, where it can be changed. */
async function note(actions: Actions, was: string, text: string | null): Promise<string> {
  if (was) await actions.transport.request('memory.forget', { id: was }).catch(() => undefined);
  if (!text) return '';
  try {
    return (await actions.transport.request('memory.create', { scope: 'user', text, kind: 'preference', pinned: true })).id;
  } catch (err) {
    actions.store.toast('warn', errorText(err));
    return '';
  }
}
async function speak(actions: Actions, tag: string): Promise<void> {
  const had = setupKept.get();
  if (had.speak === tag) return;
  const l = LANGS.find((x) => x.tag === tag)!;
  setupKept.set({ speak: tag, speakNote: await note(actions, had.speakNote, tag === 'en' ? null : `Answer me in ${l.en} (${l.name}), unless I write in another language.`) });
}
async function placeNote(actions: Actions, city: string | null): Promise<void> {
  setupKept.set({ placeNote: await note(actions, setupKept.get().placeNote, city ? `I’m in ${city}’s time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}). Use ${city} for weather, times and travel until I say another place.` : null) });
}
