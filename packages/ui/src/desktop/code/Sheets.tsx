import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CodeBranch, CodeChanged, CodeEntry, CodeGitHub, CodeProject, CodePull, Connector } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { copyText } from '../../lib/clipboard.js';
import { formatRelative } from '../../lib/format.js';
import { openUrl } from '../../lib/openUrl.js';
import { pickFolder } from '../../lib/platform.js';
import { BrandMark, BrandTile } from '../Brand.js';
import { filesAt } from '../filesAt.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import { branchName } from './find.js';
import { GIT, Spinning } from './parts.js';
import { baseName, type CodeSession, type Tab } from './session.js';

/** Every question Lobstack Code asks, in the design's sheet over its window. */

const OK = 'M5 12l5 5L20 7';
const Grow = (): JSX.Element => <span className={p('grow')} />;

export function Box({ label, head, foot, children, kind, onClose, onSubmit }: { label: string; head: ReactNode; foot?: ReactNode; children?: ReactNode; /** More of the design's classes, already with `p()`. */ kind?: string; onClose: () => void; onSubmit?: () => void }): JSX.Element {
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const el = box.current!;
    const was = document.activeElement as HTMLElement | null;
    (el.querySelector<HTMLElement>('input:not([type=checkbox]), textarea') ?? el.querySelector<HTMLElement>('[data-first]') ?? el).focus();
    return () => was?.isConnected ? was.focus() : undefined;
  }, []);
  return (
    <>
      <div className={p('st-scrim')} onMouseDown={onClose} />
      <form
        ref={box}
        tabIndex={-1}
        className={`${p('st-sheet gt-sh')} ${kind ?? ''}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
          if (e.key !== 'Tab') return;
          const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, [href]')];
          const [a, z] = [all[0], all.at(-1)];
          const at = document.activeElement;
          if (e.shiftKey ? at === a || at === box.current : at === z) {
            e.preventDefault();
            (e.shiftKey ? z : a)?.focus();
          }
        }}
      >
        {head}
        {children}
        <div className={p('gt-ft')}>{foot}</div>
      </form>
    </>
  );
}
const Head = ({ title, children }: { title: string; children: ReactNode }): JSX.Element => (
  <div className={p('row g12')}>
    <BrandTile k="github" size={40} />
    <span className={p('two grow')}>
      <b>{title}</b>
      <small className={p('muted')}>{children}</small>
    </span>
  </div>
);
const Title = ({ children }: { children: ReactNode }): JSX.Element => <b className={p('gt-ti')}>{children}</b>;
const Choice = ({ on, name, note, onPick, disabled, first, role = 'radio' }: { on?: boolean; name: string; note: ReactNode; onPick: () => void; disabled?: boolean; first?: boolean; role?: 'radio' | 'button' }): JSX.Element => (
  <button type="button" {...(role === 'radio' ? { role, 'aria-checked': on === true } : {})} className={p(on && 'on')} disabled={disabled} {...(first ? { 'data-first': true } : {})} onClick={onPick}>
    <span className={p('two')}>
      <b>{name}</b>
      <small className={p('muted')}>{note}</small>
    </span>
  </button>
);

/* ---------------------------- the GitHub connection ---------------------------- */

export interface GitHubLink {
  connector: Connector | null;
  login: string | null;
}
export function useGitHub(): GitHubLink {
  const { connectors } = useAppState();
  const connector = connectors.find((c) => c.kind === 'github' && c.credentialRef) ?? null;
  let login: string | null = null;
  try {
    const { owner } = JSON.parse(connector?.configJson || '{}') as { owner?: unknown };
    login = typeof owner === 'string' && owner ? owner : null;
  } catch {
    // Its settings can't be read. The connection still can be used.
  }
  return { connector, login };
}

/** Log in on GitHub's own page. Lobstack never sees a password. */
function ConnectSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }): JSX.Element {
  const actions = useActions();
  const link = useGitHub();
  const [ask, setAsk] = useState<{ claimId: string; url: string; code: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [done, setDone] = useState(false);
  const start = useCallback((): void => {
    setProblem(null);
    setWaiting(false);
    void actions.transport.request('connector.signIn', { kind: 'github' }).then(setAsk, (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  }, [actions]);
  useEffect(start, [start]);
  useEffect(() => {
    if (!ask) return undefined;
    const off = actions.onSignInResult((r) => {
      if (r.claimId !== ask.claimId) return;
      setWaiting(false);
      if (r.status === 'done') setDone(true);
      else setProblem('message' in r && typeof r.message === 'string' ? r.message : 'The code ran out before GitHub answered. Try again');
    });
    return () => {
      off();
      void actions.transport.request('connector.signInCancel', { claimId: ask.claimId }).catch(() => undefined);
    };
  }, [ask, actions]);
  /* Already logged in with GitHub's own command line tool: no page to open. */
  const fromTool = (): void =>
    void actions.transport.request('connector.fromGhCli', {}).then(
      () => setDone(true),
      (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  if (done)
    return (
      <Box
        label="Connect GitHub"
        onClose={onDone}
        onSubmit={onDone}
        head={<Head title="Connect GitHub">Step 2 of 2 · What Lobstack can reach</Head>}
        foot={
          <>
            <Grow />
            <Btn kind="white" type="submit" data-first>
              Done
            </Btn>
          </>
        }
      >
        <div className={p('lf-found')}>
          <span className={p('igit-U')} style={{ display: 'inline-flex' }}>
            <G d={OK} s={16} w={2.2} />
          </span>
          <span>
            Logged in{link.login ? ' as ' : ''}
            {link.login ? <b>{link.login}</b> : null}
          </span>
        </div>
        <p className={p('muted')}>It can read the repositories you chose on GitHub’s page, and send commits you approve. To change which ones, open Settings on GitHub</p>
      </Box>
    );
  return (
    <Box
      label="Connect GitHub"
      onClose={onClose}
      onSubmit={() => {
        if (problem || !ask) return start();
        setWaiting(true);
        void openUrl(ask.url);
      }}
      head={<Head title="Connect GitHub">Step 1 of 2 · Log in</Head>}
      foot={
        <>
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Grow />
          <Btn kind="white" type="submit" data-first disabled={!ask && !problem}>
            {problem ? 'Try Again' : waiting ? 'Open GitHub Again' : 'Log In on GitHub'}
          </Btn>
        </>
      }
    >
      <div className={p('gt-gh')}>
        <p>GitHub opens in your browser. {ask?.code ? 'Check that it shows this code, so' : 'You log in there, so'} your password never goes near Lobstack</p>
        {ask?.code ? (
          <div className={p('dv-code')}>
            <span className={p('mono')}>{ask.code}</span>
            <Btn
              kind="sm"
              onClick={() => {
                void copyText(ask.code);
                actions.store.toast('info', 'Copied');
              }}
            >
              Copy
            </Btn>
          </div>
        ) : null}
        {waiting ? (
          <span className={p('row g8 muted')} role="status">
            <Spinning on d={GIT.sync} s={14} />
            Waiting for GitHub
          </span>
        ) : null}
        {problem ? (
          <p className={p('errt')} role="alert">
            {problem}
          </p>
        ) : null}
        <button type="button" className={p('link')} onClick={fromTool}>
          Use the GitHub command line tool’s login instead
        </button>
      </div>
    </Box>
  );
}

/* ---------------------------- open a project ---------------------------- */

export type OpenTab = 'pc' | 'gh' | 'new';

function OpenSheet({ first, browseNow, current, onClose, onOpen, onConnect }: { first: OpenTab; browseNow: boolean; current: string | null; onClose: () => void; onOpen: (repoId: string, file?: string) => void; onConnect: () => void }): JSX.Element {
  const actions = useActions();
  const link = useGitHub();
  const [tab, setTab] = useState<OpenTab>(first);
  const [here, setHere] = useState<{ folder: string; at: string; projects: CodeProject[] } | null>(null);
  const [gh, setGh] = useState<CodeGitHub | null>(null);
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'agent' | 'empty'>('agent');
  const [typing, setTyping] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const say = (e: unknown): void => setProblem(e instanceof Error ? e.message : String(e));
  useEffect(() => void actions.transport.request('code.projects', {}).then(setHere, say), [actions]);
  const linked = link.connector !== null;
  const url = /^(https?:\/\/|git@)?[\w.-]+\.\w+[/:].+\/.+/.test(q.trim());
  const asked = q.trim();
  useEffect(() => {
    if (tab !== 'gh' || !linked || url) return undefined;
    let live = true;
    const t = setTimeout(
      () =>
        void actions.transport.request('code.github', asked ? { q: asked } : {}).then(
          (r) => {
            if (!live) return;
            setGh(r);
            setProblem(null);
          },
          (e: unknown) => live && say(e),
        ),
      asked ? 260 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [actions, tab, linked, asked, url]);

  const folder = here?.folder ?? '~/Code';
  const doing = async (what: string, work: () => Promise<void>): Promise<void> => {
    setBusy(what);
    setProblem(null);
    try {
      await work();
      await actions.refreshRepos();
      onClose();
    } catch (e) {
      say(e);
    } finally {
      setBusy('');
    }
  };
  const open = (path: string): Promise<void> => doing('folder', async () => onOpen((await actions.transport.request('code.openFolder', { path })).id));
  const browse = async (): Promise<void> => {
    const path = await pickFolder();
    if (path) await open(path);
    // No window of the system's own to pick in (a browser): it is typed instead.
    else setTyping((t) => t ?? '');
  };
  useEffect(() => void (browseNow && browse()), []);
  const copy = (address: string, called: string): void => void doing(called, async () => {
      const repo = await actions.transport.request('code.clone', { url: address });
      onOpen(repo.id);
      actions.store.toast('info', `${repo.name} is open. It’s in ${folder}`);
    });
  const make = (): void => {
    if (!name.trim()) return void document.getElementById('gt-nn')?.focus();
    if (busy) return;
    void doing('new', async () => {
      const r = await actions.transport.request('code.newProject', { name: name.trim(), kind });
      onOpen(r.repo.id, r.open);
      actions.store.toast('info', `${r.repo.name} is ready`);
    });
  };

  return (
    <Box
      label="Open a project"
      kind={p('gt-open')}
      onClose={onClose}
      onSubmit={() => (tab === 'new' ? make() : tab === 'gh' && url ? copy(asked, 'url') : typing !== null && tab === 'pc' && typing.trim() ? void open(typing.trim()) : undefined)}
      head={
        <>
          <div className={p('row')}>
            <b className={p('gt-ti grow')}>Open a Project</b>
            <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
              <G i="x" s={16} />
            </Btn>
          </div>
          <div className={p('gt-tabs')} role="tablist">
            {(
              [
                ['pc', 'This Computer', <G key="i" i="folder" s={16} />],
                ['gh', 'GitHub', <BrandMark key="i" k="github" size={16} color="currentColor" />],
                ['new', 'New Project', <G key="i" i="plus" s={16} />],
              ] as const
            ).map(([k, label, icon]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                className={p(tab === k && 'on')}
                onClick={() => {
                  setTab(k);
                  setProblem(null);
                }}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </>
      }
      foot={
        tab === 'new' ? (
          <>
            <Grow />
            <Btn kind="white" type="submit" disabled={busy !== ''}>
              {busy === 'new' ? 'Creating…' : 'Create'}
            </Btn>
          </>
        ) : null
      }
    >
      <div className={p('gt-bd')}>
        {tab === 'pc' ? (
          <>
            <div className={p('gt-ls')}>
              {[...(here?.projects ?? [])].sort((x, y) => Number(y.repoId === current) - Number(x.repoId === current)).map((x) => (
                <button
                  key={x.repoId}
                  type="button"
                  disabled={x.problem !== null}
                  onClick={() => {
                    onClose();
                    onOpen(x.repoId);
                  }}
                >
                  <span className={p('dv-i sm')}>
                    <G i="folder" s={16} />
                  </span>
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{x.name}</span>
                    <small className={p('muted clip')}>{x.problem ?? `${x.path}${x.branch ? ` · ${x.branch}` : ''}`}</small>
                  </span>
                  {x.repoId === current ? (
                    <small className={p('muted')}>Open now</small>
                  ) : x.github ? (
                    <span className={p('muted')} style={{ display: 'inline-flex' }}>
                      <BrandMark k="github" size={14} color="currentColor" />
                    </span>
                  ) : null}
                </button>
              ))}
              {here && !here.projects.length ? <p className={p('muted gt-no')}>Projects you open show up here</p> : null}
            </div>
            {typing !== null ? (
              <label className={p('fld')}>
                <span>Folder</span>
                <input value={typing} autoFocus placeholder={`${folder}/my-project`} spellCheck={false} autoComplete="off" onChange={(e) => setTyping(e.target.value)} />
              </label>
            ) : null}
            <div className={p('gt-two')}>
              {typing !== null ? (
                <Btn type="submit" disabled={!typing.trim() || busy !== ''}>
                  Open This Folder
                </Btn>
              ) : (
                <>
                  <Btn
                    disabled={!here}
                    onClick={() => {
                      onClose();
                      filesAt.folder(here!.at);
                      actions.setView({ kind: 'library' });
                    }}
                  >
                    Browse in Files
                  </Btn>
                  <Btn disabled={busy !== ''} onClick={() => void browse()}>
                    Open a Folder…
                  </Btn>
                </>
              )}
            </div>
          </>
        ) : tab === 'gh' ? (
          linked ? (
            <>
              <label className={p('search gt-sr')}>
                <G i="search" s={15} />
                <input key="q" value={q} autoFocus placeholder="Find a repository, or paste its address" autoComplete="off" spellCheck={false} aria-label="Find a repository" onChange={(e) => setQ(e.target.value)} />
              </label>
              <div className={p('gt-ls')}>
                {url ? (
                  <button type="submit" disabled={busy !== ''}>
                    <span className={p('dv-i sm')}>
                      <Spinning on={busy === 'url'} d={busy === 'url' ? GIT.sync : GIT.down} s={16} />
                    </span>
                    <span className={p('two grow')}>
                      <span>{busy === 'url' ? 'Copying…' : 'Copy it to this computer'}</span>
                      <small className={p('muted clip')}>{asked}</small>
                    </span>
                  </button>
                ) : (
                  (gh?.repos ?? []).map((r) => (
                    <button
                      key={r.name}
                      type="button"
                      disabled={busy !== ''}
                      onClick={() => {
                        if (!r.repoId) return copy(r.url, r.name);
                        onClose();
                        onOpen(r.repoId);
                      }}
                    >
                      <span className={p('dv-i sm')}>{busy === r.name ? <Spinning on d={GIT.sync} s={16} /> : <G i={r.private ? 'lock' : 'globe'} s={r.private ? 15 : 16} />}</span>
                      <span className={p('two grow')}>
                        <span>{r.name}</span>
                        <small className={p('muted clip')}>
                          {r.about ? `${r.about} · ` : ''}Updated {formatRelative(r.updatedAt)}
                        </small>
                      </span>
                      <small className={p('muted')}>{busy === r.name ? 'Copying…' : r.repoId ? 'On this computer' : 'Get'}</small>
                    </button>
                  ))
                )}
                {!url && gh && !gh.repos.length ? <p className={p('muted gt-no')}>{asked ? 'No repository by that name' : 'No repositories yet'}</p> : null}
                {!url && !gh && !problem ? <p className={p('muted gt-no')}>Reading your repositories…</p> : null}
              </div>
              <small className={p('muted')}>Copies go into {folder}. Reading from GitHub never changes it</small>
            </>
          ) : (
            <div className={p('gt-em')}>
              <BrandTile k="github" size={44} />
              <b>See Your Repositories Here</b>
              <small className={p('muted')}>Connect once. Then open any repository in two clicks</small>
              <Btn kind="white" onClick={onConnect}>
                Connect GitHub
              </Btn>
            </div>
          )
        ) : (
          <>
            <label className={p('fld')}>
              <span>Name</span>
              <input key="n" value={name} autoFocus placeholder="My project" autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </label>
            <div className={p('gt-op two2')} role="radiogroup" aria-label="Start with">
              <Choice on={kind === 'agent'} name="An Agent" note="Ten lines of Astac to start from" onPick={() => setKind('agent')} />
              <Choice on={kind === 'empty'} name="Empty" note="Only a README" onPick={() => setKind('empty')} />
            </div>
            <small className={p('muted')}>It goes into {folder}, with its history turned on</small>
          </>
        )}
        {problem ? (
          <p className={p('errt')} role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    </Box>
  );
}

/* ---------------------------- every other question ---------------------------- */

export type Asking =
  | { kind: 'open'; tab: OpenTab; /** Straight to picking a folder. */ browse?: boolean }
  | { kind: 'gh'; then: 'put' | 'open' | null }
  | { kind: 'ghout' }
  | { kind: 'put' }
  | { kind: 'move'; to: string; files: string[]; bad: string[] }
  | { kind: 'push'; got: number }
  | { kind: 'clash'; files: string[]; who: string; yours: string; theirs: string }
  | { kind: 'pr' }
  | { kind: 'merge' }
  | { kind: 'branch'; branch: CodeBranch; only: number }
  | { kind: 'close'; tab: Extract<Tab, { kind: 'file' }> }
  | { kind: 'discard'; files: CodeChanged[] }
  | { kind: 'delete'; entry: CodeEntry }
  | { kind: 'stop' }
  | { kind: 'install' }
  | { kind: 'publish'; path: string }
  | null;

export interface Does {
  ask: (a: Asking) => void;
  open: (repoId: string, file?: string) => void;
  move: (to: string, how: 'bring' | 'leave') => void;
  push: () => void;
  clash: (how: 'mine' | 'theirs' | 'both' | 'hand') => void;
  put: (name: string, isPrivate: boolean) => void;
  pr: (title: string, body: string) => void;
  merge: () => void;
  branch: (b: CodeBranch) => void;
  save: (t: Extract<Tab, { kind: 'file' }>) => void;
  lose: (t: Extract<Tab, { kind: 'file' }>) => void;
  discard: (f: CodeChanged[]) => void;
  trash: (e: CodeEntry) => void;
  stop: () => void;
  disconnect: () => void;
}

export function Ask({ asking: a, session: s, pr, commits, does }: { asking: NonNullable<Asking>; session: CodeSession; pr: CodePull | null; /** The ones not sent yet, newest first. */ commits: Array<{ sha: string; subject: string }>; does: Does }): JSX.Element {
  const link = useGitHub();
  const close = (): void => does.ask(null);
  const then = (run: () => void) => (): void => {
    close();
    run();
  };
  const no = (label = 'Cancel'): JSX.Element => (
    <Btn kind="ghost" onClick={close}>
      {label}
    </Btn>
  );
  const yes = (label: string, gold = false): JSX.Element => (
    <Btn kind={gold ? 'gold' : 'white'} type="submit" data-first>
      {label}
    </Btn>
  );
  const st = s.status;
  const remote = st?.remote ?? 'the shared copy';
  const place = `${st?.remotePath ?? remote} · ${st?.branch ?? ''}`;

  switch (a.kind) {
    case 'open':
      return <OpenSheet first={a.tab} browseNow={a.browse ?? false} current={s.place?.repoId ?? null} onClose={close} onOpen={does.open} onConnect={() => does.ask({ kind: 'gh', then: 'open' })} />;
    case 'gh':
      return <ConnectSheet onClose={close} onDone={() => does.ask(a.then === 'open' ? { kind: 'open', tab: 'gh' } : a.then === 'put' ? { kind: 'put' } : null)} />;
    case 'ghout':
      return (
        <Box label="Disconnect GitHub" onClose={close} onSubmit={then(does.disconnect)} head={<Head title="Disconnect GitHub?">{link.login ?? 'Your account'}</Head>} foot={<><Grow />{no()}{yes('Disconnect')}</>}>
          <p className={p('muted')}>Your code and branches stay here. Agents that use GitHub lose it too, until you connect it again</p>
        </Box>
      );
    case 'put':
      return <PutSheet name={s.root?.name ?? ''} login={link.login} waiting={st?.files.length ?? 0} onClose={close} onDone={(name, hidden) => then(() => does.put(name, hidden))()} />;
    case 'move': {
      const n = a.files.length;
      const one = n === 1;
      return (
        <Box label="Your changes" onClose={close} head={<Title>You Have {one ? 'a Change' : `${n} Changes`} You Haven’t Committed</Title>} foot={<><Grow />{no()}</>}>
          <div className={p('gt-op')}>
            <Choice role="button" first name={`Bring ${one ? 'It' : 'Them'} to ${a.to}`} disabled={a.bad.length > 0} note={a.bad.length ? `${baseName(a.bad[0]!)} is different there, so it can’t move safely` : `Keep working on ${one ? 'it' : 'them'} there`} onPick={then(() => does.move(a.to, 'bring'))} />
            <Choice role="button" first name={`Leave ${one ? 'It' : 'Them'} on ${st?.branch ?? 'This Branch'}`} note={`${one ? 'It waits' : 'They wait'} there until you come back`} onPick={then(() => does.move(a.to, 'leave'))} />
          </div>
        </Box>
      );
    }
    case 'push': {
      const n = st?.upstream ? st.ahead : commits.length;
      return (
        <Box
          label={`Send to ${remote}`}
          onClose={close}
          onSubmit={then(does.push)}
          head={remote === 'GitHub' ? <Head title={n ? `Send ${n} commit${n > 1 ? 's' : ''} to GitHub?` : 'Put this branch on GitHub?'}>{place}</Head> : <Title>{n ? `Send ${n} Commit${n > 1 ? 's' : ''} to ${remote}?` : `Put This Branch on ${remote}?`}</Title>}
          foot={<><Grow />{no('Not Now')}{yes('Approve', true)}</>}
        >
          {n ? (
            <div className={p('gt-li')}>
              {commits.slice(0, n).map((c) => (
                <div key={c.sha}>
                  <code className={p('muted')}>{c.sha.slice(0, 7)}</code>
                  <span className={p('clip')}>{c.subject}</span>
                </div>
              ))}
            </div>
          ) : null}
          <p className={p('muted')}>
            {a.got ? `You already have the ${a.got === 1 ? 'new commit' : `${a.got} new commits`} from ${remote}. ` : ''}Your code leaves this computer. Anyone who can see the repository will see it
          </p>
        </Box>
      );
    }
    case 'clash':
      return (
        <Box
          label="Same file, two changes"
          onClose={close}
          head={
            <Title>
              You and {a.who} Both Changed {a.files.length === 1 ? baseName(a.files[0]!) : `${a.files.length} Files`}
            </Title>
          }
          foot={
            <>
              {no('Decide Later')}
              <Btn kind="ghost" onClick={then(() => does.clash('hand'))}>
                Settle by Hand
              </Btn>
              <Grow />
              <Btn onClick={then(() => does.clash('mine'))}>Keep Mine</Btn>
              <Btn onClick={then(() => does.clash('theirs'))}>Use Theirs</Btn>
              <Btn kind="white" data-first onClick={then(() => does.clash('both'))}>
                Keep Both
              </Btn>
            </>
          }
        >
          <div className={p('gt-cl')}>
            <div>
              <small className={p('muted')}>Yours</small>
              <pre>{a.yours || '(taken out)'}</pre>
            </div>
            <div>
              <small className={p('muted')}>{a.who}’s</small>
              <pre>{a.theirs || '(taken out)'}</pre>
            </div>
          </div>
          <p className={p('muted')}>
            Nothing is lost whichever you pick. {a.who}’s version stays in History
            {a.files.length > 1 ? `. This is ${baseName(a.files[0]!)}, and what you pick goes for all ${a.files.length}` : ''}
          </p>
        </Box>
      );
    case 'pr':
      return <PrSheet title={commits[0]?.subject ?? st?.branch ?? ''} from={st?.branch ?? ''} at={st?.remotePath ?? ''} onClose={close} onDone={(t, b) => then(() => does.pr(t, b))()} />;
    case 'merge':
      return (
        <Box label="Merge" onClose={close} onSubmit={then(does.merge)} head={<Head title={`Merge #${pr?.number} into ${pr?.into}?`}>{pr?.title}</Head>} foot={<><Grow />{no('Not Now')}{yes('Approve', true)}</>}>
          <p className={p('muted')}>
            {pr?.checks === 'failed' ? 'Its checks failed. ' : ''}Everyone who uses {pr?.into} gets these changes. You can undo it later with another commit
          </p>
        </Box>
      );
    case 'branch':
      return (
        <Box label="Delete branch" onClose={close} onSubmit={then(() => does.branch(a.branch))} head={<Title>Delete {a.branch.name}?</Title>} foot={<><Grow />{no()}{yes('Delete')}</>}>
          <p className={p('muted')}>{a.only ? `It has ${a.only === 1 ? 'a commit' : `${a.only} commits`} that ${a.only === 1 ? 'is' : 'are'} nowhere else` : 'It has changes waiting that aren’t committed'}</p>
        </Box>
      );
    case 'close':
      return (
        <Box label="Save before closing" onClose={close} onSubmit={then(() => does.save(a.tab))} head={<Title>Save {baseName(a.tab.path)} Before Closing?</Title>} foot={<><Btn kind="ghost" onClick={then(() => does.lose(a.tab))}>Don’t Save</Btn><Grow />{no()}{yes('Save')}</>}>
          <p className={p('muted')}>What you typed since the last save is lost if you don’t</p>
        </Box>
      );
    case 'discard': {
      const fresh = a.files.filter((f) => f.unstaged === 'U' || f.staged === 'A').length;
      const n = a.files.length;
      return (
        <Box label="Undo changes" onClose={close} onSubmit={then(() => does.discard(a.files))} head={<Title>{n === 1 ? `Undo Your Changes to ${baseName(a.files[0]!.path)}?` : `Undo Your Changes to ${n} Files?`}</Title>} foot={<><Grow />{no()}{yes('Undo Changes')}</>}>
          <p className={p('muted')}>
            {fresh === n ? (n === 1 ? 'It is new, so it goes to the Trash' : 'They are new, so they go to the Trash') : `${n === 1 ? 'It goes' : 'They go'} back to the last commit${fresh ? `. ${fresh} new ${fresh === 1 ? 'file goes' : 'files go'} to the Trash` : ''}`}
          </p>
        </Box>
      );
    }
    case 'delete':
      return (
        <Box label="Delete" onClose={close} onSubmit={then(() => does.trash(a.entry))} head={<Title>Move {a.entry.name} to the Trash?</Title>} foot={<><Grow />{no()}{yes('Move to Trash')}</>}>
          <p className={p('muted')}>{a.entry.kind === 'folder' ? 'The folder and everything in it. You can put it back from the Trash' : 'You can put it back from the Trash'}</p>
        </Box>
      );
    case 'stop':
      return (
        <Box label="Stop the merge" onClose={close} onSubmit={then(does.stop)} head={<Title>Stop the Merge?</Title>} foot={<><Grow />{no('Keep Going')}{yes('Stop the Merge')}</>}>
          <p className={p('muted')}>Your files go back to how they were before you pulled. What you settled since is lost</p>
        </Box>
      );
    case 'install':
      return <InstallSheet session={s} onClose={close} />;
    case 'publish': {
      const g = s.bench.agentIn(a.path);
      return (
        <>
          <div className={p('st-scrim')} onMouseDown={close} />
          <div className={p('st-sheet')} role="dialog" aria-label={`Publish ${g?.name ?? ''}`} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())}>
            <b>Publish {g?.name} on the Store</b>
            <div className={p('st-sg')}>
              <small className={p('muted')}>Its listing will show</small>
              <div>
                Uses: {g?.uses.join(', ') || 'nothing'}
                {g?.limit ? ` · limit ${g.limit} per run` : ''}
              </div>
              <div>The Astac source, so people can read every line</div>
              <div>{g?.asksFirst.length ? `Reviewed by a person, because it can ${g.asksFirst.join(' and ')}` : 'Checked automatically'}</div>
            </div>
            <p className={p('muted')} style={{ margin: '12px 0 0' }}>
              Publishing isn’t open yet. Until it is, give people the file: they open it here and press Install
            </p>
            <div className={p('row g8')} style={{ marginTop: 16 }}>
              <Grow />
              <Btn kind="white" autoFocus onClick={close}>
                Close
              </Btn>
            </div>
          </div>
        </>
      );
    }
  }
}

function PutSheet({ name, login, waiting, onClose, onDone }: { name: string; login: string | null; waiting: number; onClose: () => void; onDone: (name: string, isPrivate: boolean) => void }): JSX.Element {
  const [as, setAs] = useState(branchName(name).toLowerCase());
  const [hidden, setHidden] = useState(true);
  return (
    <Box
      label="Put on GitHub"
      onClose={onClose}
      onSubmit={() => as.trim() && onDone(as.trim(), hidden)}
      head={<Head title="Put This Project on GitHub">It makes a new repository and sends your commits</Head>}
      foot={
        <>
          <Grow />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="gold" type="submit" disabled={!as.trim()}>
            Approve
          </Btn>
        </>
      }
    >
      <label className={p('fld')}>
        <span>Name</span>
        <span className={p('gt-nm')}>
          {login ? <span className={p('muted mono')}>{login}/</span> : null}
          <input value={as} spellCheck={false} onChange={(e) => setAs(e.target.value)} />
        </span>
      </label>
      <div className={p('gt-op two2')} role="radiogroup" aria-label="Who can see it">
        <Choice on={hidden} name="Private" note="Only people you invite" onPick={() => setHidden(true)} />
        <Choice on={!hidden} name="Public" note="Anyone can see the code" onPick={() => setHidden(false)} />
      </div>
      {waiting ? <p className={p('muted')}>Your {waiting === 1 ? 'change' : `${waiting} changes`} that aren’t committed stay on this computer</p> : null}
    </Box>
  );
}

function PrSheet({ title, from, at, onClose, onDone }: { title: string; from: string; at: string; onClose: () => void; onDone: (title: string, body: string) => void }): JSX.Element {
  const [t, setT] = useState(title);
  const [d, setD] = useState('');
  return (
    <Box
      label="Pull request"
      onClose={onClose}
      onSubmit={() => t.trim() && onDone(t.trim(), d.trim())}
      head={
        <Head title="Open a Pull Request">
          {from} into main · {at}
        </Head>
      }
      foot={
        <>
          <Grow />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="gold" type="submit" disabled={!t.trim()}>
            Approve
          </Btn>
        </>
      }
    >
      <label className={p('fld')}>
        <span>Title</span>
        <input value={t} onChange={(e) => setT(e.target.value)} />
      </label>
      <label className={p('fld')}>
        <span>What should people know?</span>
        <textarea rows={3} placeholder="Optional" value={d} onChange={(e) => setD(e.target.value)} />
      </label>
      <p className={p('muted')}>People at {at.split('/')[1] ?? 'GitHub'} will be told. Nothing changes on main until you merge</p>
    </Box>
  );
}

const cap = (x: string): string => x.replace(/^./, (c) => c.toUpperCase());
function InstallSheet({ session: s, onClose }: { session: CodeSession; onClose: () => void }): JSX.Element | null {
  const state = useAppState();
  const i = s.bench.install;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector<HTMLElement>('[data-first]')?.focus(), [i?.look, i?.problem]);
  if (!i) return null;
  const done = (): void => {
    s.bench.install = null;
    onClose();
  };
  const part = (title: string, list: readonly string[]): JSX.Element | null =>
    list.length ? (
      <div className={p('st-sg')}>
        <small className={p('muted')}>{title}</small>
        {list.map((x) => (
          <div key={x}>{cap(x)}</div>
        ))}
      </div>
    ) : null;
  const a = i.look?.agent;
  const bot = a ? state.bots.find((b) => !b.archived && b.runtime === `astac:${a.name}`) : undefined;
  const name = a?.name ?? s.bench.agentIn(i.path)?.name ?? 'This agent';
  return (
    <>
      <div className={p('st-scrim')} onMouseDown={done} />
      <div ref={box} className={p('st-sheet')} role="dialog" aria-label={`Install ${name}`} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), done())}>
        {a && i.look ? (
          <>
            <div className={p('row g12')}>
              {bot ? (
                <BotSigil id={bot.id} name={a.name} size={44} />
              ) : (
                <span className={p('lproj-i')} style={{ width: 44, height: 44, borderRadius: 12 }}>
                  <G d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14" s={22} />
                </span>
              )}
              <span className={p('two')}>
                <b>{i.look.fresh ? `Install ${a.name} on this computer?` : `Update ${a.name}?`}</b>
                <small className={p('muted')}>
                  From {baseName(i.path)} · {a.tests ? `${a.tests} test${a.tests === 1 ? '' : 's'} passed just now` : 'checked just now, and it has no tests'}
                </small>
              </span>
            </div>
            {i.look.fresh ? null : i.look.more.length ? (
              part('New in this version. It couldn’t do this before', i.look.more)
            ) : (
              <p className={p('muted')} style={{ margin: '12px 0 0' }}>
                It can’t do anything it couldn’t do before.
              </p>
            )}
            {part('It will be able to', a.can)}
            {part('It will ask you first, every time, before it can', a.asksFirst)}
            {part('It can make agents that use, at most', a.builds.length ? [a.builds.join(', ')] : [])}
            {a.limit ? part('It can’t', [`Spend more than ${a.limit} in one run`]) : null}
            {a.runs ? part(a.cron ? 'It starts by itself' : 'It starts', [a.runs]) : null}
            {i.look.fresh ? null : (
              <p className={p('muted')} style={{ margin: '12px 0 0' }}>
                This replaces its code, and keeps its receipts and notes.
              </p>
            )}
            <div className={p('row g8')} style={{ marginTop: 16 }}>
              <Grow />
              <Btn kind="subtle" onClick={done}>
                Cancel
              </Btn>
              <Btn
                kind="white"
                data-first
                onClick={() => {
                  onClose();
                  void s.bench.installNow();
                }}
              >
                {i.look.fresh ? 'Install' : 'Update'}
              </Btn>
            </div>
          </>
        ) : (
          <>
            <b>{name} can’t be installed yet</b>
            <p className={p('muted')} style={{ margin: '12px 0 0', whiteSpace: 'pre-line' }}>
              {i.problem}
            </p>
            <div className={p('row g8')} style={{ marginTop: 16 }}>
              <Grow />
              <Btn kind="white" data-first onClick={done}>
                Close
              </Btn>
            </div>
          </>
        )}
      </div>
    </>
  );
}
