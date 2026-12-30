import { useEffect, useState } from 'react';
import type { MethodResults } from '@harness/core';
import { useActions } from '../../state/app.js';
import { openUrl } from '../../lib/openUrl.js';
import { ArrowOut, CopyIcon, Spinner } from '../Icon.js';
import { FileTab } from './FileTab.js';
import { PaneBar, PaneEmpty, PaneTitle } from './Pane.js';
import './link.css';

/*
 * A media link from a message, in the canvas (lib/links.ts).
 *
 * The daemon fetches it (`media.preview`) -- public addresses only, by the
 * bytes' own type, within the caps -- and it is then shown exactly like a
 * file: a picture on the stage with 1:1 and Fit, a video with its controls.
 * Never an <iframe> pointed at the address: that is a stranger's page inside
 * the app, and on a CDN that refuses framing it is a blank rectangle.
 *
 * When it cannot be shown, the tab says why and keeps the address and the
 * way out in front of the person: Open in Your Browser and Copy link.
 */

type State = { phase: 'loading' } | { phase: 'ready'; file: MethodResults['media.preview'] } | { phase: 'failed'; error: string };

function shortName(url: string): string {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split('/').pop() || u.hostname);
  } catch {
    return url;
  }
}

export function LinkTab({ url, focus }: { url: string; focus: boolean }): JSX.Element {
  const actions = useActions();
  const [state, setState] = useState<State>({ phase: 'loading' });

  useEffect(() => {
    let live = true;
    setState({ phase: 'loading' });
    void actions.previewMedia(url).then((r) => {
      if (!live) return;
      setState('error' in r ? { phase: 'failed', error: r.error } : { phase: 'ready', file: r });
    });
    return () => {
      live = false;
    };
  }, [actions, url]);

  if (state.phase === 'ready') {
    const f = state.file;
    return <FileTab target={{ sha256: f.sha256, name: f.name, mediaType: f.mediaType, bytes: f.bytes, title: shortName(url), sourceUrl: url }} focus={focus} />;
  }

  const open = (): void =>
    void openUrl(url).catch((err: unknown) => actions.store.toast('error', err instanceof Error ? err.message : 'That link could not be opened.'));
  const copy = (): void =>
    void navigator.clipboard.writeText(url).then(
      () => actions.store.toast('info', 'Link copied.'),
      () => actions.store.toast('error', 'Could not copy it.'),
    );
  return <LinkView url={url} error={state.phase === 'failed' ? state.error : null} onOpen={open} onCopy={copy} />;
}

/** The daemon's sentence without the half the title already says. */
function reason(error: string): string {
  const rest = error.replace(/^That link could not be shown here:\s*/i, '');
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : error;
}

/** The tab while it is fetching (`error` null) and when it cannot be shown: the address and the way out, always. */
export function LinkView({ url, error, onOpen, onCopy }: { url: string; error: string | null; onOpen: () => void; onCopy: () => void }): JSX.Element {
  return (
    <div className="linktab">
      <PaneBar label="This link">
        <PaneTitle name={shortName(url)} meta={error === null ? 'Fetching…' : 'Link'} />
      </PaneBar>
      {error === null ? (
        <p className="artv__waiting linktab__wait">
          <Spinner /> Fetching the file…
        </p>
      ) : (
        <PaneEmpty
          title="This link can’t be shown here"
          action={
            <div className="linktab__actions">
              <button type="button" className="btn btn--primary btn--sm" onClick={onOpen}>
                <ArrowOut size={13} /> Open in Your Browser
              </button>
              <button type="button" className="btn btn--sm" onClick={onCopy}>
                <CopyIcon size={13} /> Copy link
              </button>
            </div>
          }
        >
          {reason(error)}
        </PaneEmpty>
      )}
      <p className="linktab__url" title={url}>
        {url}
      </p>
    </div>
  );
}
