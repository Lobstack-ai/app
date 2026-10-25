import { useEffect, useMemo, useState } from 'react';
import { parseRepoInput, type Id, type MethodParams, type Repo } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { isDesktopShell, pickFolder } from '../lib/platform.js';
import { Check, CodeGlyph, Cross, Folder, GitHubMark, LinkIcon, Refresh, Spinner, Trash } from './Icon.js';
import { canvasState } from '../lib/canvasState.js';
import { Confirm, OverflowMenu } from './Menu.js';
import './repo.css';

/**
 * Repositories, where the work is.
 *
 * WHY THIS IS A COMPONENT AND NOT A SCREEN
 *
 * It was a screen -- a rail row down the bottom next to Connectors and Spend,
 * a page with a title, and an empty state whose advice was "add one above, then
 * bind it to a bot on that bot's profile". Which is three places: the page to
 * add it, the profile to bind it, and the thread to find out it never cloned.
 *
 * A repository is not a destination. It is the answer to one question asked in
 * one place -- "where does this bot run commands" -- and that question only
 * ever comes up while you are looking at the bot. So it lives where the bot is:
 * a chip in the thread header, and the same panel again inside the bot profile.
 *
 * WHAT IT CANNOT BE, AND WHY THE COPY IS CAREFUL
 *
 * `bot.repoId`. One repo per bot, nullable, and NOT a column on a channel or a
 * thread. A thread gets a git worktree of its own at run time, derived from the
 * bot's repo plus the thread id -- nothing stored, nothing to bind here.
 *
 * So this panel does not say "this thread's repository", because there is no
 * such thing and a sentence claiming one would send people looking for a
 * setting that does not exist. It says where the BOT works. Selecting a row
 * writes `bot.update { repoId }` -- the same write the profile has always made.
 */

/*
 * One vocabulary for the four repository states, in two lengths.
 *
 * `text` is what the panel row says, where there is room to be clear.
 * `short` is what the header chip says, where there is not -- a chip capped at
 * 16rem showing "api-gateway - could not clone" is a chip showing
 * "api-gateway - could not c...".
 *
 * Two lengths, one source. The bug this replaces was two SOURCES: a separate
 * chip function that had drifted until `pending` was "queued" in one place and
 * "cloning" in the other.
 */
function stateOf(repo: Repo): { text: string; short: string; bad: boolean } {
  switch (repo.state) {
    case 'ready':
      return { text: repo.defaultBranch, short: repo.defaultBranch, bad: false };
    case 'cloning':
      return { text: 'cloning…', short: 'cloning', bad: false };
    case 'pending':
      return { text: 'queued', short: 'queued', bad: false };
    case 'error':
    default:
      return { text: 'could not clone', short: 'failed', bad: true };
  }
}

/**
 * The one-line summary the thread header shows without opening anything.
 *
 * Derived from `stateOf`, because it used to be a second, independent
 * vocabulary for the same four states -- and the two disagreed. A `pending`
 * repository was "queued" in the panel and "cloning" on the chip, eight inches
 * apart on the same screen, describing the same repository. Whatever the row
 * says, the chip now says.
 */
export function repoChipLabel(repo: Repo | undefined): { text: string; bad: boolean } {
  if (!repo) return { text: 'Repository', bad: false };
  const state = stateOf(repo);
  /* Ready is the one state worth no words: the name alone IS the good case. */
  if (repo.state === 'ready') return { text: repo.name, bad: false };
  return { text: `${repo.name} · ${state.short}`, bad: state.bad };
}

/* ------------------------------------------------------------------ */
/* One repository                                                      */
/* ------------------------------------------------------------------ */

function RepoRow({
  repo,
  chosen,
  onChoose,
  onCode,
}: {
  repo: Repo;
  /** Undefined when the panel is not binding anything -- then it is a list, not a choice. */
  chosen?: boolean;
  onChoose?: () => void;
  /** Open this repository's code in the canvas. */
  onCode?: () => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);

  const users = state.bots.filter((b) => !b.archived && b.repoId === repo.id);
  const status = stateOf(repo);

  if (confirming) {
    return (
      <li className="repo repo--confirming">
        <Confirm
          text={
            <>
              Remove <strong>{repo.name}</strong>?{' '}
              {users.length > 0 ? (
                <>
                  {users.length === 1 ? 'One agent works' : `${users.length} agents work`} in it (
                  {users.map((b) => b.name).join(', ')}) and will lose the ability to run commands.{' '}
                </>
              ) : null}
              The checkout on disk is left where it is — it may hold work that was never pushed.
            </>
          }
          confirmLabel="Remove repository"
          working={working}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setWorking(true);
            void actions.removeRepo(repo.id).then((ok) => {
              if (!ok) setWorking(false);
            });
          }}
        />
      </li>
    );
  }

  const body = (
    <>
      <span className="repo__name">{repo.name}</span>
      <span className={`repo__state${status.bad ? ' is-bad' : ''}`}>
        {working ? <Spinner /> : status.text}
      </span>
      <span className="repo__url">
        {/^https:\/\/(www\.)?github\.com\//i.test(repo.remoteUrl) ? (
          <GitHubMark className="repo__host" />
        ) : null}
        <span className="repo__url-text">{repo.remoteUrl}</span>
      </span>
    </>
  );

  return (
    <li className={`repo${chosen ? ' is-chosen' : ''}`}>
      {onChoose ? (
        /*
         * A button, not a radio. The row is doing one thing -- making this the
         * bot's repository -- and a radio would imply a form with a save on the
         * end of it. There is no save: the write goes on click, the way every
         * other capability in the profile works.
         */
        <button
          type="button"
          className="repo__choose"
          aria-pressed={Boolean(chosen)}
          onClick={onChoose}
          disabled={working}
        >
          <span className="repo__tick" aria-hidden="true">
            {chosen ? <Check /> : null}
          </span>
          {body}
        </button>
      ) : (
        <span className="repo__choose repo__choose--static">
          <span className="repo__tick" aria-hidden="true" />
          {body}
        </span>
      )}

      <span className="repo__actions">
        <OverflowMenu
          items={[
            ...(onCode && repo.state === 'ready' ? [{ label: 'Open Code', glyph: <CodeGlyph />, onSelect: onCode }] : []),
            {
              label: repo.state === 'error' ? 'Try again' : 'Fetch',
              glyph: <Refresh />,
              onSelect: () => {
                setWorking(true);
                void actions.refreshRepo(repo.id).finally(() => setWorking(false));
              },
            },
            {
              label: 'Remove',
              glyph: <Trash />,
              danger: true,
              onSelect: () => setConfirming(true),
            },
          ]}
        />
      </span>

      {/*
        The reason, verbatim, when a clone failed.
        A chip reading "could not clone" and nothing else sends someone to a log
        file for a message the daemon already has — and it is nearly always one
        of three things a sentence fixes: a private repo with no token, a typo,
        or no git on the machine.
      */}
      {repo.state === 'error' && repo.error ? (
        <p className="repo__detail is-bad">{repo.error}</p>
      ) : null}

      {/*
        WHO WORKS HERE, AND WHAT A COMMAND IN IT CAN REACH -- ONE LINE.
        Said on the row rather than behind the overflow menu, because the
        network reach is a property of the repository a person should be able to
        read at a glance, and the state that matters is the unrestricted one.
        These were two paragraphs per row, which is what made a list of three
        repositories need a scrollbar; the full host list is on hover.
      */}
      {users.length > 0 ? (
        <p
          className="repo__bots"
          title={repo.networkAllow && repo.networkAllow.length > 0 ? `Commands can reach: ${repo.networkAllow.join(', ')}` : undefined}
        >
          {users.map((b) => b.name).join(', ')} {users.length === 1 ? 'works' : 'work'} here
          {' · '}
          {repo.networkAllow === null
            ? 'any host'
            : repo.networkAllow.length === 0
              ? 'no network'
              : `${repo.networkAllow.length} ${repo.networkAllow.length === 1 ? 'host' : 'hosts'} reachable`}
        </p>
      ) : null}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Add                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Exported because the bot profile needs it on its own.
 *
 * The profile edits a DRAFT and saves on a button; this panel writes on click.
 * Rendering the whole panel in there would put two save models in one form and
 * leave people wondering which half of it had already taken effect. So the
 * profile keeps its own picker and borrows only this -- the part that was
 * genuinely missing, since its empty state used to be a button that navigated
 * to a screen that no longer exists.
 */
export function RepoAdd({ onAdded }: { onAdded?: (repo: Repo) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const desktop = isDesktopShell();

  /*
   * ONE BOX.
   *
   * The form this replaces was a Name field, an "HTTPS address" field and a
   * token field, in that order, before anything was known -- and it refused
   * the address GitHub's own Code button copies for anyone with an ssh key.
   * Now there is one box. Whatever goes in it (a link, `owner/repo`, a git@
   * address, a `git clone` command, a folder path) is read as it is typed,
   * shown back as what it was understood to be, and checked against the
   * server before the Add button means anything. The name is derived; the
   * token is asked for only if the server says it is needed.
   */
  const [input, setInput] = useState('');
  const parsed = useMemo(() => parseRepoInput(input), [input]);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [access, setAccess] = useState<'none' | 'connector' | 'token'>('none');
  const [token, setToken] = useState('');
  const [probe, setProbe] = useState<ProbeState>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  /* A folder that is a repository on this machine: nothing to clone. */
  const [folder, setFolder] = useState<{ path: string; name: string; branch: string } | null>(null);
  /* A folder that could become a repository, waiting on a yes. */
  const [offer, setOffer] = useState<{ path: string; name: string; fileCount: number } | null>(null);

  const clone = parsed.kind === 'clone' ? parsed : null;
  /* A connection whose token is a git credential for this host. */
  const lender = useMemo(
    () =>
      clone
        ? state.connectors.find(
            (c) =>
              c.credentialRef &&
              ((c.kind === 'github' && clone.host === 'github') ||
                (c.kind === 'gitlab' && clone.host === 'gitlab')),
          )
        : undefined,
    [clone, state.connectors],
  );

  // The suggested name follows the input until the person types their own.
  useEffect(() => {
    if (nameTouched) return;
    setName(clone ? clone.name : folder ? folder.name : '');
  }, [clone?.name, folder?.name, nameTouched]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ask the server, a beat after typing stops. Re-asked when access changes.
  useEffect(() => {
    if (!clone) {
      setProbe({ kind: 'idle' });
      return undefined;
    }
    if (access === 'token' && !token.trim()) return undefined;
    let live = true;
    setProbe({ kind: 'checking' });
    const timer = setTimeout(() => {
      void actions
        .probeRepo({
          remoteUrl: clone.httpsUrl,
          ...(access === 'token' && token.trim() ? { token: token.trim() } : {}),
          ...(access === 'connector' && lender ? { useConnector: lender.id } : {}),
        })
        .then((result) => {
          if (!live) return;
          setProbe({ kind: 'done', result });
          // Private: use a connection that can open it, or ask for a token.
          if (result.needsAuth && access === 'none') setAccess(lender ? 'connector' : 'token');
        });
    }, 450);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [clone?.httpsUrl, access, token, lender?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function reset(): void {
    setInput('');
    setName('');
    setNameTouched(false);
    setAccess('none');
    setToken('');
    setProbe({ kind: 'idle' });
    setDetectError(null);
    setFolder(null);
    setOffer(null);
  }

  /** A folder, picked or typed: read it, then show what it is. */
  async function useFolder(path: string): Promise<void> {
    setDetecting(true);
    setDetectError(null);
    setOffer(null);
    setFolder(null);
    const detected = await actions.detectLocalRepo(path);
    setDetecting(false);
    if (!detected.ok) {
      setDetectError(detected.message);
      return;
    }
    // Not a repository yet: offered, never done silently. `git init` writes
    // into a directory the person owns.
    if (detected.kind === 'plain') {
      setOffer({ path, name: detected.name, fileCount: detected.fileCount ?? 0 });
      return;
    }
    if (detected.kind === 'clone') {
      // A clone of something with an https origin: add the origin, the way a
      // pasted link would be -- and say where it came from.
      setInput(detected.remoteUrl);
      return;
    }
    setInput(path);
    setFolder({ path, name: detected.name, branch: detected.defaultBranch });
  }

  async function chooseFolder(): Promise<void> {
    const path = await pickFolder();
    if (path) await useFolder(path);
  }

  async function setUpFolder(): Promise<void> {
    if (!offer) return;
    setDetecting(true);
    const out = await actions.initRepoFolder(offer.path);
    setDetecting(false);
    setOffer(null);
    if (!out.ok) {
      setDetectError(out.message);
      return;
    }
    setInput(offer.path);
    setFolder({ path: offer.path, name: out.name, branch: out.defaultBranch });
  }

  const probeResult = probe.kind === 'done' ? probe.result : null;
  const blockedOnAccess = Boolean(clone && probeResult?.needsAuth && access === 'none');
  const canAdd =
    !busy &&
    name.trim().length > 0 &&
    ((clone && probeResult?.reachable) || (folder && parsed.kind === 'local'));

  function submit(e: React.FormEvent): void {
    e.preventDefault();
    if (parsed.kind === 'local' && !folder) {
      void useFolder(parsed.path);
      return;
    }
    if (!canAdd) return;
    setBusy(true);
    const input: MethodParams['repo.add'] = folder
      ? { name: name.trim(), kind: 'local', remoteUrl: folder.path }
      : {
          name: name.trim(),
          remoteUrl: clone!.httpsUrl,
          ...(probeResult?.defaultBranch ? { defaultBranch: probeResult.defaultBranch } : {}),
          ...(access === 'token' && token.trim() ? { token: token.trim() } : {}),
          ...(access === 'connector' && lender ? { useConnector: lender.id } : {}),
        };
    void actions.addRepo(input).then((repo) => {
      setBusy(false);
      if (!repo) return;
      reset();
      onAdded?.(repo);
    });
  }

  return (
    <form className="repo-add" onSubmit={submit}>
      <div className="paste">
        <span className="paste__icon" aria-hidden="true">
          {clone?.host === 'github' ? <GitHubMark /> : parsed.kind === 'local' ? <Folder /> : <LinkIcon />}
        </span>
        <input
          className="paste__input"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setFolder(null);
            setOffer(null);
            setDetectError(null);
          }}
          placeholder={desktop ? 'Paste a repository link, owner/repo, or a folder path' : 'Paste a repository link or owner/repo'}
          aria-label="Repository link or folder"
          spellCheck={false}
          autoComplete="off"
        />
        {input ? (
          <button type="button" className="paste__clear" onClick={reset} aria-label="Clear">
            <Cross />
          </button>
        ) : null}
        {desktop ? (
          <button
            type="button"
            className="btn btn--sm paste__folder"
            onClick={() => void chooseFolder()}
            disabled={detecting}
          >
            {detecting ? <Spinner /> : <Folder />} Choose folder
          </button>
        ) : null}
      </div>

      {/* The how-to, only while there is nothing yet: once a repository is
          listed above, the box explains itself and the panel stays short. */}
      {parsed.kind === 'empty' && !offer && !detectError && state.repos.length === 0 ? (
        <p className="repo-add__lede">
          Works with <code>github.com/acme/app</code>, <code>acme/app</code>,{' '}
          <code>git@github.com:acme/app.git</code>
          {desktop ? ', or a folder on this computer' : ''}. Lobstack works on a branch of its own in
          every conversation, so nothing you have is touched.
        </p>
      ) : null}
      {parsed.kind === 'invalid' ? <p className="repo-add__error">{parsed.message}</p> : null}
      {detectError ? <p className="repo-add__error">{detectError}</p> : null}

      {offer ? (
        <div className="repo-offer">
          <p className="repo-offer__what">
            <strong>{offer.name}</strong> isn’t a git repository yet.
            {offer.fileCount > 0
              ? ` Lobstack can set it up, keeping the ${offer.fileCount} ${offer.fileCount === 1 ? 'file' : 'files'} in it.`
              : ' Lobstack can set it up so an agent has somewhere to build.'}
          </p>
          <p className="repo-offer__how">
            This runs <code>git init</code> and makes one commit there. Each conversation then works on
            its own branch, which you can read and merge yourself.
          </p>
          <div className="repo-offer__actions">
            <button type="button" className="btn btn--primary" onClick={() => void setUpFolder()} disabled={detecting}>
              {detecting ? <Spinner /> : null} Set it up
            </button>
            <button type="button" className="btn" onClick={() => setOffer(null)}>
              Not now
            </button>
          </div>
        </div>
      ) : null}

      {parsed.kind === 'local' && !folder && !offer ? (
        <div className="repo-add__foot">
          <button type="submit" className="btn btn--primary" disabled={detecting}>
            {detecting ? <Spinner /> : null} Use this folder
          </button>
        </div>
      ) : null}

      {clone || folder ? (
        <div className="found">
          <div className="found__head">
            <span className="found__mark" aria-hidden="true">
              {folder ? <Folder /> : clone?.host === 'github' ? <GitHubMark /> : <LinkIcon />}
            </span>
            <span className="found__id">
              {folder ? (
                <span className="found__name" title={folder.path}>
                  {folder.path}
                </span>
              ) : (
                <>
                  <span className="found__owner">{clone!.owner} /</span>{' '}
                  <span className="found__name">{clone!.name}</span>
                  <span className="found__host">{clone!.hostname}</span>
                </>
              )}
            </span>
            <ProbeBadge probe={probe} folder={folder} />
          </div>

          {clone?.translatedFrom === 'ssh' ? (
            <p className="found__note">Read as its https address — Lobstack clones over https.</p>
          ) : null}
          {clone?.branch && probeResult?.defaultBranch && clone.branch !== probeResult.defaultBranch ? (
            <p className="found__note">
              The link names <code>{clone.branch}</code>; agents branch from the default,{' '}
              <code>{probeResult.defaultBranch}</code>.
            </p>
          ) : null}
          {probeResult && !probeResult.reachable ? (
            <p className={probeResult.needsAuth || probeResult.gitMissing ? 'found__note' : 'repo-add__error'}>
              {probeResult.message}
              {probeResult.gitMissing && probeResult.helpUrl ? (
                <>
                  {' '}
                  <a className="linkish" href={probeResult.helpUrl} target="_blank" rel="noreferrer noopener">
                    Get Git
                  </a>
                </>
              ) : null}
            </p>
          ) : null}

          {clone && (probeResult?.needsAuth || access !== 'none') ? (
            <fieldset className="access">
              <legend className="label">{lender ? 'Access' : 'Access token'}</legend>
              {lender ? (
                <label className={`access__opt${access === 'connector' ? ' is-on' : ''}`}>
                  <input
                    type="radio"
                    name="repo-access"
                    checked={access === 'connector'}
                    onChange={() => setAccess('connector')}
                  />
                  <span>
                    Use my {lender.label} connection
                    <span className="access__sub">Its token is copied to this repository, not shared.</span>
                  </span>
                </label>
              ) : null}
              {/* A choice of one is not a choice: with no connection to borrow
                  from, this is just the token field and what happens to it. */}
              {lender ? (
                <label className={`access__opt${access === 'token' ? ' is-on' : ''}`}>
                  <input type="radio" name="repo-access" checked={access === 'token'} onChange={() => setAccess('token')} />
                  <span>
                    Paste a token
                    <span className="access__sub">{TOKEN_NOTE}</span>
                  </span>
                </label>
              ) : (
                <p className="access__sub">{TOKEN_NOTE}</p>
              )}
              {access === 'token' ? (
                <input
                  className="field field--mono"
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={clone.host === 'gitlab' ? 'glpat-…' : 'ghp_… or github_pat_…'}
                  aria-label="Access token"
                  autoComplete="off"
                  autoFocus
                />
              ) : null}
            </fieldset>
          ) : null}

          <div className="found__foot">
            <label className="found__named">
              <span className="label">Call it</span>
              <input
                className="field"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameTouched(true);
                }}
                aria-label="Repository name"
              />
            </label>
            <div className="found__actions">
              <button type="button" className="btn btn--quiet" onClick={reset}>
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={!canAdd || blockedOnAccess}>
                {busy ? <Spinner /> : null} {folder ? 'Add folder' : 'Add repository'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </form>
  );
}

const TOKEN_NOTE =
  'Encrypted on this computer, never on the repository record. It clones and pushes, so give it the access you want an agent to have.';

type ProbeState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | {
      kind: 'done';
      result: {
        reachable: boolean;
        needsAuth: boolean;
        gitMissing?: boolean;
        helpUrl?: string;
        defaultBranch: string | null;
        message: string;
      };
    };

/** What the server said, as a state: a dot and a word. */
function ProbeBadge({
  probe,
  folder,
}: {
  probe: ProbeState;
  folder: { branch: string } | null;
}): JSX.Element | null {
  if (folder) {
    return (
      <span className="state state--ok">
        <span className="state__dot" aria-hidden="true" />
        On this computer · {folder.branch}
      </span>
    );
  }
  if (probe.kind === 'checking') {
    return (
      <span className="state state--quiet">
        <Spinner /> Checking…
      </span>
    );
  }
  if (probe.kind !== 'done') return null;
  const r = probe.result;
  if (r.reachable) {
    return (
      <span className="state state--ok">
        <span className="state__dot" aria-hidden="true" />
        Found{r.defaultBranch ? ` · ${r.defaultBranch}` : ''}
      </span>
    );
  }
  // Git missing on this computer says nothing about the repository: never "Not found".
  if (r.gitMissing) {
    return (
      <span className="state state--wait">
        <span className="state__dot" aria-hidden="true" />
        Git needed
      </span>
    );
  }
  return (
    <span className={`state ${r.needsAuth ? 'state--wait' : 'state--bad'}`}>
      <span className="state__dot" aria-hidden="true" />
      {r.needsAuth ? 'Needs access' : 'Not found'}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* The panel                                                           */
/* ------------------------------------------------------------------ */

export function RepoPanel({ botId, onClose }: { botId?: Id; onClose?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bot = botId ? botById(state, botId) : undefined;
  /*
   * The panel fetched on every open and rendered nothing while it was in
   * flight, so a slow list looked like an empty one -- and an empty one is a
   * screen that says "add your first repository", which is a different claim
   * entirely.
   */
  const [loading, setLoading] = useState(!state.reposLoaded);

  /*
   * Fetch on open as well. The bootstrap carries the list, so this is a
   * refresh -- a clone that finished while the window was elsewhere -- and
   * `loading` is true only when the list has never arrived at all.
   */
  useEffect(() => {
    let live = true;
    void actions.refreshRepos().finally(() => {
      if (live) setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [actions]);

  /*
   * Escape closes it. It had no key handler, no click-outside and no close
   * button -- the only way out was the same chip that opened it, which is a
   * thing you have to remember rather than a thing you can see.
   */
  useEffect(() => {
    if (!onClose) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  /*
   * The code itself, in the canvas: the bound repository on this
   * conversation's branch, any other on its default branch. The panel steps
   * aside, as it does for anything else that opens.
   */
  const threadId = state.view.kind === 'thread' ? state.view.threadId : null;
  const bound = bot?.repoId ? state.repos.find((r) => r.id === bot.repoId && r.state === 'ready') : undefined;
  const openCode = (repoId: Id): void => {
    canvasState.openCode(repoId, { threadId: repoId === bound?.id ? threadId : null, ref: null });
    onClose?.();
  };

  function choose(repoId: Id | null): void {
    if (!bot || bot.repoId === repoId) return;
    void actions.updateBot(bot.id, { repoId });
  }

  return (
    <div className="repo-panel">
      <div className="repo-panel__top">
        {bot ? (
          <p className="repo-panel__lede">
            <strong>{bot.name}</strong> runs commands in the repository picked here, in a checkout
            of its own per conversation. Every command waits for you to approve it.
          </p>
        ) : (
          <span />
        )}
        <span className="repo-panel__tools">
          {bound ? (
            <button
              type="button"
              className="btn btn--sm repo-panel__code"
              onClick={() => openCode(bound.id)}
              title={`Browse ${bound.name}’s branches and files in the canvas`}
            >
              <CodeGlyph size={14} />
              Code
            </button>
          ) : null}
          {onClose ? (
            <button type="button" className="repo-panel__close" onClick={onClose} title="Close">
              <Cross />
            </button>
          ) : null}
        </span>
      </div>

      {loading && state.repos.length === 0 ? (
        <p className="repo-panel__lede repo-panel__loading">
          <Spinner /> Looking for repositories…
        </p>
      ) : null}

      {!loading && state.repos.length === 0 ? (
        <p className="repo-panel__lede">
          No repositories yet. Add one below and this agent can run commands in it.
        </p>
      ) : null}

      {/*
        Only the list scrolls. The sentence above it and the box below it stay
        where they are, so with ten repositories the way to add an eleventh is
        still on screen, and so is what this panel is for.
      */}
      {state.repos.length > 0 ? (
        <div className="repo-panel__list">
        <ul className="repo-list">
          {state.repos.map((r) => (
            <RepoRow
              key={r.id}
              repo={r}
              {...(bot ? { chosen: bot.repoId === r.id, onChoose: () => choose(r.id) } : {})}
              onCode={() => openCode(r.id)}
            />
          ))}
          {bot ? (
            <li className={`repo repo--none${bot.repoId ? '' : ' is-chosen'}`}>
              <button
                type="button"
                className="repo__choose"
                aria-pressed={!bot.repoId}
                onClick={() => choose(null)}
              >
                <span className="repo__tick" aria-hidden="true">
                  {bot.repoId ? null : <Check />}
                </span>
                <span className="repo__name">No repository</span>
                <span className="repo__state">cannot run commands</span>
              </button>
            </li>
          ) : null}
        </ul>
        </div>
      ) : null}

      <RepoAdd {...(bot ? { onAdded: (repo) => choose(repo.id) } : {})} />
    </div>
  );
}
