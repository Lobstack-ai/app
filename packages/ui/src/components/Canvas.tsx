import { useEffect, useRef, useState } from 'react';
import { isEditableText, leadArtifact, type Artifact, type ArtifactDetail, type Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { canvasState, useCanvas, CANVAS_MIN, canvasMax } from '../lib/canvasState.js';
import { bandFor } from '../lib/railState.js';
import { openArtifactExternally, saveArtifactAs } from '../lib/attachmentUrl.js';
import { formatBytes, formatRelative } from '../lib/format.js';
import { isTypingTarget } from '../lib/shortcuts.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import { ArtifactViewer, artifactTarget, useArtifactBody, type ViewerTarget } from './ArtifactViewer.js';
import { DiffView } from './DiffView.js';
import { fixturesRequested } from '../client/fixtures.js';
import { LiveBrowser } from './LiveBrowser.js';
import { Select } from './Select.js';
import { Tooltip } from './Tooltip.js';
import { OverflowMenu } from './Menu.js';
import { ArrowOut, Compare, CopyIcon, Cross, Download, Expand, Page, Pencil, Play, Spark, Speech, Spinner, ThumbDown, ThumbUp } from './Icon.js';
import { plain } from './TastePanel.js';
import type { MemoryItem } from '@harness/core';
import './canvas.css';

/*
 * The canvas (E5): a file open beside the conversation, to read, edit, ask
 * about and compare, without leaving the thread it came from.
 *
 * THE SHAPE. Wider than 1100px it is a pane to the right of the centre, the
 * width the person last dragged it to (40% to begin with). Narrower, it is a
 * sheet over the conversation; on a phone, the whole screen. The full-screen
 * viewer is still there, one button away, for a deck or a wide table.
 *
 * WHAT IT DOES WITH A BOT'S FILE.
 *  - Edit: the text, saved as the next version with the person as its
 *    author. Nothing is overwritten; every version stays.
 *  - Ask for a Change: what is selected goes to the bot with the request,
 *    in the conversation the file came from. Its revision is the next
 *    version, and it opens here when it lands.
 *  - Compare: any two versions, as a diff.
 * A person's own attachment opens here too, to look at; none of the three
 * apply to it.
 */

/**
 * Mounted once, beside the centre. Opens the canvas when a bot posts in the
 * conversation on screen, moves it to a revision of what it shows, and keeps
 * its width fitted to the window.
 */
export function CanvasHost(): JSX.Element | null {
  const canvas = useCanvas();
  const actions = useActions();
  const state = useAppState();

  useEffect(() => {
    /* For the fixtures build's screenshots, which have no bot browsing to click "Watch" on. */
    if (fixturesRequested()) (globalThis as { __canvas?: typeof canvasState }).__canvas = canvasState;
    const onResize = (): void => canvasState.resize(globalThis.innerWidth);
    globalThis.addEventListener('resize', onResize);
    return () => globalThis.removeEventListener('resize', onResize);
  }, []);

  /* Another workspace's files are not this one's. */
  useEffect(() => () => canvasState.close(), [state.activeWorkspaceId]);

  /* It takes the drawer's place: two panels on the right is one too many. */
  const open = canvas.target !== null || canvas.browser !== null;
  useEffect(() => {
    if (open && actions.store.getSnapshot().drawer) actions.setDrawer(null);
  }, [open, actions]);

  /*
   * A bot posted. Gathered per run for a moment, because one post can be
   * three files (a page, its Word copy, a PDF) and the canvas should open
   * once, on the one that stands for them.
   */
  useEffect(() => {
    const pending = new Map<Id, { files: Artifact[]; timer: ReturnType<typeof setTimeout> }>();
    const off = actions.listen('artifact.created', ({ artifact }) => {
      if (artifact.author === 'person') return;
      const shown = canvasState.getSnapshot().target;
      /* A revision of what is open: it replaces it, wherever the person is. */
      if (shown?.seriesId && artifact.seriesId === shown.seriesId) {
        canvasState.open(artifactTarget(artifact));
        return;
      }
      if (shown) return;
      if (bandFor(globalThis.innerWidth) !== 'wide') return;
      if (!artifact.messageId || !actions.store.getSnapshot().messageIds.includes(artifact.messageId)) return;
      const held = pending.get(artifact.runId);
      if (held) {
        held.files.push(artifact);
        return;
      }
      const timer = setTimeout(() => {
        const files = pending.get(artifact.runId)?.files ?? [];
        pending.delete(artifact.runId);
        const lead = leadArtifact(files);
        if (lead && !canvasState.getSnapshot().target) canvasState.open(artifactTarget(lead));
      }, 350);
      pending.set(artifact.runId, { files: [artifact], timer });
    });
    return () => {
      off();
      for (const p of pending.values()) clearTimeout(p.timer);
    };
  }, [actions]);

  if (canvas.browser) return <LiveBrowser key={canvas.browser} botId={canvas.browser} width={canvas.width} sheet={canvas.band !== 'wide'} />;
  if (!canvas.target) return null;
  return <Canvas key={canvas.target.seriesId ?? canvas.target.sha256} target={canvas.target} width={canvas.width} band={canvas.band} focus={canvas.focus} />;
}

type Mode = 'view' | 'edit' | 'compare';

function Canvas({ target, width, band, focus }: { target: ViewerTarget; width: number; band: string; focus: boolean }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const pane = useRef<HTMLElement>(null);
  const [detail, setDetail] = useState<ArtifactDetail | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [source, setSource] = useState(false);
  const [scripts, setScripts] = useState(target.kind === 'app');
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [selection, setSelection] = useState('');
  const [asking, setAsking] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [revising, setRevising] = useState<string | null>(null);
  const [compareWith, setCompareWith] = useState<Id | null>(null);
  const [diff, setDiff] = useState<{ text: string; identical: boolean } | { error: string } | null>(null);
  const [thumb, setThumb] = useState<'up' | 'down' | null>(null);
  const [why, setWhy] = useState<MemoryItem[] | null>(null);

  const id = target.artifactId ?? null;
  const editable = id !== null && isEditableText(target.mediaType, target.name);
  const view = useArtifactBody(target, { source, scripts });
  const modeSeg = useSlidingIndicator<HTMLDivElement>(source);

  /* The series, read again whenever a version is added to it. */
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    const load = (): void => void actions.ask('artifact.get', { artifactId: id }).then((d) => live && d && setDetail(d));
    load();
    const off = actions.listen('artifact.created', ({ artifact }) => {
      if (artifact.seriesId && artifact.seriesId === target.seriesId) {
        setRevising(null);
        load();
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [actions, id, target.seriesId]);

  /* A new version on screen starts in the plain view. */
  useEffect(() => {
    setMode('view');
    setSource(false);
    setScripts(target.kind === 'app');
    setSelection('');
    setDiff(null);
    setThumb(null);
    setWhy(null);
  }, [target.sha256, target.kind]);

  /* Focus comes here when the person opened it, never when a bot did. */
  useEffect(() => {
    if (!focus) return undefined;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pane.current?.focus();
    return () => back?.focus?.();
  }, [focus]);

  const versions = detail?.versions ?? [];
  const bot = botById(state, detail?.botId);
  const current = versions.find((v) => v.id === id);
  const number = current?.version ?? target.version;
  const latest = versions[0];
  const versionLabel = (v: Artifact): string => `Version ${v.version ?? 1}${v.id === latest?.id ? ' · latest' : ''}`;
  const byLine = (v: Artifact | undefined): string =>
    v?.author === 'person' ? 'You' : (bot?.name ?? 'A bot');

  const close = (): void => canvasState.close();
  const toast = (level: 'info' | 'error', text: string): void => actions.store.toast(level, text);
  const run = async (what: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy(what);
    try {
      await fn();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (): void => {
    setDraft(view.text ?? '');
    setAsking(false);
    setMode('edit');
  };
  const saveEdit = (): void =>
    void run('save', async () => {
      if (!id) return;
      const next = await actions.ask('artifact.saveVersion', { artifactId: id, text: draft });
      if (next) {
        canvasState.open(artifactTarget(next));
        toast('info', `Saved as version ${next.version ?? ''}.`.replace(' .', '.'));
      }
    });

  const startCompare = (): void => {
    const older = versions.find((v) => (v.version ?? 0) < (number ?? 0)) ?? versions.find((v) => v.id !== id);
    setCompareWith(older?.id ?? null);
    setAsking(false);
    setMode('compare');
  };
  useEffect(() => {
    if (mode !== 'compare' || !id || !compareWith) return undefined;
    let live = true;
    setDiff(null);
    /* Older to newer, whichever is on screen: a removed line is always the
       one that went away. */
    const other = versions.find((v) => v.id === compareWith);
    const olderFirst = (other?.version ?? 0) < (number ?? 0);
    const [fromId, toId] = olderFirst ? [compareWith, id] : [id, compareWith];
    void actions.ask('artifact.compare', { fromId, toId }).then((r) => {
      if (!live) return;
      setDiff(r ? { text: r.diff, identical: r.identical } : { error: 'Those two versions could not be compared.' });
    });
    return () => {
      live = false;
    };
    // `versions` and `number` are read for the order only; the pair is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, mode, id, compareWith]);

  /* What is selected in the file, for Ask for a Change. Frames (a web page,
     an app) keep their selection to themselves, and that is the sandbox
     working: the request then covers the whole file. */
  const noteSelection = (): void => {
    if (asking) return;
    const sel = globalThis.getSelection?.();
    const body = view.bodyRef.current;
    if (!sel || sel.isCollapsed || !body || !sel.anchorNode || !body.contains(sel.anchorNode)) return;
    setSelection(sel.toString().trim().slice(0, 4000));
  };
  const sendChange = (): void =>
    void run('ask', async () => {
      if (!id || !instruction.trim()) return;
      const out = await actions.ask('artifact.requestChange', {
        artifactId: id,
        instruction: instruction.trim(),
        ...(selection ? { selection } : {}),
      });
      if (!out) return;
      const who = botById(state, out.botId)?.name ?? 'The bot';
      setAsking(false);
      setInstruction('');
      setSelection('');
      setRevising(who);
      toast('info', `Asked ${who}. The new version opens here when it is posted.`);
    });

  const copy = (): void =>
    void navigator.clipboard.writeText(view.text ?? '').then(
      () => toast('info', 'Copied.'),
      () => toast('error', 'Could not copy it.'),
    );
  const saveCopy = (): void =>
    void run('download', async () => {
      if (await saveArtifactAs(target.sha256, target.name)) toast('info', `Saved ${target.name}.`);
    });
  const present = (): void => void view.bodyRef.current?.requestFullscreen?.().catch(() => setFull(true));

  /* Escape steps back one layer: the request, then the mode, then the canvas. */
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Escape' || full) return;
    if (isTypingTarget(e.target) && mode !== 'edit' && !asking) return;
    e.stopPropagation();
    if (asking) setAsking(false);
    else if (mode !== 'view') setMode('view');
    else close();
  };

  /* Drag the edge, or use the arrow keys on it. */
  const drag = useRef<{ x: number; w: number } | null>(null);
  const onGripDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    drag.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onGripMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return;
    canvasState.setWidth(drag.current.w + (drag.current.x - e.clientX), globalThis.innerWidth);
  };
  const onGripUp = (): void => {
    drag.current = null;
  };
  const onGripKey = (e: React.KeyboardEvent): void => {
    const step = e.shiftKey ? 96 : 24;
    const to = { ArrowLeft: width + step, ArrowRight: width - step, Home: canvasMax(globalThis.innerWidth), End: CANVAS_MIN }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    canvasState.setWidth(to, globalThis.innerWidth);
  };

  const sheet = band !== 'wide';
  const elsewhere = detail && state.thread?.id !== detail.threadId;
  const meta = [
    detail ? byLine(current) : null,
    number && versions.length > 1 ? `Version ${number}` : null,
    target.kind === 'app' ? 'App, sandboxed' : view.format,
    formatBytes(target.bytes),
  ].filter(Boolean);

  const iconButton = (label: string, icon: JSX.Element, onClick: () => void, disabled = false): JSX.Element => (
    <Tooltip tip={label} side="bottom">
      <button type="button" className="canvas__icon" aria-label={label} onClick={onClick} disabled={disabled}>
        {icon}
      </button>
    </Tooltip>
  );

  return (
    <>
      {sheet ? <button type="button" className="canvas__scrim" aria-label="Close the file" onClick={close} /> : null}
      <aside
        ref={pane}
        className={`canvas${sheet ? ' canvas--sheet' : ''}`}
        data-band={band}
        style={sheet ? undefined : { width }}
        aria-label={`${target.title || target.name}, beside the conversation`}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {sheet ? null : (
          <div
            className="canvas__grip"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the file pane"
            aria-valuenow={width}
            aria-valuemin={CANVAS_MIN}
            aria-valuemax={canvasMax(globalThis.innerWidth)}
            tabIndex={0}
            onPointerDown={onGripDown}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onKeyDown={onGripKey}
          />
        )}

        <header className="canvas__head">
          <span className="canvas__glyph" aria-hidden="true">
            <Page size={15} />
          </span>
          <span className="canvas__id">
            <span className="canvas__name">{target.title || target.name}</span>
            <span className="canvas__meta">
              {meta.join(' · ')}
              {elsewhere ? (
                <>
                  {' · '}
                  <button type="button" className="linkish canvas__from" onClick={() => void actions.openThread(detail.threadId)}>
                    {detail.threadTitle || 'Open the conversation'}
                  </button>
                </>
              ) : null}
            </span>
          </span>
          {versions.length > 1 && mode !== 'edit' ? (
            <Select
              className="canvas__versions"
              ariaLabel="Version"
              value={id ?? ''}
              onChange={(v) => {
                const next = versions.find((a) => a.id === v);
                if (next) canvasState.open(artifactTarget(next));
              }}
              options={versions.map((v) => ({ value: v.id, label: versionLabel(v), note: `${byLine(v)} · ${formatRelative(v.createdAt)}` }))}
            />
          ) : null}
          {id && versions.length > 1 && editable && mode === 'view'
            ? iconButton('Compare versions', <Compare size={15} />, startCompare)
            : null}
          <span className="canvas__tools">
            {id && detail ? (
              <>
                {iconButton(thumb === 'up' ? 'Marked good' : 'Good', <ThumbUp size={15} />, () => {
                  setThumb('up');
                  void actions.ask('feedback.thumb', { artifactId: id, up: true });
                })}
                {iconButton(thumb === 'down' ? 'Marked not right' : 'Not what I wanted', <ThumbDown size={15} />, () => {
                  setThumb('down');
                  void actions.ask('feedback.thumb', { artifactId: id, up: false });
                })}
                {iconButton('Why this style?', <Spark size={15} />, () =>
                  why ? setWhy(null) : void actions.ask('artifact.taste', { artifactId: id }).then((items) => setWhy(items ?? [])),
                )}
                <span className="canvas__sep" aria-hidden="true" />
              </>
            ) : null}
            <OverflowMenu
              label="More for this file"
              items={[
                ...(view.text !== null ? [{ label: 'Copy', glyph: <CopyIcon size={14} />, onSelect: copy }] : []),
                { label: 'Save a Copy…', glyph: <Download size={14} />, onSelect: saveCopy },
                {
                  label: 'Open in Its Own App',
                  glyph: <ArrowOut size={14} />,
                  onSelect: () =>
                    void openArtifactExternally(target.sha256, target.name).catch((err: unknown) =>
                      toast('error', err instanceof Error ? err.message : 'That file could not be opened.'),
                    ),
                },
              ]}
            />
            {iconButton('Full screen', <Expand size={15} />, () => setFull(true))}
            {iconButton('Close', <Cross size={15} />, close)}
          </span>
        </header>

        {why ? (
          <div className="canvas__why" role="note" aria-label="Why this style">
            {why.length === 0 ? (
              <p>
                No kept taste shaped this. Suggestions from your edits and thumbs appear on {bot?.name ?? 'the bot'}’s
                profile under Taste; one you keep applies to everything made after it.
              </p>
            ) : (
              <>
                <p>The taste {bot?.name ?? 'the bot'} had when this was made:</p>
                <ul>
                  {why.map((m) => (
                    <li key={m.id}>
                      {plain(m.text)}
                      <span className="canvas__why-scope">{m.scope === 'user' ? ' · yours, across bots' : ''}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <button type="button" className="canvas__unquote" aria-label="Close" onClick={() => setWhy(null)}>
              <Cross size={11} />
            </button>
          </div>
        ) : null}

        {mode === 'edit' ? (
          <div className="canvas__edit">
            <textarea
              className="canvas__editor"
              aria-label={`Edit ${target.name}`}
              spellCheck={view.kind === 'markdown' || view.kind === 'text'}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  saveEdit();
                }
              }}
            />
          </div>
        ) : mode === 'compare' ? (
          <div className="canvas__compare">
            {diff === null ? (
              <p className="artv__waiting">
                <Spinner /> Comparing…
              </p>
            ) : 'error' in diff ? (
              <p className="hint err">{diff.error}</p>
            ) : diff.identical ? (
              <p className="artv__handoff">These two versions are the same.</p>
            ) : (
              <DiffView detail={diff.text} full label="Changes between the two versions" />
            )}
          </div>
        ) : (
          <div className="canvas__view" onMouseUp={noteSelection} onKeyUp={noteSelection}>
            {view.element}
          </div>
        )}

        {asking ? (
          <div className="canvas__ask" role="group" aria-label="Ask for a change">
            {selection ? (
              <div className="canvas__quote">
                <span className="canvas__quote-label">Selected</span>
                <blockquote>{selection}</blockquote>
                <button type="button" className="canvas__unquote" aria-label="Ask about the whole file instead" onClick={() => setSelection('')}>
                  <Cross size={11} />
                </button>
              </div>
            ) : (
              <p className="canvas__whole">About the whole file. Select a passage first to point at one part.</p>
            )}
            <textarea
              className="field canvas__instruction"
              rows={3}
              autoFocus
              placeholder={`What should ${bot?.name ?? 'the bot'} change?`}
              aria-label="What should change"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  sendChange();
                }
              }}
            />
          </div>
        ) : null}

        <footer className="canvas__foot">
          {mode === 'view' && !asking ? (
            <>
              {view.modes && view.loaded && !view.failed ? (
                <div className="segmented canvas__mode" role="radiogroup" aria-label="Show" ref={modeSeg}>
                  {(target.kind === 'app' ? ['App', 'Source'] : view.modes).map((label, i) => {
                    const on = (i === 1) === source;
                    return (
                      <button key={label} type="button" role="radio" aria-checked={on} className={`segmented__btn${on ? ' is-on' : ''}`} onClick={() => setSource(i === 1)}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {view.kind === 'html' && target.kind !== 'app' && view.loaded && !source ? (
                <button
                  type="button"
                  className={`artv__toggle${scripts ? ' is-on' : ''}`}
                  aria-pressed={scripts}
                  onClick={() => setScripts((s) => !s)}
                  title="Scripts run sandboxed, with no access to the app or the network"
                >
                  <span className="artv__toggle-box" aria-hidden="true" />
                  Run scripts
                </button>
              ) : null}
              {revising ? (
                <span className="canvas__status" role="status">
                  <Spinner /> {revising} is revising it…
                </span>
              ) : null}
              <span className="artv__spacer" />
              {view.kind === 'pptx' && view.loaded ? (
                <button type="button" className="btn btn--sm" onClick={present}>
                  <Play size={12} /> Present
                </button>
              ) : null}
              {editable && view.text !== null ? (
                <button type="button" className="btn btn--sm" onClick={startEdit}>
                  <Pencil size={13} /> Edit
                </button>
              ) : null}
              {id && detail ? (
                <button type="button" className="btn btn--primary btn--sm" onClick={() => setAsking(true)}>
                  <Speech size={13} /> Ask for a Change
                </button>
              ) : null}
            </>
          ) : null}

          {asking ? (
            <>
              <span className="artv__spacer" />
              <button type="button" className="btn btn--sm" onClick={() => setAsking(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary btn--sm" disabled={!instruction.trim() || busy === 'ask'} onClick={sendChange}>
                {busy === 'ask' ? <Spinner /> : null}
                Send to {bot?.name ?? 'the bot'}
              </button>
            </>
          ) : null}

          {mode === 'edit' ? (
            <>
              <span className="canvas__status">Saved as a new version. The others stay as they are.</span>
              <span className="artv__spacer" />
              <button type="button" className="btn btn--sm" onClick={() => setMode('view')}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary btn--sm" disabled={busy === 'save' || draft === view.text || !draft.trim()} onClick={saveEdit}>
                {busy === 'save' ? <Spinner /> : null}
                Save Version {(latest?.version ?? number ?? 1) + 1}
              </button>
            </>
          ) : null}

          {mode === 'compare' ? (
            <>
              <span className="canvas__status">Version {number} compared with</span>
              <Select
                className="canvas__versions"
                ariaLabel="Compare with"
                value={compareWith ?? ''}
                onChange={setCompareWith}
                options={versions.filter((v) => v.id !== id).map((v) => ({ value: v.id, label: `Version ${v.version ?? 1}`, note: byLine(v) }))}
              />
              <span className="artv__spacer" />
              <button type="button" className="btn btn--sm" onClick={() => setMode('view')}>
                Done
              </button>
            </>
          ) : null}
        </footer>
      </aside>
      {full ? (
        <ArtifactViewer
          target={{ ...target, versions: versions.filter((v) => v.id !== id).map(artifactTarget) }}
          onClose={() => setFull(false)}
        />
      ) : null}
    </>
  );
}

/** Open a file in the canvas, from a click: focus goes with it. */
export function openInCanvas(target: ViewerTarget): void {
  canvasState.open(target, true);
}

