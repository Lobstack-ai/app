import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Artifact, ArtifactKind, Id } from '@harness/core';
import { useActions, useAppState, useFileResolver } from '../state/app.js';
import {
  decodeText,
  openArtifactExternally,
  printDocument,
  saveArtifactAs,
  typeLabelFor,
} from '../lib/attachmentUrl.js';
import { formatBytes, formatRelative } from '../lib/format.js';
import { Select } from './Select.js';
import { renderMarkdown } from '../lib/markdown.js';
import { resolveFormat, type PreviewKind } from '../lib/preview/formats.js';
import { enhance } from '../lib/preview/enhance.js';
import { useHighlighterVersion } from '../lib/preview/highlight.js';
import type { Deck, Sheet, ZipEntry } from '../lib/preview/ooxml.js';
import { Cross, Page, Spinner } from './Icon.js';
import { useExitThen } from '../lib/presence.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import { useFileData } from './preview/hooks.js';
import { CodeView } from './preview/CodeView.js';
import { CsvView } from './preview/CsvView.js';
import { SvgView } from './preview/SvgView.js';
import { HtmlFrame } from './preview/HtmlFrame.js';
import { MermaidView } from './preview/MermaidView.js';
import { MediaView } from './preview/MediaView.js';
import { sourceUrlOf } from '../lib/links.js';

/* Renderers only the viewer uses load with the first file that needs one,
   so the first window does not carry them. The thread's inline previews
   (code, tables, pages, pictures, media) are imported directly above. */
const JsonView = lazy(() => import('./preview/JsonView.js').then((m) => ({ default: m.JsonView })));
const PdfView = lazy(() => import('./preview/PdfView.js').then((m) => ({ default: m.PdfView })));
const SheetView = lazy(() => import('./preview/SheetView.js').then((m) => ({ default: m.SheetView })));
const SlidesView = lazy(() => import('./preview/SlidesView.js').then((m) => ({ default: m.SlidesView })));
const NotebookView = lazy(() => import('./preview/NotebookView.js').then((m) => ({ default: m.NotebookView })));
const IcsView = lazy(() => import('./preview/MiscViews.js').then((m) => ({ default: m.IcsView })));
const ZipView = lazy(() => import('./preview/MiscViews.js').then((m) => ({ default: m.ZipView })));
import './artifactviewer.css';
import './preview/preview.css';

/*
 * Looking at a file a bot made.
 *
 * WHAT WAS WRONG, ONCE. The chip was a button that called `downloadArtifact`,
 * which in the desktop shell did nothing at all -- no download handler is
 * registered on the webview. Then the viewer drew images and text and sent
 * everything else to the operating system, which was honest and not enough:
 * a bot that writes a spreadsheet, a deck or a PDF should be able to show it.
 *
 * WHAT IT DOES NOW. The format table (lib/preview/formats.ts) names a
 * renderer for each kind of file, and this component is the switch. Every
 * renderer draws from markup this app builds, except two that cannot:
 *
 *   HTML  in a sandboxed frame without same-origin (HtmlFrame.tsx), scripts
 *         off unless the person turns them on for this page.
 *   SVG   sanitised, into an <img> from a blob (SvgView.tsx), never the DOM.
 *
 * Heavy parsers -- pdf.js, KaTeX, Mermaid, the Office readers -- are lazy
 * chunks, loaded the first time a file needs them. Open (in the person's own
 * app) and Save a copy are there for every file, because looking at a file is
 * not the same as keeping or editing it.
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
  /** Set for a file a bot made (not a person's attachment): the canvas can edit, ask and compare. */
  artifactId?: Id;
  kind?: ArtifactKind;
  seriesId?: Id | null;
  version?: number;
  author?: 'bot' | 'person';
  /** Where it came from on the web: media a connector made, or a link previewed. Offers Open in Your Browser and Copy link. */
  sourceUrl?: string;
}

/** A bot's file as the viewer and the canvas open it. */
export function artifactTarget(a: Artifact): ViewerTarget {
  const sourceUrl = sourceUrlOf(a);
  return {
    sha256: a.sha256,
    name: a.name,
    mediaType: a.mediaType,
    bytes: a.bytes,
    ...(a.title ? { title: a.title } : {}),
    createdAt: a.createdAt,
    artifactId: a.id,
    kind: a.kind,
    seriesId: a.seriesId ?? a.id,
    ...(a.version ? { version: a.version } : {}),
    ...(a.author ? { author: a.author } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
  };
}

/** Kinds with two ways to look at them: [the rendered view, the source]. */
const MODES: Partial<Record<PreviewKind, [string, string]>> = {
  markdown: ['Document', 'Markdown'],
  html: ['Page', 'Source'],
  svg: ['Picture', 'Source'],
  csv: ['Table', 'Source'],
  json: ['Tree', 'Raw'],
  mermaid: ['Diagram', 'Source'],
  pptx: ['Slides', 'Outline'],
};

/** How much of a text file is decoded. Tables and trees need all of it. */
const TEXT_LIMIT: Partial<Record<PreviewKind, number>> = {
  csv: 8_000_000,
  json: 8_000_000,
  notebook: 20_000_000,
  html: 4_000_000,
  svg: 4_000_000,
};

type Parsed =
  | { type: 'text'; text: string }
  | { type: 'bytes'; bytes: Uint8Array }
  | { type: 'sheets'; sheets: Sheet[] }
  | { type: 'doc'; html: string }
  | { type: 'deck'; deck: Deck }
  | { type: 'zip'; entries: ZipEntry[] }
  | { type: 'none' };

const TEXT_KINDS = new Set<PreviewKind>(['markdown', 'text', 'code', 'json', 'csv', 'html', 'svg', 'notebook', 'mermaid', 'ics']);

async function parse(kind: PreviewKind | null, bytes: Uint8Array): Promise<Parsed> {
  if (!kind) return { type: 'none' };
  if (TEXT_KINDS.has(kind)) return { type: 'text', text: decodeText(bytes, TEXT_LIMIT[kind] ?? 400_000) };
  if (kind === 'pdf') return { type: 'bytes', bytes };
  if (kind === 'xlsx' || kind === 'docx' || kind === 'pptx' || kind === 'zip') {
    const office = await import('../lib/preview/ooxml.js');
    if (kind === 'xlsx') return { type: 'sheets', sheets: office.readXlsx(bytes) };
    if (kind === 'docx') return { type: 'doc', html: office.readDocx(bytes).html };
    if (kind === 'pptx') return { type: 'deck', deck: office.readPptx(bytes) };
    return { type: 'zip', entries: office.listZip(bytes) };
  }
  return { type: 'none' };
}

/** What `useArtifactBody` gives the frame around it: the body, and what it knows about the file. */
export interface ArtifactBody {
  kind: PreviewKind | null;
  format: string | null;
  /** The file's words, for a text format, once loaded. */
  text: string | null;
  /** A rendered document's HTML (Markdown or Word), for printing. */
  docHtml: string;
  loaded: boolean;
  failed: string | null;
  /** [rendered, source] when the format has two views. */
  modes: [string, string] | undefined;
  element: ReactNode;
  bodyRef: RefObject<HTMLDivElement>;
}

/**
 * Kinds the canvas draws on its own stage (fit, zoom, pan, point), and how.
 * The viewer leaves this out and draws them as it always has.
 */
export interface StageRenderer {
  kinds: PreviewKind[];
  /** `text` is the file's text for a text format, null for a picture. */
  render: (kind: PreviewKind, text: string | null) => JSX.Element;
}

/**
 * The body of a file, drawn: shared by the full-screen viewer and the canvas,
 * so the two can never disagree about how a file looks.
 */
export function useArtifactBody(
  target: ViewerTarget,
  { source, scripts, stage }: { source: boolean; scripts: boolean; stage?: StageRenderer | undefined },
): ArtifactBody {
  const resolveImage = useFileResolver();
  const resolved = resolveFormat(target.mediaType, target.name);
  const kind = resolved?.kind ?? null;
  const media = kind === 'image' || kind === 'audio' || kind === 'video';
  const loaded = useFileData(target.sha256, (b) => parse(kind, b), kind !== null && !media);
  const failed = loaded.error;
  const data = loaded.value;
  const text = data?.type === 'text' ? data.text : null;

  /*
   * A Markdown file is a document, so it is shown as one: typeset, with the
   * source a click away. A Word file is converted to the same typeset page.
   */
  const hv = useHighlighterVersion(kind === 'markdown' && text !== null && text.includes('```'));
  const docHtml = useMemo(() => {
    if (kind === 'markdown' && text !== null) return renderMarkdown(text, { resolveImage });
    if (data?.type === 'doc') return data.html;
    return '';
    // `hv` is the highlighter arriving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, text, data, resolveImage, hv]);
  const article = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!docHtml || source) return undefined;
    const e = enhance(article.current);
    return e.cleanup;
  }, [docHtml, source]);

  /* Copy buttons inside a rendered document, delegated like the thread's. */
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    const onClick = (e: MouseEvent): void => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      const button = t.closest<HTMLButtonElement>('[data-copy]');
      if (!button || !el.contains(button)) return;
      const code = button.closest('.code-block')?.querySelector('code');
      void navigator.clipboard.writeText(code?.textContent ?? '').then(() => {
        button.textContent = 'Copied';
        window.setTimeout(() => (button.textContent = 'Copy'), 1400);
      });
    };
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, []);

  const staged = Boolean(stage && kind && !source && stage.kinds.includes(kind));

  const waiting = (
    <p className="artv__waiting">
      <Spinner /> Loading…
    </p>
  );

  const renderBody = (): JSX.Element | null => {
    if (failed) return <p className="hint err">{failed}</p>;
    if (kind === null) {
      /*
       * Not an apology. The app draws the formats in lib/preview/formats.ts;
       * for anything else the machine has something better, and the button
       * next to this sentence opens it there.
       */
      return (
        <p className="artv__handoff">
          Open it in whatever you normally use for {typeLabelFor(target.mediaType, target.name)}.
        </p>
      );
    }
    if (staged && media) return stage!.render(kind, null);
    if (media) {
      return <MediaView sha256={target.sha256} mediaType={target.mediaType} name={target.name} kind={kind as 'image' | 'audio' | 'video'} />;
    }
    if (!data) return waiting;
    if (data.type === 'text') {
      const t = data.text;
      if (staged) return stage!.render(kind, t);
      switch (kind) {
        case 'markdown':
          return source ? (
            <pre className="artv__text">{t}</pre>
          ) : (
            <article ref={article} className="doc prose" dangerouslySetInnerHTML={{ __html: docHtml }} />
          );
        case 'code':
          return <CodeView text={t} language={resolved?.language ?? null} />;
        case 'json':
          return <JsonView text={t} raw={source} />;
        case 'csv':
          return source ? <CodeView text={t} language={null} /> : <CsvView text={t} name={target.name} />;
        case 'html':
          return source ? (
            <CodeView text={t} language="xml" />
          ) : (
            <HtmlFrame text={t} sha256={target.sha256} title={target.title || target.name} scripts={scripts} />
          );
        case 'svg':
          return source ? <CodeView text={t} language="xml" /> : <SvgView text={t} alt={target.title || target.name} />;
        case 'notebook':
          return <NotebookView text={t} />;
        case 'mermaid':
          return <MermaidView text={t} source={source} />;
        case 'ics':
          return <IcsView text={t} />;
        default:
          return <pre className="artv__text">{t}</pre>;
      }
    }
    if (data.type === 'bytes') return <PdfView bytes={data.bytes} />;
    if (data.type === 'sheets') return <SheetView sheets={data.sheets} />;
    if (data.type === 'doc') {
      return <article ref={article} className="doc prose" dangerouslySetInnerHTML={{ __html: docHtml }} />;
    }
    if (data.type === 'deck') return <SlidesView deck={data.deck} outline={source} />;
    if (data.type === 'zip') return <ZipView entries={data.entries} />;
    return null;
  };

  return {
    kind,
    format: resolved?.format?.label ?? null,
    text,
    docHtml,
    loaded: Boolean(data) || media,
    failed,
    modes: MODES[kind ?? 'text'],
    bodyRef: body,
    element: (
      <div className={`artv__body artv__body--${kind ?? 'none'}${staged ? ' artv__body--staged' : ''}`} ref={body} data-kind={kind ?? ''}>
        <Suspense fallback={waiting}>{renderBody()}</Suspense>
      </div>
    ),
  };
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
  const [busy, setBusy] = useState<'open' | 'save' | 'print' | null>(null);

  /* The second view (source, raw, outline), and whether this page's scripts
     run. An app's do from the start: running is what an app is for, and it is
     sandboxed exactly as a page with scripts turned on. */
  const [source, setSource] = useState(false);
  const [scripts, setScripts] = useState(target.kind === 'app');
  useEffect(() => {
    setSource(false);
    setScripts(target.kind === 'app');
  }, [target.sha256, target.kind]);
  const view = useArtifactBody(target, { source, scripts });
  const { kind, docHtml, failed, modes } = view;
  const data = view.loaded ? true : null;
  const modeSeg = useSlidingIndicator<HTMLDivElement>(source);

  /* Escape closes it, like every other layer in this app. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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

  const printable = Boolean(docHtml);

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
              {view.format ? `${view.format} · ` : ''}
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

        {view.element}

        <footer className="artv__foot">
          {modes && data && !failed ? (
            <div className="segmented artv__mode" role="radiogroup" aria-label="Show" ref={modeSeg}>
              {modes.map((label, i) => {
                const on = (i === 1) === source;
                return (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`segmented__btn${on ? ' is-on' : ''}`}
                    onClick={() => setSource(i === 1)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}
          {kind === 'html' && data && !source && target.kind !== 'app' ? (
            /*
             * Off by default and per page: a bot's report rarely needs its
             * scripts, and a page that does (a chart library, a calculator)
             * still runs sandboxed, as an opaque origin, with no network.
             */
            <button
              type="button"
              className={`artv__toggle${scripts ? ' is-on' : ''}`}
              aria-pressed={scripts}
              onClick={() => setScripts((s) => !s)}
              title="Scripts run sandboxed, with no access to the app or the network"
            >
              <span className="artv__toggle-box" aria-hidden="true" />
              Run scripts in this page
            </button>
          ) : null}
          <span className="artv__spacer" />
          {printable ? (
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => {
                setBusy('print');
                void printDocument(docHtml, target.title || target.name.replace(/\.(md|docx)$/i, ''), state.workspace?.logo)
                  .catch((err: unknown) =>
                    actions.store.toast('error', err instanceof Error ? err.message : 'Could not print it.'),
                  )
                  .finally(() => setBusy(null));
              }}
            >
              {busy === 'print' ? <Spinner /> : null}
              Save as PDF…
            </button>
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
