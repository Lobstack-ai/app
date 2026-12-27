import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { cleanDeviceName, platformLabel, qrEncode, qrPath, type DevicesList, type DeviceView, type PhoneWindow } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { formatRelative } from '../../../lib/format.js';
import { isDesktopShell, probeDaemon, shellClearRemoteDaemon, shellRemoteDaemon, shellSetRemoteDaemon, type RemoteDaemon } from '../../../lib/platform.js';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { errorText, Quiet, Scard, Sh3, Srow, useAsk, useGo } from './rows.js';

/** Bluetooth and Devices › Devices: every phone and computer that can see your agents, and adding one. */

const ICON: Record<DeviceView['kind'], Glyph> = { phone: 'phone2', desktop: 'monitor', cloud: 'box', browser: 'globe' };
const WAITS: ReadonlyArray<readonly [PhoneWindow, string]> = [
  ['15m', '15 Minutes'],
  ['1h', '1 Hour'],
  ['4h', '4 Hours'],
  ['run', 'As Long as the Job Runs'],
];

export function Devices({ initial = null }: { initial?: DevicesList | null } = {}): JSX.Element {
  const { phone } = useAppState();
  const actions = useActions();
  const go = useGo();
  /* A phone that has scanned the code is waiting for this computer to say yes. */
  const answered = phone?.pairing && phone.pairing.step !== 'waiting' && phone.pairing.step !== 'failed';
  useEffect(() => void actions.phone('phone.status', {}), [actions]);
  useEffect(() => {
    if (answered) go('phone');
  }, [answered, go]);
  return <List go={go} initial={initial} />;
}

function Dev({ i, name, notes, may, on, tag, children }: { i: Glyph; name: string; notes: string; may: string; on: boolean | null; tag?: string; children?: React.ReactNode }): JSX.Element {
  return (
    <div className={p('dv-r')}>
      <span className={p('dv-i')}>
        <G i={i} s={20} />
      </span>
      <span className={p('two grow')}>
        <span className={p('dv-n')}>
          {name}
          {tag ? <em>{tag}</em> : null}
        </span>
        <small className={p('muted')}>{notes}</small>
        <small className={p('dv-ap')}>
          <G i="shield" s={13} />
          <span>{may}</span>
        </small>
      </span>
      <span className={p('dv-a')}>
        {on ? (
          <span className={p('dv-on')}>
            <i />
            Online
          </span>
        ) : null}
        {children}
      </span>
    </div>
  );
}
function Sure({ title, note, yes, busy, onYes, onNo }: { title: string; note: string; yes: string; busy: boolean; onYes: () => void; onNo: () => void }): JSX.Element {
  return (
    <div className={p('dv-ask')} role="alertdialog" aria-label={title}>
      <span className={p('two grow')}>
        <b>{title}</b>
        <small className={p('muted')}>{note}</small>
      </span>
      <span className={p('row g8')}>
        <Btn kind="ghost" disabled={busy} autoFocus onClick={onNo}>
          Cancel
        </Btn>
        <Btn disabled={busy} onClick={onYes}>
          {yes}
        </Btn>
      </span>
    </div>
  );
}

function List({ go, initial }: { go: (page: 'phone' | 'computer') => void; initial: DevicesList | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const page = useGo();
  const { phone } = state;
  const about = useAsk('machine.about', {}).got;
  const [list, setList] = useState(initial);
  const [remote, setRemote] = useState<RemoteDaemon | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ id: string; name: string; wrong: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const who = `${state.provider?.lobstack.hasKey ?? false}${state.account?.account?.deviceId ?? ''}`;
  const load = useCallback((): void => void actions.listDevices().then(setList), [actions]);
  useEffect(load, [load, who]);
  useEffect(() => {
    if (isDesktopShell()) void shellRemoteDaemon().then(setRemote);
  }, []);
  const admin = !state.access || state.access.you.role === 'admin';
  const devices = (list?.devices ?? []).filter((d) => !d.current).sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''));
  const paired = phone?.phones ?? [];
  const lock = 'Approves everything, with your PIN';
  const out = async (d: DeviceView): Promise<void> => {
    setBusy(true);
    const r = await actions.revokeDevice(d.id);
    setBusy(false);
    setSure(null);
    if (!r.ok) return actions.store.toast('warn', r.message);
    actions.store.toast('info', `${d.name} is logged out`);
    load();
  };
  const rename = async (): Promise<void> => {
    if (!naming) return;
    const clean = cleanDeviceName(naming.name);
    if (!clean.ok) return setNaming({ ...naming, wrong: clean.error });
    const r = await actions.renameDevice(naming.id, clean.name);
    if (!r.ok) return setNaming({ ...naming, wrong: r.message });
    setNaming(null);
    load();
  };
  const leave = async (): Promise<void> => {
    try {
      await shellClearRemoteDaemon();
      setRemote({ url: null, hasToken: false });
      actions.store.toast('info', 'Close LobstackOS and open it again to use the agents on this computer');
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
    setSure(null);
  };
  const tele = phone?.telegram;
  const push = (x: string): string => (phone?.notifications === 'unavailable' ? 'can’t buzz yet' : { on: 'notifications on', off: 'notifications off on the phone', none: 'notifications not turned on yet' }[x] ?? '');
  return (
    <>
      <p className={p('muted s-lead')}>Phones and computers that can see your agents, and what each one may approve</p>
      <div className={p('dv-l')}>
        <Dev i="monitor" name="This Computer" notes={`${about?.name ?? 'This computer'}${state.daemonVersion ? ` · LobstackOS ${state.daemonVersion}` : ''}`} may={lock} on />
        {remote?.url ? (
          <>
            <Dev i="box" name="Lobstack Computer" notes={`${remote.url} · your agents run there`} may="Never approves. It asks your phone or a screen" on={state.status === 'open'}>
              <Btn kind="ghost" onClick={() => setSure('server')}>
                Disconnect
              </Btn>
            </Dev>
            {sure === 'server' ? <Sure title="Disconnect it?" note="Its agents keep working there. This window goes back to the agents on this computer" yes="Disconnect" busy={busy} onNo={() => setSure(null)} onYes={() => void leave()} /> : null}
          </>
        ) : null}
        {paired.map((x) => (
          <Fragment key={x.phoneId}>
            <Dev i="phone2" name={x.label} notes={['Lobstack on your phone', `paired ${formatRelative(x.pairedAt)}`, push(x.push)].filter(Boolean).join(' · ')} may="Approves everything but payments. Those need this computer" on={null}>
              <Btn kind="ghost" onClick={() => setSure(x.phoneId)}>
                Remove
              </Btn>
            </Dev>
            {sure === x.phoneId ? (
              <Sure
                title={`Remove ${x.label}?`}
                note="It stops seeing your agents right away and can’t approve anything. Your receipts stay here"
                yes="Remove"
                busy={busy}
                onNo={() => setSure(null)}
                onYes={() => {
                  setSure(null);
                  void actions.phone('phone.remove', { phoneId: x.phoneId });
                }}
              />
            ) : null}
          </Fragment>
        ))}
        {tele?.chat ? (
          <Dev i="chat" name="Telegram" notes={tele.problem ?? `${tele.chat.name} · answered by ${tele.chat.person}`} may="Approves everything but payments. Those need this computer" on={null}>
            <Btn kind="ghost" onClick={() => actions.setDrawer({ kind: 'connector_add', connectorKind: 'telegram' })}>
              Change
            </Btn>
          </Dev>
        ) : null}
        {devices.map((d) => (
          <Fragment key={d.id}>
            <Dev i={ICON[d.kind]} name={d.name} notes={[platformLabel(d.platform), d.lastSeenAt ? `seen ${formatRelative(d.lastSeenAt)}` : ''].filter(Boolean).join(' · ')} may="Logged in to your account. Approves only for its own agents" on={d.lastSeenAt !== null && Date.now() - Date.parse(d.lastSeenAt) < 5 * 60_000}>
              {admin ? (
                <>
                  <Btn onClick={() => setNaming({ id: d.id, name: d.name, wrong: null })}>Rename</Btn>
                  <Btn kind="ghost" onClick={() => setSure(d.id)}>
                    Log Out
                  </Btn>
                </>
              ) : null}
            </Dev>
            {naming?.id === d.id ? (
              <form
                className={p('dv-ask')}
                onSubmit={(e) => {
                  e.preventDefault();
                  void rename();
                }}
              >
                <label className={p('dv-nm')}>
                  <span>Name</span>
                  <input value={naming.name} maxLength={80} autoFocus autoComplete="off" onChange={(e) => setNaming({ ...naming, name: e.target.value, wrong: null })} />
                </label>
                {naming.wrong ? <small className={p('errt')}>{naming.wrong}</small> : null}
                <span className={p('row g8')}>
                  <Btn kind="ghost" onClick={() => setNaming(null)}>
                    Cancel
                  </Btn>
                  <button className={p('btn white')}>Save</button>
                </span>
              </form>
            ) : null}
            {sure === d.id ? <Sure title={`Log out ${d.name}?`} note="It has to log in again before it can see your account" yes="Log Out" busy={busy} onNo={() => setSure(null)} onYes={() => void out(d)} /> : null}
          </Fragment>
        ))}
      </div>
      {list && list.status !== 'ready' ? (
        <Scard>
          {list.status === 'signed-out' ? (
            <Srow note="Then the other computers and phones on your account show here too" end={<Btn onClick={() => page('accounts')}>Log In</Btn>}>
              You aren’t logged in to lobstack.ai
            </Srow>
          ) : (
            <Srow note="Everything else keeps working on this computer" end={<Btn onClick={load}>Try Again</Btn>}>
              {list.status === 'offline' ? 'Can’t reach Lobstack right now' : 'The rest of your devices can’t be listed yet'}
            </Srow>
          )}
        </Scard>
      ) : null}
      <Sh3>Add a Device</Sh3>
      <div className={p('dv-add')}>
        <Add i="phone2" name="Add a Phone" note="Approve from anywhere with the Lobstack app" onClick={() => go('phone')} />
        <Add i="box" name="Add a Lobstack Computer" note="Runs your agents while this one is off" onClick={() => go('computer')} />
        {tele && !tele.chat ? <Add i="chat" name="Add Telegram" note="Approve in a private chat of your own" onClick={() => actions.setDrawer({ kind: 'connector_add', connectorKind: 'telegram' })} /> : null}
      </div>
      <Sh3>Approvals on Your Phone</Sh3>
      <Scard>
        {phone ? (
          <Srow note="After that, it waits here" end={<Pick label="How long one waits on your phone" value={phone.window} options={WAITS} disabled={!phone.available && !tele?.chat} onPick={(window) => void actions.phone('phone.setWindow', { window })} />}>
            How long one waits there
          </Srow>
        ) : (
          <Quiet>Asking…</Quiet>
        )}
      </Scard>
    </>
  );
}
const Add = ({ i, name, note, onClick }: { i: Glyph; name: string; note: string; onClick: () => void }): JSX.Element => (
  <button type="button" onClick={onClick}>
    <span className={p('dv-i')}>
      <G i={i} s={20} />
    </span>
    <span className={p('two grow')}>
      <span>{name}</span>
      <small className={p('muted')}>{note}</small>
    </span>
    <G i="chev_r" s={14} />
  </button>
);

/** Scan, Match, Done. The two screens show the same code before either trusts the other. */
export function AddPhone(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const go = useGo();
  const { phone } = state;
  const pairing = phone?.pairing ?? null;
  const [asked, setAsked] = useState(false);
  const [matched, setMatched] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const count = phone?.phones.length ?? 0;
  const [before] = useState(count);
  const onBack = (): void => go('devices');
  useEffect(() => void actions.phone('phone.status', {}), [actions]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (phone?.available && !pairing && !asked && !matched) {
      setAsked(true);
      void actions.phone('phone.pair', {});
    }
  }, [phone?.available, pairing, asked, matched, actions]);
  const cancel = async (): Promise<void> => {
    if (pairing && 'pairingId' in pairing) await actions.phone('phone.pairCancel', { pairingId: pairing.pairingId });
    onBack();
  };
  const url = pairing?.step === 'waiting' ? pairing.url : '';
  const code = useMemo(() => (url ? qrEncode(url) : null), [url]);
  const done = matched !== null && count > before;
  const step = done ? 2 : pairing && pairing.step !== 'waiting' && pairing.step !== 'failed' ? 1 : 0;
  const left = pairing?.step === 'waiting' ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;
  const box = code ? code.size + 8 : 0;
  return (
    <div className={p('dv-c')}>
      <ol className={p('dv-st')}>
        {['Scan', 'Match', 'Done'].map((name, i) => (
          <li key={name} className={p(i < step && 'ok', i === step && 'now')}>
            <i>{i < step || step === 2 ? <G i="check" s={11} w={2.6} /> : i + 1}</i>
            {name}
          </li>
        ))}
      </ol>
      {!phone ? (
        <div className={p('dv-mid')}>
          <span className={p('spin')} />
        </div>
      ) : !phone.available ? (
        <>
          <div className={p('dv-mid')}>
            <span className={p('dv-big')}>
              <G i="phone2" s={28} />
            </span>
            <b>Log in first</b>
            <p>{phone.reason}</p>
          </div>
          <div className={p('dv-f')}>
            <span className={p('grow')} />
            <Btn kind="ghost" onClick={onBack}>
              Cancel
            </Btn>
            <Btn kind="white" onClick={() => go('accounts')}>
              Go to Accounts
            </Btn>
          </div>
        </>
      ) : done ? (
        <>
          <div className={p('dv-mid')}>
            <span className={p('dv-big ok')}>
              <G i="check" s={28} w={2.2} />
            </span>
            <b>{matched} is paired</b>
            <div className={p('dv-can')}>
              {(
                [
                  [true, 'Approves emails, bookings and everyday work'],
                  [true, 'Sees each question, locked so only it can read it'],
                  [false, 'Payments stay on this computer'],
                ] as const
              ).map(([can, text]) => (
                <span key={text}>
                  <G i={can ? 'check' : 'x'} s={14} w={2} {...(can ? { c: 'var(--os-ok)' } : { c: 'var(--t3)' })} />
                  {text}
                </span>
              ))}
            </div>
          </div>
          <div className={p('dv-f')}>
            <span className={p('grow')} />
            <Btn kind="white" onClick={onBack}>
              Done
            </Btn>
          </div>
        </>
      ) : pairing?.step === 'failed' ? (
        <>
          <div className={p('dv-mid')}>
            <span className={p('dv-big')}>
              <G i="phone2" s={28} />
            </span>
            <b>That didn’t work</b>
            <p role="alert">{pairing.message}</p>
          </div>
          <div className={p('dv-f')}>
            <span className={p('grow')} />
            <Btn kind="ghost" onClick={() => void cancel()}>
              Cancel
            </Btn>
            <Btn kind="white" onClick={() => void actions.phone('phone.pair', {})}>
              Try Again
            </Btn>
          </div>
        </>
      ) : pairing && pairing.step !== 'waiting' ? (
        <>
          <div className={p('dv-mid')}>
            <span className={p('dv-big')}>
              <G i="phone2" s={28} />
            </span>
            <b>{pairing.label} wants to pair</b>
            <p>Does this code match the one on the phone?</p>
            <div className={p('dv-words')} aria-label={`Code ${pairing.code.split('').join(' ')}`}>
              {(pairing.code.replace(/\D/g, '').match(/.{1,3}/g) ?? [pairing.code]).map((part, i) => (
                <span key={i} className={p('num')}>
                  {part}
                </span>
              ))}
            </div>
          </div>
          <div className={p('dv-f')}>
            <small className={p('muted')}>If they differ, someone else may be trying</small>
            <span className={p('grow')} />
            <Btn kind="ghost" onClick={() => void cancel()}>
              They Don’t Match
            </Btn>
            <Btn
              kind="gold"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setMatched(pairing.label);
                void actions.phone('phone.pairConfirm', { pairingId: pairing.pairingId }).finally(() => setBusy(false));
              }}
            >
              Approve
            </Btn>
          </div>
        </>
      ) : (
        <>
          <div className={p('dv-scan')}>
            <span className={p('dv-qr')}>
              {code ? (
                <svg viewBox={`0 0 ${box} ${box}`} role="img" aria-label="Code for your phone’s camera" shapeRendering="crispEdges">
                  <path d={qrPath(code)} fill="currentColor" />
                </svg>
              ) : (
                <span className={p('spin')} />
              )}
            </span>
            <div className={p('dv-how')}>
              <b>Scan this with your phone</b>
              <ol>
                <li>Point your phone’s camera at it, and open the link</li>
                <li>Log in with {state.account?.account?.email ?? 'your account'}</li>
                <li>On an iPhone, add Lobstack to the Home Screen first, so it can notify you</li>
              </ol>
              {pairing?.step === 'waiting' && pairing.shortCode ? (
                <div className={p('dv-code')}>
                  <small className={p('muted')}>Or type this code at lobstack.ai/approve</small>
                  <span className={p('mono')}>{pairing.shortCode}</span>
                </div>
              ) : null}
              <small className={p('muted')}>
                {left > 0 ? (
                  <>
                    New code in{' '}
                    <span className={p('num')}>
                      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
                    </span>
                  </>
                ) : (
                  'Making a code…'
                )}
              </small>
            </div>
          </div>
          {phone.notifications === 'unavailable' ? <small className={p('muted')}>Your phone won’t buzz yet: notifications aren’t switched on at lobstack.ai. Open it on the phone to see what’s waiting</small> : null}
          <div className={p('dv-f')}>
            <span className={p('grow')} />
            <Btn onClick={() => void cancel()}>Cancel</Btn>
          </div>
        </>
      )}
    </div>
  );
}

/** Your agents on another computer that stays on. Nothing is saved until it has answered with the right key. */
export function AddComputer(): JSX.Element {
  const go = useGo();
  const onBack = (): void => go('devices');
  const actions = useActions();
  const desktop = isDesktopShell();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const connect = async (): Promise<void> => {
    if (!desktop) return setWrong('Open LobstackOS as an app to do this. A web browser can’t keep the key safely');
    setBusy(true);
    setWrong(null);
    try {
      const r = await probeDaemon(url, key);
      if (!r.ok) return setWrong(r.error);
      await shellSetRemoteDaemon(url.trim(), key.trim());
      setKey('');
      setStep(2);
    } catch (err) {
      setWrong(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const Step = ({ i, name, note }: { i: number; name: string; note: string }): JSX.Element => (
    <div className={p('dv-s', step > i || step >= 2 ? 'ok' : step === i && 'now')}>
      <i>{step > i || step >= 2 ? <G i="check" s={12} w={2.4} /> : i + 1}</i>
      <span className={p('two grow')}>
        <b>{name}</b>
        <small className={p('muted')}>{note}</small>
      </span>
    </div>
  );
  return (
    <form
      className={p('dv-c')}
      onSubmit={(e) => {
        e.preventDefault();
        if (step === 0) setStep(1);
        else void connect();
      }}
    >
      {Step({ i: 0, name: 'Start LobstackOS on it', note: 'On the computer that stays on, run Lobstack’s background service with --host. It shows an address and a key' })}
      {Step({ i: 1, name: 'Type its address and key', note: 'They are checked before anything is saved. The key is kept in this computer’s own safe place' })}
      {step === 1 ? (
        <>
          <label className={p('dv-nm')}>
            <span>Address</span>
            <input value={url} placeholder="wss://agents.example.com" autoFocus spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.target.value)} />
          </label>
          <label className={p('dv-nm')}>
            <span>Key</span>
            <input type="password" value={key} spellCheck={false} autoComplete="off" onChange={(e) => setKey(e.target.value)} />
          </label>
          {wrong ? (
            <small className={p('errt')} role="alert">
              {wrong}
            </small>
          ) : null}
        </>
      ) : null}
      {Step({ i: 2, name: step >= 2 ? 'Paired' : 'Pair', note: step >= 2 ? 'Close LobstackOS and open it again to see the agents there' : 'This window then shows the agents on that computer' })}
      <div className={p('dv-f')}>
        <span className={p('grow')} />
        {step >= 2 ? (
          <Btn
            kind="white"
            onClick={() => {
              actions.store.toast('info', 'Close LobstackOS and open it again to finish');
              onBack();
            }}
          >
            Done
          </Btn>
        ) : (
          <>
            <Btn onClick={onBack}>Cancel</Btn>
            <button className={p('btn white')} disabled={busy || (step === 1 && (!url.trim() || !key.trim()))}>
              {step === 0 ? 'Next' : busy ? 'Checking…' : 'Connect'}
            </button>
          </>
        )}
      </div>
    </form>
  );
}
