import { useEffect, useState } from 'react';
import type { Id, Repo } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { isDesktopShell, pickFolder } from '../lib/platform.js';
import { Check, Cross, GitHubMark, Plus, Refresh, Spinner, Trash } from './Icon.js';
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
}: {
  repo: Repo;
  /** Undefined when the panel is not binding anything -- then it is a list, not a choice. */
  chosen?: boolean;
  onChoose?: () => void;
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
                  {users.length === 1 ? 'One bot works' : `${users.length} bots work`} in it (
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

      {users.length > 0 ? (
        <p className="repo__bots">{users.map((b) => b.name).join(', ')} can run commands in it.</p>
      ) : null}

      {/*
        WHAT A COMMAND IN THIS REPOSITORY CAN REACH.
        Said on the row rather than behind the overflow menu, because it is a
        property of the repository a person should be able to read at a glance --
        and because the state that matters is the unrestricted one, which used to
        be the only state and was written down nowhere.
      */}
      {users.length > 0 ? (
        <p className="repo__detail">
          {repo.networkAllow === null
            ? 'Commands can reach the whole network.'
            : repo.networkAllow.length === 0
              ? 'Commands cannot reach the network at all.'
              : `Commands can reach ${repo.networkAllow.length} host(s): ` +
                `${repo.networkAllow.slice(0, 3).join(', ')}` +
                (repo.networkAllow.length > 3 ? ', …' : '') +
                '.'}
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
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  /* A folder that could become a repository, waiting on a yes. */
  const [offer, setOffer] = useState<{ path: string; name: string; fileCount: number } | null>(null);
  /* True when the chosen folder is a repository on this machine rather than
     something to clone: no URL to show, no token to ask for. */
  const [local, setLocal] = useState(false);
  // Set once a folder has been read successfully, so the form can say what it
  // found instead of asking for a token nobody needs for a repo already
  // cloned with its credential already configured.
  const [fromFolder, setFromFolder] = useState(false);

  function reset(): void {
    setOpen(false);
    setName('');
    setUrl('');
    setToken('');
    setFromFolder(false);
    setDetectError(null);
    setOffer(null);
    setLocal(false);
  }

  function submit(e: React.FormEvent): void {
    e.preventDefault();
    const n = name.trim();
    const u = url.trim();
    if (!n || !u) return;
    setBusy(true);
    void actions
      .addRepo({
        name: n,
        remoteUrl: u,
        ...(local ? { kind: 'local' as const } : {}),
        /* A folder on this machine is never fetched, so a token would be a
           credential stored for nothing. */
        ...(!local && token.trim() ? { token: token.trim() } : {}),
      })
      .then((repo) => {
        setBusy(false);
        if (!repo) return;
        reset();
        /*
         * Bind it straight away when the panel is binding. Adding a repository
         * from inside a bot's own thread and then having to pick it from a list
         * of one is the kind of step that only makes sense to whoever wrote the
         * screen.
         */
        onAdded?.(repo);
      });
  }

  /*
   * The one-click path: pick a folder that is already a clone of something,
   * read its own `origin` and current branch, and land in the same form
   * pre-filled — reviewed and confirmed with one more click, never cloned
   * sight unseen. `pickFolder` resolves to null both on cancel and outside
   * the desktop shell, and either way there is nothing more to do here.
   */
  async function chooseFolder(): Promise<void> {
    const path = await pickFolder();
    if (!path) return;
    setDetecting(true);
    setDetectError(null);
    setOffer(null);
    const detected = await actions.detectLocalRepo(path);
    setDetecting(false);
    if (!detected.ok) {
      setDetectError(detected.message);
      return;
    }

    /*
     * A folder that is not a repository is not an error any more.
     *
     * It used to be: "has no origin remote git can read. It needs to be a
     * clone of a repository that has one, not a fresh or bare working tree."
     * A true sentence, in red, telling somebody their new project was the
     * wrong shape. The requirement was ours, not theirs -- and `git init` is
     * a thing we can offer rather than a thing they should have known.
     *
     * Offered, never done silently. It writes a `.git` into a directory they
     * own, and a side effect they did not ask for is a side effect they find
     * later with no idea where it came from.
     */
    if (detected.kind === 'plain') {
      setOffer({ path, name: detected.name, fileCount: detected.fileCount ?? 0 });
      return;
    }

    setName(detected.name);
    setUrl(detected.remoteUrl);
    setLocal(detected.kind === 'local');
    setFromFolder(true);
    setOpen(true);
  }

  /** Accepted the offer: initialise the folder, then carry on as normal. */
  async function setUpFolder(): Promise<void> {
    if (!offer) return;
    setDetecting(true);
    const out = await actions.initRepoFolder(offer.path);
    setDetecting(false);
    if (!out.ok) {
      setOffer(null);
      setDetectError(out.message);
      return;
    }
    setOffer(null);
    setName(out.name);
    setUrl(out.remoteUrl);
    setLocal(true);
    setFromFolder(true);
    setOpen(true);
  }

  /*
   * Asked once. It was called three times in one render -- driving the button
   * set, which button is primary, and the lede copy, independently. Three
   * calls that must agree, with nothing making them agree.
   */
  const desktop = isDesktopShell();

  if (!open) {
    return (
      <div className="repo-add">
        <div className="repo-add__choices">
          {desktop ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void chooseFolder()}
              disabled={detecting}
            >
              {detecting ? <Spinner /> : <Plus />} Choose a folder…
            </button>
          ) : null}
          <button
            type="button"
            className={desktop ? 'btn' : 'btn btn--primary'}
            onClick={() => setOpen(true)}
          >
            <GitHubMark /> Paste a URL
          </button>
        </div>
        <p className="repo-add__lede">
          {/* This used to say "pick a folder you have already cloned", which
              was the sentence that made a new project look unsupported. Any
              folder works now; one that is not a repository gets offered a
              setup rather than a refusal. */}
          {desktop
            ? 'Pick any folder — a clone, or a project that is not in git yet. Lob Bot works on a branch of its own per conversation, so your working copy is never touched.'
            : 'Paste the HTTPS address of a repository. Lob Bot clones a checkout of its own, so nothing you already have on disk is touched.'}
        </p>
        {detectError ? <p className="repo-add__error">{detectError}</p> : null}

        {/*
          * The offer. Where a refusal used to be.
          *
          * It says what it will do, in the folder's own name, before doing
          * it -- `git init` in a directory somebody owns is a side effect,
          * and one they should be able to see coming.
          */}
        {offer ? (
          <div className="repo-offer">
            <p className="repo-offer__what">
              <strong>{offer.name}</strong> is not a git repository yet.
              {offer.fileCount > 0
                ? ` Lob Bot can set it up, keeping the ${offer.fileCount} ${
                    offer.fileCount === 1 ? 'file' : 'files'
                  } already in it.`
                : ' Lob Bot can set it up so a bot has somewhere to build.'}
            </p>
            <p className="repo-offer__how">
              This runs <code>git init</code> and makes one commit in that folder. Your work then
              lives on a branch per conversation, which you can read and merge yourself.
            </p>
            <div className="repo-offer__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void setUpFolder()}
                disabled={detecting}
              >
                {detecting ? <Spinner /> : null} Set it up
              </button>
              <button type="button" className="btn" onClick={() => setOffer(null)}>
                Not now
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <form className="repo-add__form" onSubmit={submit}>
      <p className="repo-add__lede">
        {local
          ? 'A folder on this machine. Nothing is cloned — each conversation gets its own branch in it, and your working copy stays as it is.'
          : fromFolder
            ? 'Read from the folder you picked. Check it over, then add it.'
            : 'Lob Bot clones its own checkout of this repository.'}
      </p>

      <label className="field" htmlFor="repo-name">
        <span className="field__label">Name</span>
        <input
          id="repo-name"
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="checkout"
          autoFocus={!fromFolder}
        />
        <span className="field__hint">What you will call it. Bots see this name.</span>
      </label>

      <label className="field" htmlFor="repo-url">
        <span className="field__label">{local ? 'Folder' : 'HTTPS address'}</span>
        <input
          id="repo-url"
          className="input"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={local ? '' : 'https://github.com/you/your-repo.git'}
          /* The path came from a native folder picker. Letting somebody
             retype it can only turn a working path into a broken one. */
          readOnly={local}
        />
        <span className="field__hint">
          {local
            ? 'The folder you picked. Bots work on a branch in it, never in your checkout.'
            : fromFolder
              ? 'Read from the folder’s own origin remote. Change it if that is the wrong one.'
              : 'Must be https. An ssh address would sit waiting for a passphrase nobody can type.'}
        </span>
      </label>

      {/* Nothing is fetched over the network for a folder on this machine, so
          a token would be a credential stored for no reason. The server
          refuses one rather than ignoring it; this is why it never asks. */}
      {local ? null : (
      <label className="field" htmlFor="repo-token">
        <span className="field__label">
          Access token <span className="field__optional">optional</span>
        </span>
        <input
          id="repo-token"
          className="input"
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Leave empty for a public repository"
          autoComplete="off"
          autoFocus={fromFolder}
        />
        {/*
          Said plainly, because it is a credential with write access to
          somebody's code and because the provider panel once claimed an
          encryption it did not have.
        */}
        <span className="field__hint">
          Kept in this machine’s credential store, never on the repository record, and taken back
          out of the clone’s config once cloning is done. It fetches and pushes, so give it the
          access you want a bot to have.
        </span>
      </label>
      )}

      <div className="repo-add__foot">
        <button type="button" className="btn" onClick={reset}>
          Cancel
        </button>
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy || !name.trim() || !url.trim()}
        >
          {busy ? <Spinner /> : null} Add and clone
        </button>
      </div>
    </form>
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
  const [loading, setLoading] = useState(state.repos.length === 0);

  /*
   * Fetch on open, because nothing else does any more.
   *
   * `state.repos` used to be filled by visiting the Repositories screen or
   * Connectors. The screen is gone, so on a fresh launch this list would have
   * been empty while repositories existed -- the panel telling you to add your
   * first one on top of three you already had.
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
        {onClose ? (
          <button type="button" className="repo-panel__close" onClick={onClose} title="Close">
            <Cross />
          </button>
        ) : null}
      </div>

      {loading && state.repos.length === 0 ? (
        <p className="repo-panel__lede repo-panel__loading">
          <Spinner /> Looking for repositories…
        </p>
      ) : null}

      {!loading && state.repos.length === 0 ? (
        <p className="repo-panel__lede">
          No repositories yet. Add one below and this bot can run commands in it.
        </p>
      ) : null}

      {state.repos.length > 0 ? (
        <ul className="repo-list">
          {state.repos.map((r) => (
            <RepoRow
              key={r.id}
              repo={r}
              {...(bot ? { chosen: bot.repoId === r.id, onChoose: () => choose(r.id) } : {})}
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
      ) : null}

      <RepoAdd {...(bot ? { onAdded: (repo) => choose(repo.id) } : {})} />
    </div>
  );
}
