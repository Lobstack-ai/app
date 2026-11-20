import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isEditableText, type Artifact, type ArtifactDetail, type DesignInfo, type DesignOption, type Id, type MemoryItem } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { canvasState } from '../../lib/canvasState.js';
import { openArtifactExternally, saveArtifactAs } from '../../lib/attachmentUrl.js';
import { openUrl } from '../../lib/openUrl.js';
import { formatBytes, formatRelative } from '../../lib/format.js';
import { isTypingTarget } from '../../lib/shortcuts.js';
import { useSlidingIndicator } from '../../lib/indicator.js';
import type { PreviewKind } from '../../lib/preview/formats.js';
import { ArtifactViewer, artifactTarget, useArtifactBody, type StageRenderer, type ViewerTarget } from '../ArtifactViewer.js';
import { DiffView } from '../DiffView.js';
import { Select } from '../Select.js';
import { Tooltip } from '../Tooltip.js';
import { OverflowMenu } from '../Menu.js';
import {
  ArrowOut,
  ChevronLeft,
  ChevronRight,
  Compare,
  CopyIcon,
  Cross,
  Crosshair,
  Download,
  Expand,
  Pencil,
  Play,
  Restore,
  Spark,
  Speech,
  Spinner,
  Swatches,
  ThumbDown,
  ThumbUp,
} from '../Icon.js';
import { plain } from '../TastePanel.js';
import { PaneBar, PaneTitle } from './Pane.js';
import { Stage, useStage, type StageLayout } from './Stage.js';
import { CanvasFrame } from './CanvasFrame.js';
import { ImageStage, MermaidStage, SvgStage } from './Staged.js';
import { ZoomControl } from './ZoomControl.js';
import { RestoreBar } from './RestoreBar.js';
import { PalettePanel } from './PalettePanel.js';
import { OptionsGrid } from './OptionsGrid.js';
import { DEVICES, deviceWidth, pageLabel, paletteTaste, sizeLabel, type DeviceId } from './design.js';
import { designs, noteDesign } from './designCache.js';
import { describePicked, pickedChip, type Picked, type PickerMessage } from './picker.js';
import type { Size } from './zoom.js';
import './file.css';

/*
 * A file in a canvas tab (E5, and the canvas update's C2-C4, D2-D4).
 *
 * WHAT IT DOES WITH A BOT'S FILE.
 *  - Edit: the text, saved as the next version with the person as its
 *    author. Nothing is overwritten; every version stays.
 *  - Ask for a Change: what is selected -- a passage, or an element pointed
 *    at in a page, a design or an app -- goes to the bot with the request, in
 *    the conversation the file came from. Its revision is the next version,
 *    and it replaces this tab when it lands.
 *  - Compare: any two versions, as a diff.
 *  - Restore: an older version made the newest again, as a new version.
 * A person's own attachment opens here too, to look at; none of these apply.
 *
 * THE STAGE. Pages, designs, apps, pictures and diagrams are drawn on a stage
 * that fits, zooms and pans (Stage.tsx). A design is drawn at its true size;
 * its size, pages, palette and options are read from the daemon
 * (`artifact.design`), and a page that is not a design gets a device switch.
 */

type Mode = 'view' | 'edit' | 'compare';

function useDesign(id: Id | null, html: boolean): DesignInfo | null | undefined {
  const actions = useActions();
  const [info, setInfo] = useState<DesignInfo | null | undefined>(() => (id && html ? designs.get(id) : null));
  useEffect(() => {
    if (!id || !html) {
      setInfo(null);
      return undefined;
    }
    if (designs.has(id)) {
      setInfo(designs.get(id));
      return undefined;
    }
    let live = true;
    setInfo(undefined);
    void actions.designInfo(id).then((d) => {
      noteDesign(id, d);
      if (live) setInfo(d);
    });
    return () => {
      live = false;
    };
  }, [actions, id, html]);
  return info;
}

const STAGED: PreviewKind[] = ['html', 'image', 'svg', 'mermaid'];

export function FileTab({ target, focus }: { target: ViewerTarget; focus: boolean }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const root = useRef<HTMLDivElement>(null);
  const [detail, setDetail] = useState<ArtifactDetail | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [source, setSource] = useState(false);
  const [scripts, setScripts] = useState(target.kind === 'app');
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [selection, setSelection] = useState('');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [asking, setAsking] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [revising, setRevising] = useState<string | null>(null);
  const [compareWith, setCompareWith] = useState<Id | null>(null);
  const [diff, setDiff] = useState<{ text: string; identical: boolean } | { error: string } | null>(null);
  const [thumb, setThumb] = useState<'up' | 'down' | null>(null);
  const [why, setWhy] = useState<MemoryItem[] | null>(null);
  const [point, setPoint] = useState(false);
  const [palette, setPalette] = useState(false);
  const [device, setDevice] = useState<DeviceId>('fill');
  const [page, setPage] = useState(0);
  const [natural, setNatural] = useState<Size | null>(null);
  const [grid, setGrid] = useState<boolean | null>(null);

  const id = target.artifactId ?? null;
  const editable = id !== null && isEditableText(target.mediaType, target.name);
  const html = /\.html?$/i.test(target.name) || /^text\/html\b/i.test(target.mediaType);
  const design = useDesign(id, html);
  const pickable = html && mode === 'view' && !source;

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
    setPicked(null);
    setPoint(false);
    setPalette(false);
    setPage(0);
    setNatural(null);
    setDiff(null);
    setThumb(null);
    setWhy(null);
  }, [target.sha256, target.kind]);

  /*
   * Focus comes here when the person opened it, never when a bot did -- and
   * not when they are moving along the tab strip, which keeps its own focus.
   * When the canvas closes, focus goes back to where it came from.
   */
  useEffect(() => {
    if (!focus) return undefined;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const pane = root.current?.closest('.cshell');
    if (!pane?.contains(document.activeElement)) root.current?.focus();
    return () => {
      if (!canvasState.getSnapshot().items.length && back && !pane?.contains(back)) back.focus?.();
    };
  }, [focus]);

  const versions = detail?.versions ?? [];
  const bot = botById(state, detail?.botId);
  const current = versions.find((v) => v.id === id);
  const number = current?.version ?? target.version;
  const latest = versions[0];
  const older = Boolean(latest && id && latest.id !== id);
  const versionLabel = (v: Artifact): string => `Version ${v.version ?? 1}${v.id === latest?.id ? ' · latest' : ''}`;
  const byLine = (v: Artifact | undefined): string => (v?.author === 'person' ? 'You' : (bot?.name ?? 'An agent'));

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

  /* ---- the design's options: the grid first while one of them is in front ---- */
  const options = design?.options ?? [];
  const hasOptions = options.length >= 2;
  const showGrid = hasOptions && mode === 'view' && !source && (grid ?? options.some((o) => o.artifactId === id));

  /* ---- the stage ---- */
  const layout: StageLayout | null = useMemo(() => {
    if (mode !== 'view' || source || showGrid) return null;
    if (html) {
      if (design === undefined) return null;
      if (design) return { kind: 'contain', w: design.width, h: design.height };
      const w = deviceWidth(device);
      return w ? { kind: 'device', w } : { kind: 'fill' };
    }
    return natural ? { kind: 'contain', w: natural.w, h: natural.h, cap: 1 } : null;
  }, [mode, source, showGrid, html, design, device, natural]);
  const stage = useStage(layout, `${target.sha256}:${device}:${design ? 'design' : 'page'}`);
  const zoomable = layout !== null;

  const onFrame = useCallback(
    (m: PickerMessage): void => {
      if (m.type === 'pick') {
        setPicked(m.picked);
        setSelection('');
        setAsking(true);
      } else if (m.type === 'escape') {
        setPoint(false);
      } else if (m.type === 'wheel') {
        /* The frame's own pixels, into the stage's: a design's frame is moved up by the pages above. */
        const cy = design ? m.y - page * design.height : m.y;
        stage.wheelAt(m.dy, 0, { x: stage.view.tx + m.x * stage.view.s, y: stage.view.ty + cy * stage.view.s });
      } else if (m.type === 'key') {
        stage.onKey({ key: m.key, metaKey: true, ctrlKey: true, altKey: false });
      }
    },
    [design, page, stage],
  );

  const stageRenderer: StageRenderer = {
    kinds: STAGED,
    render: (kind, text) => {
      const name = target.title || target.name;
      if (kind === 'html') {
        if (design === undefined) {
          return (
            <p className="artv__waiting">
              <Spinner /> Loading…
            </p>
          );
        }
        if (showGrid && design) {
          return (
            <OptionsGrid
              options={options}
              current={target.sha256}
              latest={latest?.sha256 ?? null}
              aspect={design.width / design.height}
              busy={busy?.startsWith('use:') ? busy.slice(4) : null}
              onUse={pickOption}
              onLook={(o) => {
                setGrid(false);
                canvasState.open(optionTarget(o));
              }}
            />
          );
        }
        const w = design ? design.width : stage.content.w;
        const h = design ? design.height : stage.content.h;
        return (
          <Stage api={stage} kind={design ? 'design' : 'page'} drag={Boolean(design) && !point} label={design ? `${name}, ${sizeLabel(design)}` : name}>
            {w > 0 && h > 0 ? (
              <CanvasFrame
                text={text ?? ''}
                sha256={target.sha256}
                title={name}
                scripts={scripts}
                point={point}
                scale={stage.scale}
                width={w}
                height={h}
                page={design ? page : 0}
                pages={design?.pages ?? 1}
                inert={Boolean(design)}
                onMessage={onFrame}
              />
            ) : null}
          </Stage>
        );
      }
      if (kind === 'image') return <ImageStage sha256={target.sha256} mediaType={target.mediaType} name={name} stage={stage} natural={natural} onNatural={setNatural} />;
      if (kind === 'svg') return <SvgStage text={text ?? ''} name={name} stage={stage} natural={natural} onNatural={setNatural} />;
      return <MermaidStage text={text ?? ''} name={name} stage={stage} natural={natural} onNatural={setNatural} />;
    },
  };

  const view = useArtifactBody(target, { source, scripts, stage: mode === 'view' ? stageRenderer : undefined });
  const modeSeg = useSlidingIndicator<HTMLDivElement>(source);
  const deviceSeg = useSlidingIndicator<HTMLDivElement>(device);
  const gridSeg = useSlidingIndicator<HTMLDivElement>(showGrid);

  /* ---- actions ---- */
  const startEdit = (): void => {
    setDraft(view.text ?? '');
    setAsking(false);
    setPoint(false);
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
    const earlier = versions.find((v) => (v.version ?? 0) < (number ?? 0)) ?? versions.find((v) => v.id !== id);
    setCompareWith(earlier?.id ?? null);
    setAsking(false);
    setPoint(false);
    setMode('compare');
  };
  useEffect(() => {
    if (mode !== 'compare' || !id || !compareWith) return undefined;
    let live = true;
    setDiff(null);
    /* Older to newer, whichever is on screen: a removed line is always the one that went away. */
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

  const restore = (): void =>
    void run('restore', async () => {
      if (!id) return;
      const next = await actions.ask('artifact.restore', { artifactId: id });
      if (!next) return;
      canvasState.open(artifactTarget(next));
      toast('info', `Restored as version ${next.version ?? (latest?.version ?? 0) + 1}.`);
    });
  const goLatest = (): void => {
    if (latest) canvasState.open(artifactTarget(latest));
  };

  const optionTarget = (o: DesignOption): ViewerTarget => ({ ...target, artifactId: o.artifactId, sha256: o.sha256, version: o.version });
  function pickOption(o: DesignOption): void {
    void run(`use:${o.artifactId}`, async () => {
      const next = await actions.ask('artifact.restore', { artifactId: o.artifactId });
      if (!next) return;
      setGrid(false);
      canvasState.open(artifactTarget(next));
      toast('info', `Using “${o.label}”, as version ${next.version ?? ''}.`.replace(' .', '.'));
    });
  }

  const keepPalette = async (): Promise<boolean> => {
    if (!design) return false;
    const item = await actions.ask('memory.create', { scope: 'user', text: paletteTaste(design), kind: 'taste', pinned: true });
    if (item) toast('info', 'Kept. New designs start from this palette.');
    return Boolean(item);
  };
  const copyText = (text: string, said = 'Copied.'): Promise<boolean> =>
    navigator.clipboard.writeText(text).then(
      () => {
        if (said) toast('info', said);
        return true;
      },
      () => {
        toast('error', 'Could not copy it.');
        return false;
      },
    );

  /* What is selected in a document, for Ask for a Change. A frame's own text
     selection stays in the frame (the sandbox working); pointing is how to
     scope a request to part of a page. */
  const noteSelection = (): void => {
    if (asking) return;
    const sel = globalThis.getSelection?.();
    const body = view.bodyRef.current;
    if (!sel || sel.isCollapsed || !body || !sel.anchorNode || !body.contains(sel.anchorNode)) return;
    setSelection(sel.toString().trim().slice(0, 4000));
    setPicked(null);
  };
  const sendChange = (): void =>
    void run('ask', async () => {
      if (!id || !instruction.trim()) return;
      const scope = picked ? describePicked(picked) : selection;
      const out = await actions.ask('artifact.requestChange', {
        artifactId: id,
        instruction: instruction.trim(),
        ...(scope ? { selection: scope } : {}),
      });
      if (!out) return;
      const who = botById(state, out.botId)?.name ?? 'The agent';
      setAsking(false);
      setInstruction('');
      setSelection('');
      setPicked(null);
      setPoint(false);
      setRevising(who);
      toast('info', `Asked ${who}. The new version opens here when it is posted.`);
    });

  const saveCopy = (): void =>
    void run('download', async () => {
      if (await saveArtifactAs(target.sha256, target.name)) toast('info', `Saved ${target.name}.`);
    });
  const present = (): void => void view.bodyRef.current?.requestFullscreen?.().catch(() => setFull(true));

  /* Escape steps back one layer: the palette, pointing, the request, the mode. The canvas is the shell's. */
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (full) return;
    if (e.key === 'Escape') {
      if (isTypingTarget(e.target) && mode !== 'edit' && !asking) return;
      if (palette) setPalette(false);
      else if (point) setPoint(false);
      else if (asking) setAsking(false);
      else if (mode !== 'view') setMode('view');
      else return;
      e.stopPropagation();
      return;
    }
    if (zoomable && !isTypingTarget(e.target) && stage.onKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const elsewhere = detail && state.thread?.id !== detail.threadId;
  const meta = [
    detail ? byLine(current) : null,
    number && versions.length > 1 ? `Version ${number}` : null,
    target.kind === 'app' ? 'App, sandboxed' : design ? 'Design' : view.format,
    formatBytes(target.bytes),
  ].filter(Boolean);

  const iconButton = (label: string, icon: JSX.Element, onClick: () => void, opts: { pressed?: boolean; disabled?: boolean } = {}): JSX.Element => (
    <Tooltip tip={label} side="bottom">
      <button
        type="button"
        className={`canvas__icon${opts.pressed ? ' is-on' : ''}`}
        aria-label={label}
        aria-pressed={opts.pressed}
        onClick={onClick}
        disabled={opts.disabled}
      >
        {icon}
      </button>
    </Tooltip>
  );

  const pages = design?.pages ?? 1;
  const staged = mode === 'view' && !source && view.kind !== null && STAGED.includes(view.kind) && view.loaded && !view.failed;
  const showStageBar = staged && (zoomable || showGrid || hasOptions);
  const chip = picked ? pickedChip(picked) : null;

  return (
    <div className="ftab" ref={root} tabIndex={-1} onKeyDown={onKeyDown}>
      <PaneBar label="This file">
        <PaneTitle
          name={target.title || target.name}
          meta={
            <>
              {meta.join(' · ')}
              {elsewhere ? (
                <>
                  {' · '}
                  <button type="button" className="linkish canvas__from" onClick={() => void actions.openThread(detail.threadId)}>
                    {detail.threadTitle || 'Open the conversation'}
                  </button>
                </>
              ) : null}
            </>
          }
        />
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
        <span className="canvas__tools">
          {id && versions.length > 1 && editable && mode === 'view' ? iconButton('Compare versions', <Compare size={15} />, startCompare) : null}
          {id && detail ? (
            <>
              {iconButton(thumb === 'up' ? 'Marked good' : 'Good', <ThumbUp size={15} />, () => {
                setThumb('up');
                void actions.ask('feedback.thumb', { artifactId: id, up: true });
              }, { pressed: thumb === 'up' })}
              {iconButton(thumb === 'down' ? 'Marked not right' : 'Not what I wanted', <ThumbDown size={15} />, () => {
                setThumb('down');
                void actions.ask('feedback.thumb', { artifactId: id, up: false });
              }, { pressed: thumb === 'down' })}
              {iconButton('Why this style?', <Spark size={15} />, () =>
                why ? setWhy(null) : void actions.ask('artifact.taste', { artifactId: id }).then((items) => setWhy(items ?? [])),
              { pressed: why !== null })}
              <span className="canvas__sep" aria-hidden="true" />
            </>
          ) : null}
          <OverflowMenu
            label="More for this file"
            items={[
              ...(older ? [{ label: 'Restore this version', glyph: <Restore size={14} />, onSelect: restore }] : []),
              ...(view.text !== null ? [{ label: 'Copy', glyph: <CopyIcon size={14} />, onSelect: () => void copyText(view.text ?? '') }] : []),
              { label: 'Save a Copy…', glyph: <Download size={14} />, onSelect: saveCopy },
              /* Media a connector made, or a link previewed: where it came from, kept usable. */
              ...(target.sourceUrl
                ? [
                    {
                      label: 'Open in Your Browser',
                      glyph: <ArrowOut size={14} />,
                      onSelect: () =>
                        void openUrl(target.sourceUrl!).catch((err: unknown) =>
                          toast('error', err instanceof Error ? err.message : 'That link could not be opened.'),
                        ),
                    },
                    { label: 'Copy link', glyph: <CopyIcon size={14} />, onSelect: () => void copyText(target.sourceUrl!, 'Link copied.') },
                  ]
                : []),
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
        </span>
      </PaneBar>

      {older && latest && current && mode !== 'edit' ? (
        <RestoreBar
          version={current.version ?? 1}
          of={latest.version ?? versions.length}
          by={byLine(current)}
          when={formatRelative(current.createdAt)}
          busy={busy === 'restore'}
          onRestore={restore}
          onLatest={goLatest}
        />
      ) : null}

      {why ? (
        <div className="canvas__why" role="note" aria-label="Why this style">
          {why.length === 0 ? (
            <p>
              No kept taste shaped this. Suggestions from your edits and thumbs appear on {bot?.name ?? 'the agent'}’s profile under
              Taste; one you keep applies to everything made after it.
            </p>
          ) : (
            <>
              <p>The taste {bot?.name ?? 'the agent'} had when this was made:</p>
              <ul>
                {why.map((m) => (
                  <li key={m.id}>
                    {plain(m.text)}
                    <span className="canvas__why-scope">{m.scope === 'user' ? ' · yours, across agents' : ''}</span>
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

      {showStageBar ? (
        <div className={`stagebar${hasOptions && !showGrid ? ' has-switch' : ''}`} role="toolbar" aria-label="View">
          <span className="stagebar__left">
            {hasOptions ? (
              <div className="segmented stagebar__seg" role="radiogroup" aria-label="Show" ref={gridSeg}>
                {(['Options', 'This one'] as const).map((label, i) => {
                  const on = (i === 0) === showGrid;
                  return (
                    <button key={label} type="button" role="radio" aria-checked={on} className={`segmented__btn${on ? ' is-on' : ''}`} onClick={() => setGrid(i === 0)}>
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {design && !showGrid ? (
              <Tooltip tip={`Drawn at ${design.width} × ${design.height} pixels`} side="bottom">
                <span className="stagebar__chip" tabIndex={0}>
                  {sizeLabel(design)}
                </span>
              </Tooltip>
            ) : null}
            {design && pages > 1 && !showGrid ? (
              <span className="stagebar__pages" role="group" aria-label="Pages">
                <button type="button" className="stagebar__step" aria-label="Previous page" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                  <ChevronLeft size={13} />
                </button>
                <span className="stagebar__count" aria-live="polite">
                  {pageLabel(page, pages)}
                </span>
                <button type="button" className="stagebar__step" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}>
                  <ChevronRight size={13} />
                </button>
              </span>
            ) : null}
            {html && design === null ? (
              <div className="segmented stagebar__seg stagebar__devices" role="radiogroup" aria-label="Width" ref={deviceSeg}>
                {DEVICES.map((d) => (
                  <Tooltip key={d.id} tip={d.tip} side="bottom">
                    <button type="button" role="radio" aria-checked={device === d.id} className={`segmented__btn${device === d.id ? ' is-on' : ''}`} onClick={() => setDevice(d.id)}>
                      {d.label}
                    </button>
                  </Tooltip>
                ))}
              </div>
            ) : null}
            {!html && natural ? <span className="stagebar__dims">{`${natural.w} × ${natural.h}`}</span> : null}
          </span>
          <span className="stagebar__right">
            {pickable && !showGrid && id ? (
              <Tooltip tip={point ? 'Stop pointing (Esc)' : 'Point at a part to ask about it'} side="bottom">
                <button
                  type="button"
                  className={`stagebar__tool${point ? ' is-on' : ''}`}
                  aria-label="Point"
                  aria-pressed={point}
                  onClick={() => setPoint((p) => !p)}
                >
                  <Crosshair size={14} />
                  <span>Point</span>
                </button>
              </Tooltip>
            ) : null}
            {design && design.palette.length ? (
              <span className="stagebar__anchor">
                <Tooltip tip="Palette and type" side="bottom">
                  <button
                    type="button"
                    className={`stagebar__tool${palette ? ' is-on' : ''}`}
                    aria-label="Palette"
                    aria-expanded={palette}
                    aria-haspopup="dialog"
                    data-palette-toggle=""
                    onClick={() => setPalette((p) => !p)}
                  >
                    <Swatches size={14} />
                    <span>Palette</span>
                  </button>
                </Tooltip>
                {palette ? <PalettePanel info={design} onKeep={keepPalette} onClose={() => setPalette(false)} onCopy={(v) => copyText(v, '')} /> : null}
              </span>
            ) : null}
            {zoomable ? <ZoomControl stage={stage} /> : null}
          </span>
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
        <div className={`canvas__view${point ? ' is-pointing' : ''}`} onMouseUp={noteSelection} onKeyUp={noteSelection}>
          {view.element}
          {point && !picked ? (
            <p className="canvas__pointhint" role="status">
              Click a part of the page to ask about it. Esc to stop.
            </p>
          ) : null}
        </div>
      )}

      {asking ? (
        <div className="canvas__ask" role="group" aria-label="Ask for a change">
          {chip && picked ? (
            <div className="canvas__picked">
              <span className="canvas__quote-label">Pointed at</span>
              <span className="pickchip">
                <code className="pickchip__tag">{chip.tag}</code>
                {chip.text ? <span className="pickchip__text">{chip.text}</span> : null}
              </span>
              <pre className="canvas__picked-html">{picked.html.trim()}</pre>
              <button type="button" className="canvas__unquote" aria-label="Ask about the whole file instead" onClick={() => setPicked(null)}>
                <Cross size={11} />
              </button>
            </div>
          ) : selection ? (
            <div className="canvas__quote">
              <span className="canvas__quote-label">Selected</span>
              <blockquote>{selection}</blockquote>
              <button type="button" className="canvas__unquote" aria-label="Ask about the whole file instead" onClick={() => setSelection('')}>
                <Cross size={11} />
              </button>
            </div>
          ) : (
            <p className="canvas__whole">
              About the whole file. {pickable ? 'Point at a part first to ask about just that.' : 'Select a passage first to point at one part.'}
            </p>
          )}
          <textarea
            className="field canvas__instruction"
            rows={3}
            autoFocus
            placeholder={`What should ${bot?.name ?? 'the agent'} change?`}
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
            {view.modes && view.loaded && !view.failed && !showGrid ? (
              <div className="segmented canvas__mode" role="radiogroup" aria-label="Show" ref={modeSeg}>
                {(target.kind === 'app' ? ['App', 'Source'] : design ? ['Design', 'Source'] : view.modes).map((label, i) => {
                  const on = (i === 1) === source;
                  return (
                    <button key={label} type="button" role="radio" aria-checked={on} className={`segmented__btn${on ? ' is-on' : ''}`} onClick={() => setSource(i === 1)}>
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {view.kind === 'html' && target.kind !== 'app' && !design && view.loaded && !source ? (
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
            {/* Not on media a connector made: a "revision" there is a new generation, asked for in the conversation, never a redraw. */}
            {id && detail && !target.sourceUrl ? (
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setAsking(true)}>
                <Speech size={13} /> Ask for a Change
              </button>
            ) : null}
          </>
        ) : null}

        {asking ? (
          <>
            {pickable && !point && id ? (
              <button type="button" className="btn btn--sm" onClick={() => setPoint(true)}>
                <Crosshair size={13} /> {picked ? 'Point again' : 'Point'}
              </button>
            ) : null}
            <span className="artv__spacer" />
            <button type="button" className="btn btn--sm" onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary btn--sm" disabled={!instruction.trim() || busy === 'ask'} onClick={sendChange}>
              {busy === 'ask' ? <Spinner /> : null}
              Send to {bot?.name ?? 'the agent'}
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
      {full ? <ArtifactViewer target={{ ...target, versions: versions.filter((v) => v.id !== id).map(artifactTarget) }} onClose={() => setFull(false)} /> : null}
    </div>
  );
}
