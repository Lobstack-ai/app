import { Fragment, useEffect, useState } from 'react';
import { PIN_RE, personNameProblem, weakPin, type PersonView } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { lobstackAccount } from '../../../lib/lobstackSignIn.js';
import { copyText } from '../../../lib/clipboard.js';
import { formatRelative } from '../../../lib/format.js';
import { openSystemSettings, setLock, useLock, lockNow } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { mePrefs } from '../../prefs.js';
import { smaller } from '../../wallpaper.js';
import { lettersOf } from '../../shell/Launch.js';
import { LogIn } from './LogIn.js';
import { COLORS, Face, paint, useMe } from './me.js';
import { Ask, errorText, Field, Lead, Quiet, Scard, Sh3, Srow, useAsk, useGo } from './rows.js';
import { Words } from './Words.js';

/** Accounts: you, how you get in, and everybody else on this computer. */

/** What is wrong with a new PIN, before it is sent. */
export function pinProblem(a: string, b: string): string | null {
  if (!PIN_RE.test(a)) return 'A PIN is six digits';
  if (weakPin(a)) return 'That one is easy to guess. Pick another';
  return a === b ? null : 'Those two don’t match';
}

export function Accounts(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const go = useGo();
  const lock = useLock();
  const me = useMe();
  const [doing, setDoing] = useState<'me' | 'pin' | 'nopin' | 'words' | 'out' | null>(null);
  const [busy, setBusy] = useState(false);
  const login = lobstackAccount(state.provider, state.engine, state.auth);
  const inside = login.kind !== 'none';
  const logOut = async (): Promise<void> => {
    setBusy(true);
    const r = await actions.engineSignOut();
    setBusy(false);
    setDoing(null);
    if (!r.ok) actions.store.toast('warn', r.message);
    else actions.store.toast('info', 'Logged out of lobstack.ai. Your agents and files are still here');
  };
  const team = state.sharing.shared;
  const others = state.workspaces.length;
  return (
    <div className={p('pp')}>
      <div className={p('pp-you')}>
        <Face size={64} />
        <span className={p('two grow')}>
          <b>{me.name}</b>
          <small className={p('muted')}>{inside ? (me.again ? (me.email ?? 'This computer only') : me.line) : 'This computer only'}</small>
        </span>
        <Btn onClick={() => setDoing(doing === 'me' ? null : 'me')}>Edit</Btn>
        {inside && !me.again ? <Btn onClick={() => setDoing('out')}>Log Out</Btn> : <LogIn />}
      </div>
      {me.again ? (
        <div className={p('crow')} role="status">
          <span className={p('two grow')}>
            <span>Your Lobstack login has ended</span>
            <small className={p('muted')}>lobstack.ai no longer takes the login this computer has. Log in again and your account, team and sharing come back. Nothing here is lost</small>
          </span>
          <Btn kind="ghost" onClick={() => setDoing('out')}>
            Log Out
          </Btn>
        </div>
      ) : null}
      {inside && !me.again ? null : <LogIn panel again={me.again} />}
      {doing === 'out' ? (
        <Ask title="Log out of lobstack.ai?" yes="Log Out" busy={busy} onNo={() => setDoing(null)} onYes={() => void logOut()}>
          Your agents, files and receipts stay on this computer. Agents that think with Lobstack wait until you log in again
        </Ask>
      ) : null}
      {doing === 'me' ? <EditMe onClose={() => setDoing(null)} /> : null}
      {doing === 'pin' || doing === 'nopin' ? <Pin remove={doing === 'nopin'} onClose={() => setDoing(null)} /> : null}
      {doing === 'words' ? <Words onClose={() => setDoing(null)} /> : null}
      {login.kind === 'unverified' ? (
        <div className={p('crow')}>
          <span className={p('two grow')}>
            <span>Lobstack didn’t answer</span>
            <small className={p('muted')}>{login.detail || 'You are logged in, and it will try again by itself'}</small>
          </span>
          <Btn onClick={() => void actions.testProvider().then((r) => !r.ok && actions.store.toast('warn', r.message))}>Try Again</Btn>
        </div>
      ) : null}

      <Sh3>Logging In</Sh3>
      <Scard>
        <Srow
          note={lock?.hasPin ? 'Set. Also used to approve payments' : 'Not set. Anyone at this computer can open LobstackOS'}
          end={
            <>
              {lock?.hasPin ? (
                <Btn kind="ghost" onClick={() => setDoing('nopin')}>
                  Remove
                </Btn>
              ) : null}
              <Btn onClick={() => setDoing('pin')}>{lock?.hasPin ? 'Change' : 'Set a PIN'}</Btn>
            </>
          }
        >
          PIN
        </Srow>
        <Srow
          note={lock?.deviceCheck ? `${lock.deviceCheck} opens the lock screen too. It is kept only on this computer` : 'This computer has no way to know your face or finger'}
          end={
            <Btn onClick={() => void openSystemSettings(actions, 'people')} disabled={!lock?.deviceCheck}>
              Change
            </Btn>
          }
        >
          Your face
        </Srow>
        <Srow note="The 24 words that open your backups. Write them down once" end={<Btn onClick={() => setDoing('words')}>Show</Btn>}>
          Recovery words
        </Srow>
      </Scard>

      <People />
      <Lead>Each person has their own agents, files, plans and receipts. Nobody can see another person’s approvals</Lead>

      <Sh3>Your Company</Sh3>
      <Scard>
        <button type="button" className={p('crow tm-cl')} onClick={() => go('team')}>
          <G i="people" s={20} />
          <span className={p('two grow')}>
            <span>{state.workspace?.name?.trim() || 'Your company'}</span>
            <small className={p('muted')}>{team ? `Shared with ${team.team.name}` : 'Only you'}{others > 1 ? ` · ${others} companies here` : ''}</small>
          </span>
          <G i="chev_r" s={14} />
        </button>
      </Scard>
      <div className={p('row g8')} style={{ marginTop: 14 }}>
        <Btn kind="ghost" onClick={() => void lockNow(actions)}>
          Lock Now
        </Btn>
      </div>
    </div>
  );
}

function EditMe({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const me = useMe();
  const kept = mePrefs.get();
  const [name, setName] = useState(me.name);
  const [color, setColor] = useState(kept.color);
  const [photo, setPhoto] = useState(kept.photo);
  const [said, setSaid] = useState<string | null>(null);
  return (
    <form
      className={p('pp-box')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setSaid('Your name can’t be empty');
        mePrefs.set({ name: name.trim(), color, photo });
        actions.store.toast('info', 'Saved');
        onClose();
      }}
    >
      <div className={p('pp-pic')}>
        <Face size={56} letters={lettersOf(name)} color={color} photo={photo} />
        <span className={p('ob-swatch')}>
          {Array.from({ length: COLORS }, (_, i) => (
            <button
              key={i}
              type="button"
              className={p(color === i && !photo && 'on')}
              style={{ background: paint(i) }}
              aria-label={`Color ${i + 1}`}
              aria-pressed={color === i && !photo}
              onClick={() => {
                setColor(i);
                setPhoto('');
              }}
            />
          ))}
        </span>
        <label className={p('btn')}>
          Choose a Photo
          <input
            type="file"
            accept="image/*"
            className="os-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void smaller(f, 256).then(setPhoto, () => setSaid('Pick a picture file'));
            }}
          />
        </label>
      </div>
      <Field label="Name" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
      <Field label="Email" type="email" value={me.email ?? ''} placeholder="Log in to lobstack.ai to add it" readOnly note={me.email ? 'Your lobstack.ai account’s. Change it there' : ''} />
      {said ? (
        <small className={p('pp-err')} role="alert">
          {said}
        </small>
      ) : null}
      <div className={p('pp-btns')}>
        <Btn kind="ghost" onClick={onClose}>
          Cancel
        </Btn>
        <button className={p('btn white')}>Save</button>
      </div>
    </form>
  );
}

function Pin({ remove, onClose }: { remove: boolean; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const [now, setNow] = useState('');
  const [one, setOne] = useState('');
  const [two, setTwo] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const has = lock?.hasPin === true;
  const save = async (): Promise<void> => {
    const problem = remove ? null : pinProblem(one, two);
    if (problem) return setSaid(problem);
    setBusy(true);
    try {
      setLock(await actions.transport.request('lock.setPin', { pin: remove ? null : one, ...(has ? { current: now } : {}) }));
      actions.store.toast('info', remove ? 'Your PIN is gone. The lock screen opens with a press' : has ? 'PIN changed' : 'Your PIN is set');
      onClose();
    } catch (err) {
      setSaid(errorText(err));
      setNow('');
      setBusy(false);
    }
  };
  const digits = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/\D/g, ''));
  const kind = { type: 'password', inputMode: 'numeric', maxLength: 6 } as const;
  return (
    <form
      className={p('pp-box')}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {remove ? (
        <>
          <b>Remove Your PIN?</b>
          <p className={p('muted')}>Anyone at this computer could open LobstackOS, and send money from your wallet without being asked for it</p>
        </>
      ) : null}
      {has ? <Field label="PIN you use now" {...kind} autoFocus value={now} onChange={digits(setNow)} /> : null}
      {remove ? null : (
        <>
          <Field label="New 6-digit PIN" {...kind} autoFocus={!has} value={one} onChange={digits(setOne)} />
          <Field label="Type it again" {...kind} value={two} onChange={digits(setTwo)} />
        </>
      )}
      {said ? (
        <small className={p('pp-err')} role="alert">
          {said}
        </small>
      ) : null}
      {!remove && !has ? <small className={p('muted')}>If you forget it, this computer’s own account can clear it. Lobstack can’t</small> : null}
      <div className={p('pp-btns')}>
        <Btn kind="ghost" onClick={onClose}>
          Cancel
        </Btn>
        <button className={p('btn white')} disabled={busy}>
          {remove ? 'Remove' : 'Save'}
        </button>
      </div>
    </form>
  );
}

const ROLES = [
  ['admin', 'Admin', 'Can install apps, add people and change rules for everyone'],
  ['member', 'Standard', 'Has their own agents, files and rules. Can’t change anyone else’s'],
] as const;

/** On a shared server, the people it lets in. On your own computer, its other accounts, which only the system may add or remove. */
export function People({ initial = null, token = null }: { initial?: { owner: string; people: PersonView[] } | null; token?: { name: string; token: string } | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { access } = state;
  const shared = Boolean(access) && (state.storage?.remote === true || access?.shared === true);
  const here = useAsk('machine.people', {}).got?.people ?? [];
  const [list, setList] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('member');
  const [said, setSaid] = useState<string | null>(null);
  const [made, setMade] = useState(token);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (): Promise<void> => actions.listPeople().then(setList);
  useEffect(() => {
    if (shared) void load();
  }, [shared]);
  const admin = !shared || access?.you.role === 'admin';
  const system = (): void => {
    actions.store.toast('info', 'Accounts are added and removed in the computer’s own settings');
    void openSystemSettings(actions, 'people');
  };
  const add = async (): Promise<void> => {
    const problem = personNameProblem(name);
    if (problem) return setSaid(problem);
    setBusy(true);
    const r = await actions.addPerson(name.trim(), role);
    setBusy(false);
    if (!r.ok) return setSaid(r.message);
    setMade({ name: r.name, token: r.token });
    setAdding(false);
    setName('');
    void load();
  };
  const remove = async (who: string): Promise<void> => {
    setBusy(true);
    const ok = await actions.removePerson(who);
    setBusy(false);
    setRemoving(null);
    if (ok) actions.store.toast('info', `${who} was removed`);
    void load();
  };
  const rows = shared
    ? (list?.people ?? []).filter((x) => x.name.toLowerCase() !== access?.you.name.toLowerCase()).map((x) => ({ name: x.name, note: x.lastUsedAt ? `Here ${formatRelative(x.lastUsedAt)}` : 'Hasn’t logged in yet', role: x.role === 'admin' ? 'Admin' : 'Standard' }))
    : here.map((x) => ({ name: x.name, note: 'Has an account on this computer', role: x.admin ? 'Admin' : 'Standard' }));
  return (
    <>
      <div className={p('sh3 pp-sh')}>
        <span className={p('grow')}>Other People</span>
        {admin && !adding && !made ? (
          <Btn onClick={() => (shared ? setAdding(true) : system())}>
            <G i="plus" s={14} />
            Add a Person
          </Btn>
        ) : null}
      </div>
      <Scard>
        {rows.length === 0 ? <Quiet>Only you</Quiet> : null}
        {rows.map((x, i) => (
          <Fragment key={x.name}>
            <div className={p('crow')}>
              <Face size={36} letters={lettersOf(x.name)} color={(i % 5) + 1 === 5 ? 0 : (i % 5) + 1} photo="" />
              <span className={p('two grow')}>
                <span>{x.name}</span>
                <small>{x.note}</small>
              </span>
              <small className={p('muted')}>{x.role}</small>
              {admin ? (
                <Btn kind="ghost" onClick={() => (shared ? setRemoving(x.name) : system())}>
                  Remove
                </Btn>
              ) : null}
            </div>
            {removing === x.name ? (
              <Ask title={`Remove ${x.name}?`} yes="Remove" busy={busy} onNo={() => setRemoving(null)} onYes={() => void remove(x.name)}>
                Their key stops working and any window they have open closes
              </Ask>
            ) : null}
          </Fragment>
        ))}
        {admin ? null : <Quiet>Only an admin can add or remove people</Quiet>}
      </Scard>
      {made ? (
        <div className={p('pp-box')} data-secret>
          <div className={p('pp-you flat')}>
            <Face size={44} letters={lettersOf(made.name)} color={1} photo="" />
            <span className={p('two grow')}>
              <b>{made.name} can log in now</b>
              <small className={p('muted')}>Send them this key privately. It is shown only once, and they paste it in Devices, under Add a Lobstack Computer</small>
            </span>
          </div>
          <code className={p('mono')}>
            {made.token}
          </code>
          <div className={p('pp-btns')}>
            <Btn kind="ghost" onClick={() => void copyText(made.token).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? 'Copied' : 'It could not be copied'))}>
              Copy
            </Btn>
            <Btn kind="white" onClick={() => setMade(null)}>
              Done
            </Btn>
          </div>
        </div>
      ) : null}
      {adding ? (
        <form
          className={p('pp-box')}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <b>Add a Person</b>
          <Field label="Their name" value={name} placeholder="First and last name" maxLength={32} autoFocus onChange={(e) => setName(e.target.value)} />
          <div className={p('pp-rl')} role="radiogroup" aria-label="What they can do">
            {ROLES.map(([id, title, note]) => (
              <button key={id} type="button" role="radio" aria-checked={role === id} className={p(role === id && 'on')} onClick={() => setRole(id)}>
                <i />
                <span className={p('two')}>
                  <b>{title}</b>
                  <small className={p('muted')}>{note}</small>
                </span>
              </button>
            ))}
          </div>
          {said ? (
            <small className={p('pp-err')} role="alert">
              {said}
            </small>
          ) : null}
          <div className={p('pp-btns')}>
            <Btn
              kind="ghost"
              onClick={() => {
                setAdding(false);
                setSaid(null);
              }}
            >
              Cancel
            </Btn>
            <button className={p('btn white')} disabled={busy}>
              Add
            </button>
          </div>
        </form>
      ) : null}
    </>
  );
}
