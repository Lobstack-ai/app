import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MethodResults, SavedLogin } from '@harness/core';
import { useActions } from '../../state/app.js';
import { copyText } from '../../lib/clipboard.js';
import { G, p } from '../p.js';
import { Btn, Link, Pick } from '../parts.js';
import { copySecret, useMyself } from './myself.js';
import { knownAs, SiteTile } from './sites.js';
import { strongPassword } from './strong.js';
import { whenDay } from './webText.js';

/** Passwords, over the Browser: the same saved logins as Settings › Passwords and Cards. */

type View = 'all' | 'keys' | 'issues' | 'gone';
type Gone = MethodResults['login.deleted'][number];
interface Form {
  /** The login whose password is changing. Null for a new one. */
  id: string | null;
  site: string;
  user: string;
  pw: string;
  err: string;
}

/** A login the way it is saved, so that a change of one thing leaves the rest as it was. */
const same = (l: SavedLogin): { id: string; site: string; username: string; includeSubdomains: boolean; allowUnattended: boolean } => ({ id: l.id, site: l.site, username: l.username, includeSubdomains: l.includeSubdomains, allowUnattended: l.allowUnattended });

export function Passwords({ onClose, onOpen, start }: { onClose: () => void; onOpen: (site: string) => void; /** Opened to add a login for a site. */ start?: string }): JSX.Element {
  const actions = useActions();
  const me = useMyself();
  const ask = actions.transport;
  const [logins, setLogins] = useState<readonly SavedLogin[] | null>(null);
  const [check, setCheck] = useState<{ weak: string[]; reused: string[] }>({ weak: [], reused: [] });
  const [gone, setGone] = useState<Gone[]>([]);
  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [seen, setSeen] = useState<{ id: string; password: string } | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const load = useCallback((): void => {
    void ask.request('login.list', {}).then((l) => setLogins([...l].sort((a, b) => knownAs(a.site).name.localeCompare(knownAs(b.site).name))), () => setLogins([]));
    void ask.request('login.check', {}).then(setCheck, () => undefined);
    void ask.request('login.deleted', {}).then(setGone, () => undefined);
  }, [ask]);
  useEffect(() => {
    load();
    return actions.listen('logins.changed', load);
  }, [actions, load]);
  useEffect(() => {
    if (!seen) return undefined;
    const t = setTimeout(() => setSeen(null), 15_000);
    return () => clearTimeout(t);
  }, [seen]);

  const all = logins ?? [];
  const issue = (l: SavedLogin): boolean => check.weak.includes(l.id) || check.reused.includes(l.id);
  const issues = all.filter(issue);
  const usual = useMemo(() => {
    const n = new Map<string, number>();
    for (const l of all) n.set(l.username, (n.get(l.username) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  }, [logins]);
  const add = (site = ''): void => setForm({ id: null, site, user: usual, pw: strongPassword(), err: '' });
  const begun = useRef(false);
  useEffect(() => {
    if (start === undefined || !logins || begun.current) return;
    begun.current = true;
    add(start);
  }, [logins, start]);

  const words = q.trim().toLowerCase();
  const shown = all.filter((l) => (view === 'issues' ? issue(l) : view === 'all') && (!words || `${l.site} ${knownAs(l.site).name} ${l.username}`.toLowerCase().includes(words)));
  const s = all.find((l) => l.id === sel);
  const go = (to: View): void => {
    setView(to);
    setSel(null);
    setForm(null);
    setSeen(null);
  };
  const toast = (text: string, act?: { label: string; run: () => void }): void => actions.store.toast('info', text, act);
  const failed = (err: unknown): void => actions.store.toast('warn', err instanceof Error ? err.message : 'That didn’t work');
  const password = (l: SavedLogin, then: (password: string) => void): void =>
    me.prove('Your PIN, to See a Password', `For ${l.username} on ${l.site}`, async (pin) => then((await ask.request('login.reveal', { id: l.id, ...(pin ? { pin } : {}) })).password));

  const save = (): void => {
    if (!form) return;
    const site = form.site.trim();
    const old = form.id ? all.find((l) => l.id === form.id) : undefined;
    const err = !form.id && !/^(https?:\/\/)?([\w-]+(\.[\w-]+)+|localhost)(:\d+)?/i.test(site) ? 'Type the website, like example.com' : !form.id && !form.user.trim() ? 'Type the name or email you log in with' : form.pw.length < 8 ? 'Use at least 8 characters' : '';
    if (err) return setForm({ ...form, err });
    void ask.request('login.save', old ? { ...same(old), password: form.pw } : { site, username: form.user.trim(), password: form.pw }).then(
      (l) => {
        setForm(null);
        setView('all');
        setSel(l.id);
        toast(old ? `${knownAs(l.site).name} has its new password` : 'Saved to Passwords');
        load();
      },
      (e: unknown) => setForm({ ...form, err: e instanceof Error ? e.message : 'That didn’t work' }),
    );
  };

  const nav = ([
    ['all', 'All', 'key', all.length],
    ['keys', 'Passkeys', 'lock', 0],
    ['issues', 'Security Checkup', 'warn', issues.length],
    ...(gone.length ? [['gone', 'Recently Deleted', 'trash', gone.length] as const] : []),
  ] as const).map(([k, name, i, n]) => (
    <button key={k} type="button" className={p('nav', view === k && 'on')} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}>
      <G i={i} s={15} />
      <span className={p('grow')}>{name}</span>
      <small className={p('muted num', k === 'issues' && n > 0 && 'amber')}>{n}</small>
    </button>
  ));

  let main: JSX.Element;
  if (form) {
    const old = form.id ? all.find((l) => l.id === form.id) : undefined;
    const field = (label: string, k: 'site' | 'user', hint: string): JSX.Element => (
      <label className={p('fld')}>
        <span>{label}</span>
        <input value={form[k]} placeholder={hint} autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus={k === 'site' && !form.site} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
      </label>
    );
    main = (
      <form
        className={p('pw-det pw-form')}
        id="pw-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <b style={{ fontSize: 16 }}>{old ? `New password for ${knownAs(old.site).name}` : 'Add a Login'}</b>
        {old ? (
          <ol className={p('pw-st')}>
            <li>
              Open {old.site} and find “change password” <Link onClick={() => onOpen(old.site)}>Open It</Link>
            </li>
            <li>Use this one there. It’s strong and easy to type</li>
          </ol>
        ) : (
          <>
            {field('Website', 'site', 'example.com')}
            {field('Username or email', 'user', 'you@example.com')}
          </>
        )}
        <label className={p('fld')}>
          <span>{old ? 'New password' : 'Password'}</span>
          <span className={p('pw-g')}>
            <input className={p('mono')} value={form.pw} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setForm({ ...form, pw: e.target.value })} />
            <Btn onClick={() => void copySecret(form.pw, copyText).then((ok) => ok && toast('Password copied'))}>Copy</Btn>
            <Btn onClick={() => setForm({ ...form, pw: strongPassword() })}>Make Another</Btn>
          </span>
        </label>
        {form.err ? (
          <small className={p('amb')} role="alert">
            {form.err}
          </small>
        ) : null}
        <div className={p('row g8')}>
          <span className={p('grow')} />
          <Btn onClick={() => setForm(null)}>Cancel</Btn>
          <Btn kind="white" type="submit">
            {old ? 'I Changed It There' : 'Save'}
          </Btn>
        </div>
      </form>
    );
  } else if (s) {
    const { name } = knownAs(s.site);
    const open = seen?.id === s.id ? seen.password : null;
    const [weak, reused] = [check.weak.includes(s.id), check.reused.includes(s.id)];
    const agents = (never: boolean): void => {
      void ask.request('login.save', { ...same(s), never }).then(() => {
        load();
        toast(never ? `Agents can’t ask to log in to ${name}` : `Agents ask you before logging in to ${name}`);
      }, failed);
    };
    main = (
      <div className={p('pw-det')}>
        <div className={p('row g12')}>
          <SiteTile site={s.site} size={44} />
          <span className={p('two grow')}>
            <b style={{ fontSize: 16 }}>{name}</b>
            <small className={p('muted')}>{s.site}</small>
          </span>
          <Btn kind="ghost sm" onClick={() => (setSel(null), setSeen(null))}>
            Done
          </Btn>
        </div>
        <div className={p('pw-f')}>
          <small className={p('muted')}>Username</small>
          <div className={p('row g8')}>
            <span className={p('grow mono')}>{s.username}</span>
            <Btn kind="ghost sm" onClick={() => void copyText(s.username).then((ok) => ok && toast('Username copied'))}>
              Copy
            </Btn>
          </div>
        </div>
        <div className={p('pw-f')}>
          <small className={p('muted')}>Password</small>
          <div className={p('row g8')}>
            <span className={p('grow mono')} data-secret>{open ?? '•'.repeat(14)}</span>
            <Btn kind="ghost sm" onClick={() => (open !== null ? setSeen(null) : password(s, (pw) => setSeen({ id: s.id, password: pw })))}>
              {open !== null ? 'Hide' : 'Show'}
            </Btn>
            <Btn kind="ghost sm" onClick={() => password(s, (pw) => void copySecret(pw, copyText).then((ok) => ok && toast('Password copied. It clears from the clipboard in 30 seconds')))}>
              Copy
            </Btn>
          </div>
          {weak || reused ? (
            <small className={p('pw-warn')}>
              <G i="warn" s={12} />
              {reused ? 'Used on another site too. ' : ''}
              {weak ? 'Easy to guess. ' : ''}
              <Link onClick={() => setForm({ id: s.id, site: s.site, user: s.username, pw: strongPassword(), err: '' })}>Change It</Link>
            </small>
          ) : null}
        </div>
        <div className={p('pw-f')}>
          <small className={p('muted')}>When an agent needs to log in here</small>
          <div className={p('seg')} role="group" aria-label="When an agent needs to log in here">
            <button type="button" className={p(!s.never && 'on')} aria-pressed={!s.never} onClick={() => s.never && agents(false)}>
              Ask Me Each Time
            </button>
            <button type="button" className={p(s.never && 'on')} aria-pressed={s.never === true} onClick={() => !s.never && agents(true)}>
              Never
            </button>
          </div>
          <small className={p('muted')}>LobstackOS fills it in. Agents never see this password, even when you say yes</small>
        </div>
        <small className={p('muted')}>{s.lastUsedAt ? `Last used ${whenDay(s.lastUsedAt)}` : 'Not used yet'}</small>
        <div className={p('row g8')}>
          <Btn
            kind="ghost sm"
            onClick={() =>
              void ask.request('login.remove', { id: s.id, keep: true }).then(() => {
                setSel(null);
                load();
                toast(`${name} login moved to Recently Deleted for 30 days`, { label: 'Undo', run: () => void ask.request('login.restore', { id: s.id }).then(load, failed) });
              }, failed)
            }
          >
            Delete
          </Btn>
        </div>
      </div>
    );
  } else {
    const none = view === 'keys' ? 'No passkeys on this computer yet' : view === 'issues' && !words ? null : words ? 'No logins match' : 'No logins yet. Save one here, or when you log in to a site';
    main = (
      <>
        {view === 'issues' ? (
          <div className={p('pw-chk')}>
            <b>{issues.length ? `${issues.length} ${issues.length === 1 ? 'login' : 'logins'} to fix` : 'Nothing to fix'}</b>
            <span className={p('muted')}>{check.reused.length ? `${check.reused.length === 2 ? 'Two' : 'Some'} use the same password. Change one and the other stays safe` : issues.length ? 'An easy password is the first one somebody tries' : 'No password here is easy to guess, or used twice'}</span>
          </div>
        ) : null}
        {view === 'gone' ? (
          <div className={p('pw-chk')}>
            <b>Recently Deleted</b>
            <span className={p('muted')}>Kept for 30 days, then gone for good. Agents can’t use them</span>
          </div>
        ) : null}
        <div className={p('pw-list')}>
          {view === 'gone'
            ? gone.map((l) => (
                <div key={l.id} className={p('pw-row')}>
                  <SiteTile site={l.site} />
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{knownAs(l.site).name}</span>
                    <small className={p('muted clip')}>{l.username}</small>
                  </span>
                  <Btn kind="sm" onClick={() => void ask.request('login.restore', { id: l.id }).then(() => (gone.length === 1 && go('all'), load(), toast(`${knownAs(l.site).name} login is back`)), failed)}>
                    Put Back
                  </Btn>
                </div>
              ))
            : shown.map((l) => (
                <button key={l.id} type="button" className={p('pw-row')} onClick={() => (setSel(l.id), setSeen(null))}>
                  <SiteTile site={l.site} />
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{knownAs(l.site).name}</span>
                    <small className={p('muted clip')}>{l.username}</small>
                  </span>
                  {issue(l) ? <span className={p('pw-dot')} title="Needs a look" /> : null}
                  <G i="chev_r" s={14} c="var(--t3)" />
                </button>
              ))}
          {logins && !shown.length && view !== 'gone' && none ? (
            <p className={p('muted')} style={{ padding: 16 }}>
              {none}
            </p>
          ) : null}
        </div>
        <div className={p('pw-foot')}>
          <Btn kind="subtle sm" onClick={() => add()}>
            <G i="plus" s={14} />
            <span>Add a Login</span>
          </Btn>
          <small className={p('muted')}>
            Encrypted on this computer. Cards and keys are in <Link onClick={() => actions.store.openSettings('logins')}>Settings</Link>
          </small>
        </div>
      </>
    );
  }

  return (
    <div className={p('bpop pwpop')}>
      <div className={p('pw')} role="dialog" aria-label="Passwords" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), form ? setForm(null) : onClose())}>
        <div className={p('pw-side')}>
          <div className={p('row g8')} style={{ padding: '2px 4px 10px' }}>
            <span className={p('pw-ic')}>
              <G i="key" s={16} />
            </span>
            <b className={p('grow')}>Passwords</b>
            <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
              <G i="x" s={14} />
            </Btn>
          </div>
          <label className={p('search')}>
            <G i="search" s={14} />
            <input
              value={q}
              placeholder="Search Passwords"
              aria-label="Search Passwords"
              autoComplete="off"
              autoFocus={start === undefined}
              onChange={(e) => {
                setQ(e.target.value);
                setSel(null);
                setForm(null);
              }}
            />
          </label>
          {nav}
          <div className={p('grow')} />
          <div className={p('pw-mgr')}>
            <small className={p('muted')}>Password manager</small>
            <Pick
              label="Password manager"
              value="lobstack"
              options={[
                ['lobstack', 'LobstackOS Passwords'],
                ['1password', '1Password'],
                ['bitwarden', 'Bitwarden'],
              ]}
              onPick={(v) => v !== 'lobstack' && actions.store.toast('warn', `${v === '1password' ? '1Password' : 'Bitwarden'} can’t fill in pages here yet, so LobstackOS Passwords stays on`)}
            />
          </div>
        </div>
        <div className={p('pw-main')}>{main}</div>
      </div>
      {me.sheet}
    </div>
  );
}
