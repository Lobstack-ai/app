import { useCallback, useEffect, useRef, useState } from 'react';
import { isSharedAdmin, type MoneySpending, type PackImportSummary, type SharedAvailable, type SharedMembers, type SharedRole, type SharedTeam } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { imageToLogo } from '../../../lib/avatarImage.js';
import { openUrl } from '../../../lib/openUrl.js';
import { afterLines, countWords, KIND_TAG } from '../../../lib/packWords.js';
import { parseEmails, ROLE_MEANS, ROLE_WORD, sharingStatus } from '../../../lib/sharing.js';
import { useLock } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { lettersOf } from '../../shell/Launch.js';
import { LogIn } from './LogIn.js';
import { Face, useMe } from './me.js';
import { Ask, errorText, Field, Tog, useGo } from './rows.js';
import { usd } from './Spending.js';

/** Accounts › Team: the company, who shares it, its rules, and agents to and from a file. */

const Row = ({ children, note, end, lead, className }: { children: React.ReactNode; note?: React.ReactNode; end?: React.ReactNode; lead?: React.ReactNode; className?: string }): JSX.Element => (
  <div className={p('gl-r', className)}>
    {lead}
    <span className={p('two grow')}>
      <span>{children}</span>
      {note ? <small className={p('muted')}>{note}</small> : null}
    </span>
    {end}
  </div>
);

export function Team(): JSX.Element {
  const state = useAppState();
  const { shared } = state.sharing;
  return (
    <div className={p('tm')}>
      {shared ? <Members /> : <Alone />}
      <Rules />
      <Company />
      <Files />
      {shared ? <Leave /> : null}
    </div>
  );
}

/** Not shared yet: share with a team, or take one that was shared with you. */
function Alone(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const go = useGo();
  const { signedIn } = state.sharing;
  const [teams, setTeams] = useState<SharedTeam[] | null>(null);
  const [offers, setOffers] = useState<SharedAvailable[]>([]);
  const [team, setTeam] = useState('');
  const [open, setOpen] = useState(false);
  const [invite, setInvite] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!signedIn) return undefined;
    let live = true;
    void actions.sharedAvailable().then((l) => live && setOffers(l ?? []));
    return () => {
      live = false;
    };
  }, [actions, signedIn]);
  const start = async (): Promise<void> => {
    setOpen(true);
    const r = await actions.sharedTeams();
    if (!r.ok) return setSaid(r.message);
    setTeams(r.teams);
    setTeam(r.teams.find((t) => t.canShare)?.id ?? '');
  };
  const share = async (): Promise<void> => {
    const { emails, bad } = parseEmails(invite);
    if (bad.length > 0) return setSaid(`That email doesn’t look right: ${bad.join(', ')}`);
    setBusy(true);
    const r = await actions.startSharing(team, emails);
    setBusy(false);
    if (!r.ok) setSaid(r.message);
    else actions.store.toast('info', 'Shared. Your team gets the same agents');
  };
  const name = state.workspace?.name?.trim() || 'your company';
  return (
    <>
      <div className={p('gl tm-e')}>
        <Row lead={<G i="people" s={18} />} note={signedIn ? 'Share it, and your team gets the same agents, skills and automations. Conversations and logins stay on each computer' : 'Log in to lobstack.ai first, so it knows which team you are in'} end={open ? null : signedIn ? <Btn kind="white" onClick={() => void start()}>Share With a Team</Btn> : <Btn onClick={() => go('accounts')}>Log In</Btn>}>
          You aren’t in a team
        </Row>
        {open && teams && teams.length === 0 ? (
          <Row note="Make one on lobstack.ai, then come back and share with it" end={<Btn onClick={() => void openUrl('https://www.lobstack.ai/dashboard/settings').catch(() => undefined)}>Open lobstack.ai</Btn>}>
            You have no team there yet
          </Row>
        ) : null}
        {open && !teams && !said ? (
          <Row lead={<span className={p('spin')} />}>Finding your teams…</Row>
        ) : null}
        {open && teams && teams.length > 0 ? (
          <form
            className={p('pp-box in')}
            onSubmit={(e) => {
              e.preventDefault();
              void share();
            }}
          >
            <b>Share {name}?</b>
            <p className={p('muted')}>Your team gets its agents, skills, templates and automations, which arrive switched off. Logins, conversations, approvals and what agents remember stay on this computer</p>
            <div className={p('pp-rl')} role="radiogroup" aria-label="Your team">
              {teams.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={team === t.id} disabled={!t.canShare} className={p(team === t.id && 'on')} onClick={() => setTeam(t.id)}>
                  <i />
                  <span className={p('two')}>
                    <b>{t.name}</b>
                    <small className={p('muted')}>{t.canShare ? ROLE_WORD[t.role] : 'Only an owner or admin can share with it'}</small>
                  </span>
                </button>
              ))}
            </div>
            <Field label="Invite by email" value={invite} placeholder="Optional. More than one is fine" onChange={(e) => setInvite(e.target.value)} />
            {said ? (
              <small className={p('pp-err')} role="alert">
                {said}
              </small>
            ) : null}
            <div className={p('pp-btns')}>
              <Btn kind="ghost" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Btn>
              <button className={p('btn white')} disabled={busy || !team}>
                Share
              </button>
            </div>
          </form>
        ) : said && open ? (
          <Row lead={<G i="warn" s={18} c="var(--amber)" />}>{said}</Row>
        ) : null}
      </div>
      {offers.length > 0 ? (
        <>
          <div className={p('sh3')}>Shared With You</div>
          <div className={p('gl')}>
            {offers.map((o) => (
              <Row
                key={o.id}
                note={`${o.team.name} · shared by ${o.createdBy} · ${o.items === 1 ? '1 thing' : `${o.items} things`}`}
                end={
                  <Btn
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void actions.addShared(o.id, o.name).finally(() => setBusy(false));
                    }}
                  >
                    Add
                  </Btn>
                }
              >
                {o.name}
              </Row>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

const CAN: Record<SharedRole, string> = {
  owner: 'Sets the rules, and everything below',
  admin: 'Can share, invite and stop sharing',
  member: 'Has their own agents. Can’t approve for others',
  viewer: 'Gets changes, and makes none',
};

function Members(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { sharing } = state;
  const shared = sharing.shared!;
  const me = useMe();
  const [people, setPeople] = useState<SharedMembers | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'member' | 'admin' | 'viewer'>('member');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (): Promise<void> => {
    const r = await actions.sharedMembers();
    setProblem(r.ok ? null : r.message);
    if (r.ok) setPeople(r.members);
  }, [actions]);
  /* And again once they have logged in. */
  useEffect(() => void load(), [load, me.again]);
  /* The answer to all of it is logging in, so that is the button, not trying what can't work. */
  const out = me.again || /^Log In with Lobstack/.test(problem ?? '');
  const invite = async (): Promise<void> => {
    if (parseEmails(email).emails.length !== 1) return setSaid('That email doesn’t look right');
    setBusy(true);
    const r = await actions.inviteToShared(email.trim(), role);
    setBusy(false);
    if (!r.ok) return setSaid(r.message);
    actions.store.toast('info', r.emailDelivered ? `Invited ${email.trim()}` : `Invited ${email.trim()}. The email didn’t go, so send them the link from lobstack.ai`);
    setInviting(false);
    setEmail('');
    void load();
  };
  return (
    <>
      <div className={p('sh3 pp-sh')}>
        <span className={p('grow')}>People at {shared.team.name}</span>
        {people?.canInvite && !inviting ? (
          <Btn onClick={() => setInviting(true)}>
            <G i="plus" s={14} />
            Invite Someone
          </Btn>
        ) : null}
      </div>
      <div className={p('gl')}>
        {problem ? (
          <Row lead={<G i="warn" s={18} c="var(--amber)" />} {...(out ? { note: 'lobstack.ai no longer takes the login this computer has' } : {})} end={out ? <LogIn /> : <Btn onClick={() => void load()}>Try Again</Btn>}>
            {out ? 'Log in to Lobstack again to see your team' : problem}
          </Row>
        ) : null}
        {!people && !problem ? <Row lead={<span className={p('spin')} />}>Asking lobstack.ai…</Row> : null}
        {people?.members.map((m, i) => (
          <Row key={`${m.name}${m.email ?? ''}`} lead={m.you ? <Face size={32} /> : <Face size={32} letters={lettersOf(m.name)} color={i % 5} photo="" />} note={[m.email, CAN[m.role]].filter(Boolean).join(' · ')} end={<small className={p('muted')}>{ROLE_WORD[m.role]}</small>}>
            {m.name}
            {m.you ? <span className={p('muted')}> (you)</span> : null}
          </Row>
        ))}
        {people?.invites.map((i) => (
          <Row key={i.email} lead={<Face size={32} letters="@" color={5} photo="" />} note="Invited. Hasn’t joined yet" end={<small className={p('muted')}>{ROLE_WORD[i.role as SharedRole] ?? i.role}</small>}>
            {i.email}
          </Row>
        ))}
        {inviting ? (
          <form
            className={p('gl-r tm-inv')}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void invite();
            }}
          >
            <input type="email" placeholder="Their email" aria-label="Their email" autoComplete="off" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
            <Pick
              label="What they can do"
              value={role}
              options={[
                ['member', 'Member'],
                ['viewer', 'Can Look'],
                ['admin', 'Admin'],
              ]}
              onPick={setRole}
            />
            {said ? <small className={p('amb')}>{said}</small> : null}
            <Btn kind="ghost" onClick={() => setInviting(false)}>
              Cancel
            </Btn>
            <button className={p('btn white')} disabled={busy}>
              Invite
            </button>
          </form>
        ) : null}
        {out ? <LogIn panel again /> : null}
        <Row note="Changed on lobstack.ai, in your team’s settings" end={<Btn kind="ghost" onClick={() => void openUrl('https://www.lobstack.ai/dashboard/settings').catch(() => undefined)}>Open lobstack.ai</Btn>}>
          What each person can do
        </Row>
      </div>
      <div className={p('sh3')}>In Step</div>
      <div className={p('gl')}>
        <Row note={`You ${ROLE_MEANS[shared.role]}. A teammate’s change can never make an agent here ask you less`} end={<Btn disabled={busy || out || shared.syncing} onClick={() => { setBusy(true); void actions.syncShared().finally(() => setBusy(false)); }}>Check Now</Btn>}>
          {out ? 'Paused until you log in' : sharingStatus(sharing)}
        </Row>
        {sharing.needs.map((n) => (
          <Row key={n} lead={<G i="warn" s={18} c="var(--amber)" />}>
            {n}
          </Row>
        ))}
        {sharing.suggestions.map((s) => (
          <Row
            key={s.id}
            note="Your call. It stays as it is here unless you say so"
            end={
              <>
                <Btn kind="ghost" onClick={() => void actions.answerSuggestion(s.id, false)}>
                  {s.keepLabel}
                </Btn>
                <Btn onClick={() => void actions.answerSuggestion(s.id, true)}>{s.applyLabel}</Btn>
              </>
            }
          >
            {s.message}
          </Row>
        ))}
      </div>
    </>
  );
}

const DAY = [100, 250, 500, 1000, 2500, 5000];
/** The rules the service really holds everyone to. */
function Rules(): JSX.Element {
  const actions = useActions();
  const go = useGo();
  const lock = useLock();
  const [s, setS] = useState<MoneySpending | null>(null);
  const [raise, setRaise] = useState<number | null>(null);
  const [pin, setPin] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => void actions.ask('money.spending', {}).then(setS), [actions]);
  const set = async (dayUsd: number, withPin?: string): Promise<void> => {
    try {
      setS(await actions.transport.request('money.limit', { dayUsd, ...(withPin ? { pin: withPin } : {}) }));
      setRaise(null);
      setPin('');
      setSaid(null);
      actions.store.toast('info', `Agents can send up to ${usd(dayUsd, 0)} a day`);
    } catch (err) {
      setSaid(errorText(err));
      setPin('');
      if (!withPin) actions.store.toast('warn', errorText(err));
    }
  };
  const says = (text: string): void => actions.store.toast('info', text);
  const limit = s?.limitUsd ?? 0;
  return (
    <>
      <div className={p('sh3')}>Two People</div>
      <div className={p('gl')}>
        <Row
          note="You can’t be your own second yes, and an agent can never be one"
          end={
            <Pick
              label="Payments that need a second yes"
              value="0"
              options={[['0', 'Off'], ...[250, 500, 1000, 2500].map((n) => [String(n), `Over ${usd(n, 0)}`] as const)]}
              onPick={(v) => v !== '0' && says('A second person’s yes isn’t ready yet. Until it is, every payment to someone new needs yours')}
            />
          }
        >
          Payments that need a second yes
        </Row>
      </div>
      <div className={p('sh3 pp-sh')}>
        <span className={p('grow')}>Company Rules</span>
        <Btn onClick={() => go('permissions')}>
          <G i="plus" s={14} />
          Add a Rule
        </Btn>
      </div>
      <p className={p('muted tm-l')}>No agent can go past these. Loosening one needs your PIN</p>
      <div className={p('gl')}>
        {s ? (
          <div className={p('gl-r tm-ru')}>
            <span className={p('two grow')}>
              <span className={p('tm-se')}>
                Agents together send no more than{' '}
                <Pick
                  label="Most agents can send in a day"
                  value={String(limit)}
                  options={[...new Set([...DAY, limit])].sort((a, b) => a - b).map((n) => [String(n), usd(n, Number.isInteger(n) ? 0 : 2)] as const)}
                  onPick={(v) => {
                    const n = Number(v);
                    if (n > limit && lock?.hasPin) setRaise(n);
                    else if (n !== limit) void set(n);
                  }}
                />{' '}
                a day
              </span>
              <small className={p('muted')}>{s.todayUsd > 0 ? `${usd(s.todayUsd)} sent today` : 'On. Nothing sent today'}</small>
            </span>
          </div>
        ) : null}
        {raise !== null ? (
          <form
            className={p('pp-box in')}
            onSubmit={(e) => {
              e.preventDefault();
              void set(raise, pin);
            }}
          >
            <b>Raise it to {usd(raise, 0)} a day?</b>
            <Field label="Your PIN" type="password" inputMode="numeric" maxLength={6} autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
            {said ? (
              <small className={p('pp-err')} role="alert">
                {said}
              </small>
            ) : null}
            <div className={p('pp-btns')}>
              <Btn kind="ghost" onClick={() => setRaise(null)}>
                Cancel
              </Btn>
              <button className={p('btn white')} disabled={pin.length < 6}>
                Raise It
              </button>
            </div>
          </form>
        ) : null}
        {['Paying someone new needs your yes', 'Deleting something for good needs your yes'].map((rule) => (
          <div key={rule} className={p('gl-r tm-ru')}>
            <span className={p('two grow')}>
              <span className={p('tm-se')}>{rule}</span>
              <small className={p('muted')}>Always on</small>
            </span>
            <Tog on label={rule} onChange={() => says('That one can’t be turned off')} />
          </div>
        ))}
      </div>
    </>
  );
}

/** Its name, the logo on what agents export, and who their work is billed to. */
function Company(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const w = state.workspace;
  const [name, setName] = useState(w?.name ?? '');
  const [bill, setBill] = useState(w?.billTo ?? '');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => setName(w?.name ?? ''), [w?.name]);
  useEffect(() => setBill(w?.billTo ?? ''), [w?.billTo]);
  const enter = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') e.currentTarget.blur();
  };
  const logo = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    try {
      await actions.updateWorkspace({ logo: await imageToLogo(f) });
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
  };
  return (
    <>
      <div className={p('sh3')}>The Company</div>
      <div className={p('gl')}>
        <Row
          end={
            <input
              className="os-in"
              aria-label="Company name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={enter}
              onBlur={() => {
                if (!name.trim()) setName(w?.name ?? '');
                else if (name.trim() !== w?.name) void actions.updateWorkspace({ name: name.trim() });
              }}
            />
          }
        >
          Name
        </Row>
        <Row
          note="At the top of every document your agents make"
          lead={w?.logo ? <img className="os-logo" src={w.logo} alt="" /> : undefined}
          end={
            <>
              {w?.logo ? (
                <Btn kind="ghost" onClick={() => void actions.updateWorkspace({ logo: null })}>
                  Remove
                </Btn>
              ) : null}
              <Btn onClick={() => file.current?.click()}>{w?.logo ? 'Change' : 'Choose a Picture'}</Btn>
              <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="os-file"
                tabIndex={-1}
                onChange={(e) => {
                  void logo(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </>
          }
        >
          Logo
        </Row>
        <Row
          note="Who your agents’ work is for, on every job and in Work"
          end={
            <input
              className="os-in"
              aria-label="Bill to"
              placeholder="No client"
              value={bill}
              maxLength={60}
              onChange={(e) => setBill(e.target.value)}
              onKeyDown={enter}
              onBlur={() => bill.trim() !== (w?.billTo ?? '') && void actions.updateWorkspace({ billTo: bill.trim() || null })}
            />
          }
        >
          Bill to
        </Row>
      </div>
    </>
  );
}

/** Agents to and from a file, with no account at all. What would change is shown before anything does. */
function Files(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  const [picking, setPicking] = useState(false);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [knowledge, setKnowledge] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ text: string; file: string; summary: PackImportSummary } | null>(null);
  const [yes, setYes] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<PackImportSummary | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const flip = (set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  const chosen = bots.filter((b) => !left.has(b.id));
  const save = async (): Promise<void> => {
    setBusy(true);
    const r = await actions.exportPack(chosen.length === bots.length ? { knowledge } : { botIds: chosen.map((b) => b.id), knowledge });
    setBusy(false);
    if (!r) return;
    setPicking(false);
    actions.store.toast('info', `Saved ${r.filename}`);
  };
  const read = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    setDone(null);
    const text = await f.text();
    const r = await actions.previewPack(text);
    if (!r.ok) return actions.store.toast('warn', r.problem);
    setYes(new Set());
    setOpen({ text, file: f.name, summary: r.summary });
  };
  const add = async (): Promise<void> => {
    if (!open) return;
    setBusy(true);
    const r = await actions.importPack(open.text, [...yes]);
    setBusy(false);
    if (!r) return;
    setOpen(null);
    setDone(r);
  };
  const s = open?.summary;
  const news = s?.entries.filter((e) => e.action === 'add' || e.action === 'update') ?? [];
  const after = done ? afterLines(done) : [];
  return (
    <>
      <div className={p('sh3')}>Agents and Files</div>
      <div className={p('gl')}>
        <Row note="For a teammate, or another computer. Never logins, conversations or what agents know about you" end={picking ? null : <Btn disabled={bots.length === 0} onClick={() => setPicking(true)}>Save to a File…</Btn>}>
          Save your agents
        </Row>
        {picking ? (
          <div className={p('pp-box in')}>
            <b>Which ones?</b>
            <div>
              {bots.map((b) => (
                <div key={b.id} className={p('crow')}>
                  <span className={p('grow')}>{b.name}</span>
                  <Tog on={!left.has(b.id)} label={b.name} onChange={(on) => setLeft(flip(left, b.id, !on))} />
                </div>
              ))}
              <div className={p('crow')}>
                <span className={p('two grow')}>
                  <span>What they know about your company</span>
                  <small>The knowledge page</small>
                </span>
                <Tog on={knowledge} label="What they know about your company" onChange={setKnowledge} />
              </div>
            </div>
            <div className={p('pp-btns')}>
              <Btn kind="ghost" onClick={() => setPicking(false)}>
                Cancel
              </Btn>
              <Btn kind="white" disabled={busy || chosen.length === 0} onClick={() => void save()}>
                Save
              </Btn>
            </div>
          </div>
        ) : null}
        <Row
          note="You see every change first, and nothing gets looser unless you choose it"
          end={
            open ? null : (
              <>
                <Btn onClick={() => file.current?.click()}>Open a File…</Btn>
                <input
                  ref={file}
                  type="file"
                  accept=".json,application/json"
                  className="os-file"
                  tabIndex={-1}
                  onChange={(e) => {
                    void read(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </>
            )
          }
        >
          Bring agents in
        </Row>
        {open && s ? (
          <div className={p('pp-box in')}>
            <b>From “{s.source.name || 'another company'}”</b>
            <p className={p('muted')}>{[open.file, s.source.exportedBy ? `saved by ${s.source.exportedBy}` : '', new Date(s.source.exportedAt).toLocaleDateString()].filter(Boolean).join(' · ')}</p>
            <div>
              {news.map((e) => (
                <div key={e.itemId} className={p('crow')}>
                  <span className={p('two grow')}>
                    <span>{e.name}</span>
                    <small>{[KIND_TAG[e.kind], e.action === 'add' ? 'new' : 'will change', e.detail].filter(Boolean).join(' · ')}</small>
                  </span>
                </div>
              ))}
              {s.suggestions.map((x) => (
                <div key={x.id} className={p('crow')}>
                  <span className={p('two grow')}>
                    <span>{x.message}</span>
                    <small>{yes.has(x.id) ? x.applyLabel : x.keepLabel}</small>
                  </span>
                  <Tog on={yes.has(x.id)} label={x.applyLabel} onChange={(on) => setYes(flip(yes, x.id, on))} />
                </div>
              ))}
              {afterLines(s).map((line) => (
                <div key={line} className={p('crow muted sm')}>
                  {line}
                </div>
              ))}
            </div>
            <div className={p('pp-btns')}>
              <Btn kind="ghost" disabled={busy} onClick={() => setOpen(null)}>
                Cancel
              </Btn>
              <Btn kind="white" disabled={busy || news.length + s.suggestions.length === 0} onClick={() => void add()}>
                {news.length + s.suggestions.length === 0 ? 'Nothing New to Add' : 'Add'}
              </Btn>
            </div>
          </div>
        ) : null}
        {done ? (
          <Row note={after.join('. ')} lead={<G i="check" s={18} />} end={<Btn kind="ghost" onClick={() => setDone(null)}>Done</Btn>}>
            Added {countWords(done.entries.filter((e) => e.action === 'add' || e.action === 'update'))}
          </Row>
        ) : null}
      </div>
    </>
  );
}

function Leave(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const shared = state.sharing.shared!;
  const [sure, setSure] = useState<'leave' | 'stop' | null>(null);
  const [busy, setBusy] = useState(false);
  const end = async (): Promise<void> => {
    setBusy(true);
    await (sure === 'stop' ? actions.stopSharing() : actions.leaveShared());
    setBusy(false);
    setSure(null);
  };
  return (
    <>
      <div className={p('sh3')}>Leaving</div>
      <div className={p('gl')}>
        <Row
          note="Either way, everyone keeps a copy of these agents on their own computer"
          end={
            <>
              <Btn onClick={() => setSure('leave')}>Leave…</Btn>
              {isSharedAdmin(shared.role) ? <Btn onClick={() => setSure('stop')}>Stop Sharing…</Btn> : null}
            </>
          }
        >
          {isSharedAdmin(shared.role) ? 'Leave, or stop sharing for everyone' : `Leave ${shared.team.name}`}
        </Row>
        {sure ? (
          <Ask title={sure === 'stop' ? `Stop sharing with ${shared.team.name}?` : `Leave ${shared.name}?`} yes={sure === 'stop' ? 'Stop Sharing' : 'Leave'} busy={busy} onNo={() => setSure(null)} onYes={() => void end()}>
            {sure === 'stop' ? 'Nobody gets changes after this' : 'This computer keeps its copy and stops getting changes'}
          </Ask>
        ) : null}
      </div>
    </>
  );
}
