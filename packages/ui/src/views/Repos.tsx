import { useState } from 'react';
import type { Repo } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { isDesktopShell, pickFolder } from '../lib/platform.js';
import { Plus, Refresh, Spinner, Trash, GitHubMark } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import './views.css';

/**
 * Repositories.
 *
 * A bot bound to one of these gets a checkout of its own for every conversation
 * and can run commands inside it — the difference between a bot that writes a
 * file and hopes and one that runs the tests and reads the failure.
 *
 * Deliberately not symmetrical with Connectors. A connector is a credential
 * pointed at somebody else's API; a repository is a clone on this machine that
 * a bot may execute code inside. Same row shape, because the two answer the
 * same three questions — what it is, whether it works, who can use it — but the
 * copy never lets them feel interchangeable.
 */

function stateOf(repo: Repo): { text: string; bad: boolean } {
  switch (repo.state) {
    case 'ready':
      return { text: repo.defaultBranch, bad: false };
    case 'cloning':
      return { text: 'cloning…', bad: false };
    case 'pending':
      return { text: 'queued', bad: false };
    case 'error':
    default:
      return { text: 'could not clone', bad: true };
  }
}

function RepoRow({ repo }: { repo: Repo }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);

  const users = state.bots.filter((b) => !b.archived && b.repoId === repo.id);
  const status = stateOf(repo);

  if (confirming) {
    return (
      <li className="conn conn--confirming">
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

  return (
    <li className="conn">
      <span className="conn__name">{repo.name}</span>

      <span className={`conn__state${status.bad ? ' is-bad' : ''}`}>
        {working ? <Spinner /> : status.text}
      </span>

      <span className="conn__actions">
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

      <p className="conn__detail repo__url">
        {/^https:\/\/(www\.)?github\.com\//i.test(repo.remoteUrl) ? (
          <GitHubMark className="repo__host" />
        ) : null}
        <span className="repo__url-text">{repo.remoteUrl}</span>
      </p>

      {/*
        The reason, verbatim, when a clone failed.
        A chip reading "could not clone" and nothing else sends someone to a log
        file for a message the daemon already has — and it is nearly always one
        of three things a sentence fixes: a private repo with no token, a typo,
        or no git on the machine.
      */}
      {repo.state === 'error' && repo.error ? (
        <p className="conn__detail is-bad">{repo.error}</p>
      ) : null}

      <p className="conn__bots">
        {users.length === 0
          ? 'No bot works in this yet — bind it on a bot’s profile.'
          : `${users.map((b) => b.name).join(', ')} can run commands in it.`}
      </p>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Add                                                                 */
/* ------------------------------------------------------------------ */

function AddRepo(): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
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
  }

  function submit(e: React.FormEvent): void {
    e.preventDefault();
    const n = name.trim();
    const u = url.trim();
    if (!n || !u) return;
    setBusy(true);
    void actions
      .addRepo({ name: n, remoteUrl: u, ...(token.trim() ? { token: token.trim() } : {}) })
      .then((repo) => {
        setBusy(false);
        if (!repo) return;
        reset();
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
    const detected = await actions.detectLocalRepo(path);
    setDetecting(false);
    if (!detected.ok) {
      setDetectError(detected.message);
      return;
    }
    setName(detected.name);
    setUrl(detected.remoteUrl);
    setFromFolder(true);
    setOpen(true);
  }

  if (!open) {
    return (
      <div className="repo-add">
        <div className="repo-add__choices">
          {isDesktopShell() ? (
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
            className={isDesktopShell() ? 'btn' : 'btn btn--primary'}
            onClick={() => setOpen(true)}
          >
            <GitHubMark /> Paste a URL
          </button>
        </div>
        <p className="repo-add__lede">
          {isDesktopShell()
            ? 'Pick a folder you have already cloned and its address is read from the folder itself. Lob Bot keeps its own checkout either way, so your working copy is never touched.'
            : 'Paste the HTTPS address of a repository. Lob Bot clones a checkout of its own, so nothing you already have on disk is touched.'}
        </p>
        {detectError ? <p className="repo-add__error">{detectError}</p> : null}
      </div>
    );
  }

  return (
    <form className="repo-add__form" onSubmit={submit}>
      <p className="repo-add__lede">
        {fromFolder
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
        <span className="field__label">HTTPS address</span>
        <input
          id="repo-url"
          className="input"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/you/your-repo.git"
        />
        <span className="field__hint">
          {fromFolder
            ? 'Read from the folder’s own origin remote. Change it if that is the wrong one.'
            : 'Must be https. An ssh address would sit waiting for a passphrase nobody can type.'}
        </span>
      </label>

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

export function Repos(): JSX.Element {
  const state = useAppState();

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Repositories</h1>
        <p className="page__sub">
          A bot bound to a repository gets a checkout of its own in every conversation and can run
          commands in it — build, test, commit, push. Every command waits for you to approve it, and
          none of them run on a schedule with nobody watching.
        </p>
      </header>

      <div className="page__body">
        <section className="block">
          <h2 className="sect-title block__title">Add a repository</h2>
          <AddRepo />
        </section>

        <section className="block">
          <h2 className="sect-title block__title">Your repositories</h2>
          {state.repos.length === 0 ? (
            <p className="empty empty--tight">
              <span className="empty__lead">Nothing here yet.</span>
              <span className="empty__note">
                Add one above, then bind it to a bot on that bot’s profile. Until a bot is bound, no
                command can be run at all.
              </span>
            </p>
          ) : (
            <ul className="conn-list">
              {state.repos.map((r) => (
                <RepoRow key={r.id} repo={r} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
