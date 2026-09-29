import { useEffect, useMemo, useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import {
  artifactText,
  loadAttachmentUrl,
  openArtifactExternally,
  previewKindFor,
  printDocument,
  saveArtifactAs,
  typeLabelFor,
} from '../lib/attachmentUrl.js';
import { formatBytes, formatRelative } from '../lib/format.js';
import { Select } from './Select.js';
import { renderMarkdown } from '../lib/markdown.js';
import { Cross, Page, Spinner } from './Icon.js';
import { useExitThen } from '../lib/presence.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import './artifactviewer.css';

/*
 * Looking at a file a bot made.
 *
 * WHAT WAS WRONG. The chip was a button that called `downloadArtifact`, which
 * builds a blob URL and clicks an `<a download>`. In a browser tab that works.
 * In the desktop shell nothing happens AT ALL — no download handler is
 * registered on the webview, so WKWebView and WebKitGTK ignore the attribute
 * entirely. A bot could produce a PDF and hand you a chip that did nothing
 * when you clicked it, with no error, because from the page's point of view
 * the click succeeded.
 *
 * WHAT THIS DOES INSTEAD. Three answers, picked by what the file is:
 *
 *   images  rendered here, from a blob typed by our own database row —
 *           `img-src blob:` is already allowed and this is the whole reason
 *           that rule exists.
 *   text    decoded and shown in a <pre>. Never as markup: `text/html` and
 *           SVG are documents this origin would execute, and showing their
 *           source is safe where rendering them is not.
 *   else    handed to the operating system, which already has a PDF viewer,
 *           a video player and a spreadsheet, none of which this app should
 *           be trying to become.
 *
 * And a Save a copy for all three, because looking at a file is not the same
 * as keeping it.
 */

export interface ViewerTarget {
  sha256: string;
  name: string;
  mediaType: string;
  bytes: number;
  title?: string;
  /** When it was written; shown beside each version. */
  createdAt?: string;
  /**
   * Earlier versions of the same document, newest first -- a routine that
   * rewrites the weekly report every Monday. The viewer opens on the target
   * and offers these in a menu.
   */
  versions?: ViewerTarget[];
}

export function ArtifactViewer({
  target: latest,
  onClose: closeNow,
}: {
  target: ViewerTarget;
  onClose: () => void;
}): JSX.Element {
  // Every way out (Escape, the scrim, the close button) plays the exit first.
  const exit = useExitThen(closeNow);
  const onClose = exit.close;
  const actions = useActions();
  const state = useAppState();
  /* Which version is on screen. The latest unless someone picked another. */
  const [picked, setPicked] = useState(latest.sha256);
  useEffect(() => setPicked(latest.sha256), [latest.sha256]);
  const all = useMemo(() => [latest, ...(latest.versions ?? [])], [latest]);
  const target = all.find((v) => v.sha256 === picked) ?? latest;
  const kind = previewKindFor(target.mediaType);
  const [text, setText] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<'open' | 'save' | 'print' | null>(null);
  /*
   * A Markdown file is a document, so it is shown as one: typeset, with the
   * source a click away. It used to open as raw source in a <pre>, which is
   * what "the formatting is rough" looked like from the outside -- the bot
   * had written headings and tables, and the app showed the pound signs.
   */
  const isDoc = /^text\/markdown\b/i.test(target.mediaType) || /\.md$/i.test(target.name);
  const [source, setSource] = useState(false);
  const modeSeg = useSlidingIndicator<HTMLDivElement>(source);
  const docHtml = useMemo(() => (isDoc && text !== null ? renderMarkdown(text) : ''), [isDoc, text]);

  /* Escape closes it, like every other layer in this app. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    let created: string | null = null;
    setText(null);
    setImageUrl(null);
    setFailed(null);

    if (kind === 'image') {
      void loadAttachmentUrl(target.sha256, target.mediaType)
        .then((url) => {
          if (!live) {
            URL.revokeObjectURL(url);
            return;
          }
          created = url;
          setImageUrl(url);
        })
        .catch((err: unknown) => {
          if (live) setFailed(err instanceof Error ? err.message : 'It could not be loaded.');
        });
    } else if (kind === 'text') {
      void artifactText(target.sha256)
        .then((t) => {
          if (live) setText(t);
        })
        .catch((err: unknown) => {
          if (live) setFailed(err instanceof Error ? err.message : 'It could not be read.');
        });
    }

    return () => {
      live = false;
      /* An object URL nobody revokes holds the whole file in memory for the
         life of the document. */
      if (created) URL.revokeObjectURL(created);
    };
  }, [kind, target.sha256, target.mediaType]);

  const act = (what: 'open' | 'save'): void => {
    setBusy(what);
    const run =
      what === 'open'
        ? openArtifactExternally(target.sha256, target.name).then(() => true)
        : saveArtifactAs(target.sha256, target.name);
    void run
      .then((done) => {
        /* `false` is a cancelled save dialog. Saying nothing is the correct
           response to somebody pressing Cancel. */
        if (what === 'save' && done) actions.store.toast('info', `Saved ${target.name}.`);
      })
      .catch((err: unknown) => {
        actions.store.toast(
          'error',
          err instanceof Error ? err.message : 'That file could not be opened.',
        );
      })
      .finally(() => setBusy(null));
  };

  return (
    <div className="artv" data-state={exit.state} role="dialog" aria-modal="true" aria-label={target.name}>
      {/* Click-away. A button rather than a div so it is reachable without a
          pointer, and labelled so it is not an unnamed control. */}
      <button type="button" className="artv__scrim" onClick={onClose} aria-label="Close" />

      <div className="artv__panel" onAnimationEnd={exit.onAnimationEnd}>
        <header className="artv__head">
          <span className="artv__glyph" aria-hidden="true">
            <Page size={15} />
          </span>
          <span className="artv__id">
            <span className="artv__name">{target.name}</span>
            <span className="artv__meta">
              {target.title ? `${target.title} · ` : ''}
              {formatBytes(target.bytes)}
            </span>
          </span>
          {all.length > 1 ? (
            <Select
              className="artv__versions"
              ariaLabel="Version"
              value={target.sha256}
              onChange={setPicked}
              options={all.map((v, i) => ({
                value: v.sha256,
                label: i === 0 ? 'Latest' : `Version ${all.length - i}`,
                ...(v.createdAt ? { note: formatRelative(v.createdAt) } : {}),
              }))}
            />
          ) : null}
          <button type="button" className="artv__close" onClick={onClose} title="Close">
            <Cross />
          </button>
        </header>

        <div className="artv__body">
          {failed ? <p className="hint err">{failed}</p> : null}

          {!failed && kind === 'image' ? (
            imageUrl ? (
              <img className="artv__image" src={imageUrl} alt={target.name} />
            ) : (
              <p className="artv__waiting">
                <Spinner /> Loading…
              </p>
            )
          ) : null}

          {!failed && kind === 'text' ? (
            text === null ? (
              <p className="artv__waiting">
                <Spinner /> Loading…
              </p>
            ) : (
              isDoc && !source ? (
                <article className="doc prose" dangerouslySetInnerHTML={{ __html: docHtml }} />
              ) : (
                <pre className="artv__text">{text}</pre>
              )
            )
          ) : null}

          {!failed && kind === null ? (
            /*
             * Not an apology. This app is not a PDF viewer and should not
             * pretend to be one — the machine already has something better,
             * and the button next to this sentence opens it there.
             */
            <p className="artv__handoff">
              Open it in whatever you normally use for {typeLabelFor(target.mediaType, target.name)}.
            </p>
          ) : null}
        </div>

        <footer className="artv__foot">
          {isDoc && text !== null ? (
            <>
              <div className="segmented artv__mode" role="radiogroup" aria-label="Show" ref={modeSeg}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!source}
                  className={`segmented__btn${source ? '' : ' is-on'}`}
                  onClick={() => setSource(false)}
                >
                  Document
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={source}
                  className={`segmented__btn${source ? ' is-on' : ''}`}
                  onClick={() => setSource(true)}
                >
                  Markdown
                </button>
              </div>
              <span className="artv__spacer" />
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => {
                  setBusy('print');
                  void printDocument(docHtml, target.title || target.name.replace(/\.md$/i, ''), state.workspace?.logo)
                    .catch((err: unknown) =>
                      actions.store.toast('error', err instanceof Error ? err.message : 'Could not print it.'),
                    )
                    .finally(() => setBusy(null));
                }}
              >
                {busy === 'print' ? <Spinner /> : null}
                Save as PDF…
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy !== null}
            onClick={() => act('open')}
          >
            {busy === 'open' ? <Spinner /> : null}
            Open
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => act('save')}
          >
            {busy === 'save' ? <Spinner /> : null}
            Save a copy…
          </button>
        </footer>
      </div>
    </div>
  );
}
