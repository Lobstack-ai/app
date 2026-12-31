import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArtifactDetail, FileEntry, FileLetter, FileVersion } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { extensionOf } from '../../lib/preview/formats.js';
import { agentFor } from '../ask.js';
import { filesAt, filesChanged, useFilesChanged } from '../filesAt.js';
import { isDisk, isTable, openFile, sameFile, showIn, useShown, viewerIs, type DiskFile, type KeptFile, type Shown, type ViewerId } from '../openFile.js';
import { openTool } from '../tools.js';
import { askWindow, useAsked, useTellBar } from '../windowAsk.js';
import { command } from '../shell/command.js';
import { giveTo } from '../shell/useItemMenu.js';
import { G, p } from '../p.js';
import { Btn, Nothing, Pick, WindowKeys } from '../parts.js';
import { Sheet } from '../sheet.js';
import { readFile, TooBig } from './files/bytes.js';
import { Who } from './files/Details.js';
import { APP_OF, folderOf, ICON_OF, kindOfFile, nameOf, sizeWord, whenChanged, type Kind } from './files/look.js';
import { saveKept } from './files/out.js';
import { askFolder } from './files/Pick.js';
import { away, downloadAndSay } from './files/Transfer.js';
import { readInside, textOf, type Inside } from './files/read.js';
import { useDraft, type Draft } from './files/draft.js';
import { nameOfBot, useGrants } from './files/rows.js';
import { copyFile, extract, levelOf, LEVEL_WORDS, openOutside, problem, putFile } from './files/work.js';
import { Book, CodeLines, Events, Letter, Media, Odd, Page, Paper, PdfPages, Picture, SheetGrid, Slides, Zip } from './files/views.js';
import { TableSheet } from './files/TableSheet.js';
import './files.css';

/**
 * The Viewer: every file opens. The design's own window (lobstackos
 * design/desktop viewer.js) over real bytes: nothing is uploaded, and nothing
 * in a file runs.
 */

const EDITS: ReadonlySet<Kind> = new Set(['txt', 'md', 'code', 'json']);
const ZOOMS: ReadonlySet<Kind> = new Set(['img', 'pdf', 'deck']);

export function ViewerApp({ win, front }: { win: ViewerId; front: boolean }): JSX.Element {
  const now = useShown(win);
  useEffect(() => {
    viewerIs(win, front ? 'front' : 'open');
  }, [win, front]);
  useEffect(() => () => viewerIs(win, 'shut'), [win]);
  if (!now) {
    return (
      <div className={p('wfull vw')}>
        <div className={p('mh vw-h')}>
          <WindowKeys />
          <b style={{ marginLeft: 8 }}>Viewer</b>
        </div>
        <Nothing i="doc" title="Nothing Open" action={<Btn onClick={() => command('open:files')}>Open Files</Btn>}>
          Double-click any file and it opens here
        </Nothing>
      </div>
    );
  }
  if (isTable(now.file)) return <TableSheet key={now.file.tableId} win={win} table={now.file} front={front} />;
  const id = isDisk(now.file) ? now.file.path : `${now.file.sha256}${now.file.name}`;
  return <Viewing key={`${id}\0${now.seq}`} win={win} file={now.file} list={now.list} front={front} />;
}

/** A picture's own size, a film's, how many pages: said once it is known. */
type Dim = string | null;

function Viewing({ win, file, list, front }: { win: ViewerId; file: DiskFile | KeptFile; list: readonly Shown[]; front: boolean }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const changed = useFilesChanged();
  const grants = useGrants();
  const root = useRef<HTMLDivElement>(null);
  const disk = isDisk(file) ? file : null;
  const kept = isDisk(file) ? null : file;
  const kind = kindOfFile(file.name, kept?.mediaType);

  const [entry, setEntry] = useState<FileEntry | null>(null);
  const [detail, setDetail] = useState<ArtifactDetail | null>(null);
  const [it, setIt] = useState<Inside | null>(null);
  const [letter, setLetter] = useState<FileLetter | null>(null);
  const [part, setPart] = useState<number | null>(null);
  const [gone, setGone] = useState<{ big: boolean; why: string } | null>(null);
  const [round, setRound] = useState(0);
  const [info, setInfo] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(0);
  const [dim, setDim] = useState<Dim>(null);
  const [editing, setEditing] = useState(kind === 'txt');

  /* What the disk says about it: its size, its date, whose save it is. Looked at again while it is in front, so a change made elsewhere shows. */
  const [seen, setSeen] = useState<string | null>(null);
  const draft = useDraft(disk, entry?.modifiedAt ?? null, setSeen, () => setRound((n) => n + 1));
  useEffect(() => {
    if (!disk) return undefined;
    let live = true;
    const look = (): void =>
      void actions.transport.request('files.stat', { paths: [disk.path] }).then(
        ({ entries: [e] }) => {
          if (!live) return;
          if (!e) return setGone({ big: false, why: 'It isn’t there any more. It may have been moved or renamed' });
          setEntry(e);
        },
        (err: unknown) => live && setGone({ big: false, why: err instanceof Error ? err.message : String(err) }),
      );
    look();
    const t = front ? setInterval(() => document.visibilityState === 'visible' && look(), 4000) : undefined;
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [actions, disk?.path, front, changed, round]);
  useEffect(() => {
    if (!kept?.artifactId) return undefined;
    let live = true;
    actions.transport.request('artifact.get', { artifactId: kept.artifactId }).then(
      (d) => live && setDetail(d),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, kept?.artifactId, changed]);

  /* The bytes, and what is in them. A file being written is not read under the person's hands. */
  const at = disk ? (entry?.modifiedAt ?? null) : 'kept';
  useEffect(() => {
    if (at === null || (disk && at === seen && it)) return undefined;
    if (disk && draft.dirty) return undefined;
    let live = true;
    let url: string | null = null;
    setGone(null);
    void (async () => {
      try {
        if (kind === 'mail' && disk) {
          setLetter(await actions.transport.request('files.letter', { path: disk.path }));
          return setSeen(at);
        }
        const got = await readFile(actions, disk ? { ...disk, modifiedAt: at } : kept!, { live: () => live, onPart: (n) => live && setPart(n) });
        if (!live) return;
        const next = await readInside(kind, file.name, got.bytes, kept?.mediaType);
        if (!live) return void (next.t === 'url' && URL.revokeObjectURL(next.url));
        if (next.t === 'url') url = next.url;
        setPart(null);
        setSeen(got.modifiedAt ?? at);
        setIt(next);
        if (next.t === 'text') draft.start(next, got.modifiedAt);
        if (next.t === 'deck') setPages(next.deck.slides.length);
      } catch (err) {
        if (live) setGone({ big: err instanceof TooBig, why: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      live = false;
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000);
    };
    // Its date is what makes it another file.
  }, [actions, at, kind, round]);

  /* Markdown is drawn, and also typed: the words as they are, for Edit as Text. */
  useEffect(() => {
    if (!editing || kind !== 'md' || !disk || draft.on) return;
    void readFile(actions, { ...disk, modifiedAt: at }).then((got) => {
      const t = textOf(got.bytes);
      if (t) draft.start({ t: 'text', ...t }, got.modifiedAt);
    }, () => undefined);
  }, [editing, kind]);

  /* ---- going between files ---- */
  const i = list.findIndex((x) => sameFile(x, file));
  const many = list.length > 1;
  const go = (to: number): void => {
    void draft.flush();
    showIn(win, list[(to + list.length) % list.length]!, list);
  };
  const again = (): void => {
    setIt(null);
    setSeen(null);
    setGone(null);
    setRound((n) => n + 1);
  };

  /* ---- what the header does ---- */
  const place = disk ? nameOf(folderOf(disk.path)) : (detail?.threadTitle ?? 'Attached');
  const bigger = (by: number): void => setZoom((z) => Math.max(0.25, Math.min(4, +(z * by).toFixed(2))));
  const takeOut = async (): Promise<void> => {
    if (away()) return downloadAndSay(actions, [{ id: file.name, name: file.name, size: entry?.size ?? null, folder: false, file }]);
    const to = await askFolder({ title: `Save a Copy of ${file.name}`, ok: 'Save Here' });
    if (to) await (disk ? copyFile(actions, disk, to) : saveKept(actions, kept!, to));
  };
  const ask = async (): Promise<void> => {
    const bots = state.bots.filter((b) => !b.archived);
    if (kept?.artifactId && detail) return void actions.openThread(detail.threadId);
    const seers = disk ? bots.filter((b) => levelOf(grants, b.id, disk.path) !== 'none') : [];
    const bot = agentFor(file.name, seers.length > 0 ? seers : bots);
    if (!bot) return command('newAgent');
    await draft.flush();
    const path = disk?.path;
    if (!path) return void actions.openBotWith(bot.id, `About “${file.name}”: `);
    command('open:lobstack');
    await giveTo(actions, bot.id, [path]);
    actions.store.toast('info', `${file.name} is ready to send to ${bot.name}`);
  };
  const saveCopy = async (): Promise<void> => {
    await draft.flush();
    const to = await askFolder({ title: `Save a Copy of ${file.name}`, ok: 'Save Here' });
    if (!to) return;
    if (disk) await copyFile(actions, disk, to);
    else await saveKept(actions, kept!, to);
  };
  const print = (): void => {
    void draft.flush();
    if (!openTool('print', { app: win, name: file.name, ...(disk ? { path: disk.path } : { file: kept }) })) actions.store.toast('warn', 'Printing isn’t in this version of LobstackOS yet');
  };
  const newWindow = (): void => openFile(file, { list: list as never, newWindow: true });
  useAsked(win, { print, saveCopy: () => void saveCopy(), newWindow });
  useTellBar(win, { picked: entry });

  const withs: [string, string][] = [
    ['here', APP_OF[kind]],
    ...(EDITS.has(kind) && kind !== 'txt' && disk ? ([['edit', 'Edit as Text']] as [string, string][]) : []),
    ...((kind === 'txt' || kind === 'md') && disk ? ([['code', 'Lobstack Code']] as [string, string][]) : []),
    ...(disk ? ([['outside', 'Another Program']] as [string, string][]) : []),
  ];
  const openWith = (v: string): void => {
    if (v === 'outside') return void draft.flush().then(() => openOutside(actions, disk!.path));
    if (v === 'code') return void draft.flush().then(() => askWindow('code', 'file', disk!.path));
    if (v === 'here' && editing && kind !== 'txt') void draft.flush().then(again);
    setEditing(v === 'edit' || kind === 'txt');
  };

  /* ---- keys, when nothing is being typed ---- */
  const media = useCallback((): HTMLMediaElement | null => root.current?.querySelector('video, audio') ?? null, []);
  useEffect(() => {
    if (!front) return undefined;
    const key = (e: KeyboardEvent): void => {
      const t = e.target as Element;
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.shiftKey && e.key.toLowerCase() === 'n') (e.preventDefault(), e.stopPropagation(), newWindow());
        else if (!e.shiftKey && e.key.toLowerCase() === 's' && disk) (e.preventDefault(), void draft.flush());
        else if (!e.shiftKey && e.key.toLowerCase() === 'p') (e.preventDefault(), e.stopPropagation(), print());
        return;
      }
      if (e.altKey || t.closest('input, textarea, select, [role="menu"], [role="dialog"]')) return;
      if (e.key === 'ArrowRight' && many) (e.preventDefault(), go(i + 1));
      else if (e.key === 'ArrowLeft' && many) (e.preventDefault(), go(i - 1));
      else if (e.key === ' ' && media()) {
        e.preventDefault();
        const m = media()!;
        if (m.paused) void m.play().catch(() => undefined);
        else m.pause();
      } else if ((e.key === '+' || e.key === '=') && ZOOMS.has(kind)) bigger(1.25);
      else if (e.key === '-' && ZOOMS.has(kind)) bigger(0.8);
    };
    globalThis.addEventListener('keydown', key, true);
    return () => globalThis.removeEventListener('keydown', key, true);
  });

  /* ---- what is on the page ---- */
  const drawn = (): JSX.Element => {
    if (gone) {
      const act = disk ? <Btn onClick={() => void openOutside(actions, disk.path)}>Open with Another Program</Btn> : null;
      return gone.big ? (
        <Odd title="This file is too big to show here" note="The program made for it opens it as it is">{act}</Odd>
      ) : (
        <Odd title="This file can’t be opened" note={gone.why}>
          <Btn kind="white" onClick={again}>Try Again</Btn>
          {disk ? <Btn kind="ghost" onClick={() => filesAt.folder(folderOf(disk.path))}>Show in Files</Btn> : null}
        </Odd>
      );
    }
    if (letter) return <Letter letter={letter} />;
    if (editing && draft.on) return <Typing draft={draft} name={file.name} />;
    if (!it) return <div className={p('vw-stage')}>{part !== null || !entry ? <p className={p('muted')}>{part !== null && part > 0.02 ? `Opening, ${Math.round(part * 100)}%` : ''}</p> : null}</div>;
    switch (it.t) {
      case 'url':
        return kind === 'img' ? <Picture url={it.url} name={file.name} zoom={zoom} turn={turn} onZoom={bigger} onSize={(w, h) => setDim(`${w} × ${h}`)} /> : <Media url={it.url} kind={kind as 'video' | 'audio'} name={file.name} note={dim} onSize={setDim} onBad={() => setIt({ t: 'broken' })} />;
      case 'pdf':
        return (
          <PdfPages
            bytes={it.bytes}
            name={file.name}
            zoom={zoom}
            page={page}
            onPage={setPage}
            onPages={(n) => {
              setPages(n);
              setDim(`${n} ${n === 1 ? 'page' : 'pages'}`);
            }}
          />
        );
      case 'deck':
        return <Slides deck={it.deck} zoom={zoom} page={page} onPage={setPage} />;
      case 'sheets':
        return <SheetGrid sheets={it.sheets} />;
      case 'html':
        return <Paper html={it.html} />;
      case 'zip':
        return <Zip name={file.name} size={sizeWord(entry?.size ?? kept?.bytes)} entries={it.entries} locked={it.locked} onExtract={disk ? () => extract(actions, disk) : null} />;
      case 'book':
        return <Book book={it.book} />;
      case 'events':
        return <Events events={it.events} />;
      case 'text':
        return kind === 'page' ? <Page html={it.text} name={file.name} sha={kept?.sha256 ?? null} app={kept?.kind === 'app'} /> : <CodeLines text={it.text} name={file.name} />;
      case 'broken':
        return (
          <Odd title="This file is damaged" note={`${file.name} says it is ${/^[aeiou]/i.test(extensionOf(file.name)) ? 'an' : 'a'} .${extensionOf(file.name)}, but what is in it can’t be read as one. Nothing was changed`}>
            <Btn kind="white" onClick={again}>Try Again</Btn>
            {disk ? <Btn kind="ghost" onClick={() => void openOutside(actions, disk.path)}>Open with Another Program</Btn> : null}
          </Odd>
        );
      default:
        return (
          <Odd title="This kind of file can’t be opened here yet" note="It’s kept as it is, and you can take a copy out any time">
            {disk ? <Btn kind="white" onClick={() => void openOutside(actions, disk.path)}>Open with Another Program</Btn> : <Btn kind="white" onClick={() => void saveCopy()}>Save a Copy…</Btn>}
          </Odd>
        );
    }
  };

  const by = disk ? (entry?.byBot ? nameOfBot(state, entry.byBot) : 'You') : kept?.author === 'person' ? 'You' : detail ? nameOfBot(state, detail.botId) : 'Attached to a message';
  const sees = disk
    ? state.bots.filter((b) => !b.archived && b.access?.files !== 'none').map((b) => ({ b, level: levelOf(grants, b.id, disk.path) })).filter((x) => x.level !== 'none')
    : detail
      ? state.bots.filter((b) => b.id === detail.botId).map((b) => ({ b, level: 'read' as const }))
      : [];
  const facts: [string, string][] = [
    ['Kind', `${APP_OF[kind]}${extensionOf(file.name) ? ` · .${extensionOf(file.name)}` : ''}`],
    ['Size', sizeWord(entry?.size ?? kept?.bytes ?? disk?.size)],
    ...(dim ? ([[/page|:/.test(dim) && !/×/.test(dim) ? 'Length' : 'Dimensions', dim]] as [string, string][]) : []),
    ['Where', place],
    ['Changed by', by],
    ['When', whenChanged(entry?.modifiedAt ?? kept?.createdAt ?? null)],
  ];
  const says = draft.on && editing ? { idle: '', typing: '', saving: 'Saving', saved: 'Saved', kept: 'Not saved' }[draft.state] : '';

  return (
    <div className={p('wfull vw', `k-${kind}`)} ref={root}>
      <div className={p('mh vw-h')}>
        <WindowKeys />
        <span className={p('vw-ti')}>
          <G i={ICON_OF[kind]} s={16} c="var(--t2)" />
          <span className={p('two')}>
            <b className={p('clip')}>{file.name}</b>
            <small className={p('muted clip')} role="status">
              {APP_OF[kind]} · {place}
              {says ? ` · ${says}` : ''}
            </small>
          </span>
        </span>
        <span className={p('grow')} />
        {ZOOMS.has(kind) && !gone && it && it.t !== 'broken' ? (
          <>
            <Btn kind="ghost icon" aria-label="Zoom out" onClick={() => bigger(0.8)}>
              <G i="zout" s={16} />
            </Btn>
            <span className={p('mono num muted vw-zv')}>{Math.round(zoom * 100)}%</span>
            <Btn kind="ghost icon" aria-label="Zoom in" onClick={() => bigger(1.25)}>
              <G i="zin" s={16} />
            </Btn>
            {kind === 'img' ? (
              <Btn kind="ghost icon" aria-label="Rotate" onClick={() => setTurn((turn + 90) % 360)}>
                <G i="rot" s={16} />
              </Btn>
            ) : pages > 0 ? (
              <span className={p('muted num sm')}>
                {kind === 'deck' ? 'Slide' : 'Page'} {page + 1} of {pages}
              </span>
            ) : null}
          </>
        ) : null}
        <span className={p('vw-sep')} />
        <Btn kind="ghost sm" onClick={() => void ask()}>
          <G i="chat" s={14} />
          <span className="fv-ask">Ask an Agent</span>
        </Btn>
        {EDITS.has(kind) ? <Pick label="Open with" value={editing && kind !== 'txt' ? 'edit' : 'here'} options={withs} onPick={openWith} /> : null}
        <Btn kind="ghost icon" aria-label={away() ? 'Download' : 'Save a Copy'} title={away() ? 'Download' : 'Save a Copy'} onClick={() => void takeOut()}>
          <G i="dl" s={16} />
        </Btn>
        <Btn kind="ghost icon" aria-label="New Window" title="New Window (Ctrl Shift N)" onClick={newWindow}>
          <G d="M4 8h12v12H4zM8 4h12v12" s={16} />
        </Btn>
        <Btn kind={info ? 'ghost icon on' : 'ghost icon'} aria-label="Details" aria-pressed={info} onClick={() => setInfo(!info)}>
          <G i="info" s={16} />
        </Btn>
      </div>
      <div className={p('vw-body')}>
        {many ? (
          <>
            <button type="button" className={p('vw-nav l')} aria-label="Previous file" onClick={() => go(i - 1)}>
              <G i="chev_l" s={20} />
            </button>
            <button type="button" className={p('vw-nav r')} aria-label="Next file" onClick={() => go(i + 1)}>
              <G i="chevr" s={20} />
            </button>
          </>
        ) : null}
        <div className={p('vw-main')}>{drawn()}</div>
        {info ? (
          <aside className={p('vw-info')} aria-label="Details">
            <b>Details</b>
            {facts.map(([a, b]) => (
              <div key={a} className={p('st-kv')}>
                <span className={p('muted')}>{a}</span>
                <span>{b}</span>
              </div>
            ))}
            <b style={{ marginTop: 12 }}>Agents that can see it</b>
            {sees.length > 0 ? (
              sees.map(({ b, level }) => (
                <div key={b.id} className={p('row g8')} style={{ padding: '4px 0' }}>
                  <Who bot={b.id} size={20} />
                  <span className={p('grow')}>{b.name}</span>
                  <small className={p('muted')}>{LEVEL_WORDS[level]}</small>
                </div>
              ))
            ) : (
              <small className={p('muted')}>None. Only you</small>
            )}
            {disk ? <History path={disk.path} at={entry?.modifiedAt ?? null} /> : null}
            {detail ? (
              <>
                {detail.versions.slice(0, 3).map((v) => (
                  <div key={v.id} className={p('vw-hi')}>
                    <small className={p('muted')}>
                      {whenChanged(v.createdAt)} · {v.author === 'person' ? 'You' : nameOfBot(state, detail.botId)}
                    </small>
                    <button type="button" className={p('link')} style={{ alignSelf: 'flex-start' }} onClick={() => showIn(win, { ...kept!, sha256: v.sha256, name: v.name, mediaType: v.mediaType, bytes: v.bytes, createdAt: v.createdAt, artifactId: v.id }, list)}>
                      Version {v.version ?? 1}
                    </button>
                  </div>
                ))}
              </>
            ) : null}
            <span className={p('row g8')} style={{ marginTop: 12 }}>
              {disk ? <Btn onClick={() => filesAt.show(disk.path)}>Show in Files</Btn> : null}
              <Btn onClick={() => void saveCopy()}>Save a Copy…</Btn>
            </span>
          </aside>
        ) : null}
      </div>
      {many && (kind === 'img' || kind === 'video') ? (
        <div className={p('vw-strip')}>
          {list.map((x, n) => (
            <Thumb key={n} file={x} on={n === i} onPick={() => go(n)} />
          ))}
        </div>
      ) : null}
      {draft.clash ? <Clash name={file.name} draft={draft} onCopy={async (text) => {
        try {
          const path = await putFile(actions, folderOf(disk!.path), file.name.replace(/(\.[^.]*)?$/, (x) => `, mine${x}`), new Blob([text]));
          filesChanged();
          actions.store.toast('info', `${nameOf(path)} saved in ${place}`, { label: 'Open', run: () => openFile(path) });
          return true;
        } catch (err) {
          problem(actions, err);
          return false;
        }
      }} /> : null}
    </div>
  );
}

/** The words themselves, to type in. */
function Typing({ draft, name }: { draft: Draft; name: string }): JSX.Element {
  return (
    <div className={p('vw-txt')}>
      <textarea id="vw-tx" spellCheck={false} aria-label={name} readOnly={draft.fixed} value={draft.text} onChange={(e) => draft.type(e.target.value)} onBlur={() => void draft.flush()} />
    </div>
  );
}

/** Somebody else changed the file while it was being typed in. Nothing is written until the person says which one stays. */
function Clash({ name, draft, onCopy }: { name: string; draft: Draft; onCopy: (text: string) => Promise<boolean> }): JSX.Element {
  return (
    <Sheet
      title="This File Changed Somewhere Else"
      onClose={() => void onCopy(draft.text).then((ok) => ok && draft.theirs())}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={draft.theirs}>
            Use Theirs
          </Btn>
          <Btn onClick={() => void draft.mine()}>Keep Mine</Btn>
          <Btn kind="white" autoFocus onClick={() => void onCopy(draft.text).then((ok) => ok && draft.theirs())}>
            Keep Both
          </Btn>
        </>
      }
    >
      <p className={p('muted')}>Another program or an agent saved {name} while you were typing. Keep Both saves yours beside it. Keep Mine puts yours in its place, and theirs stays in Versions</p>
    </Sheet>
  );
}

/** The last few things that happened to it, short. All of them, and putting one back, are in Files. */
function History({ path, at }: { path: string; at: string | null }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [list, setList] = useState<FileVersion[]>([]);
  useEffect(() => {
    let live = true;
    actions.transport.request('files.versions', { path }).then((r) => live && setList(r.versions.slice(0, 3)), () => undefined);
    return () => {
      live = false;
    };
  }, [actions, path, at]);
  return (
    <>
      {list.map((v) => (
        <div key={v.id} className={p('vw-hi')}>
          <small className={p('muted')}>
            {whenChanged(v.at)} · {v.botId ? nameOfBot(state, v.botId) : 'You'}
          </small>
          <span>{v.what}</span>
        </div>
      ))}
    </>
  );
}

/** One of the files beside this one, under the picture. */
function Thumb({ file, on, onPick }: { file: Shown; on: boolean; onPick: () => void }): JSX.Element {
  const actions = useActions();
  const box = useRef<HTMLButtonElement>(null);
  const kind = isTable(file) ? 'sheet' : kindOfFile(file.name, isDisk(file) ? '' : file.mediaType);
  const [url, setUrl] = useState<string | null>(null);
  const key = isDisk(file) ? file.path : isTable(file) ? file.tableId : file.sha256;
  useEffect(() => {
    if (kind !== 'img' || isTable(file)) return undefined;
    let live = true;
    let made: string | null = null;
    const io = new IntersectionObserver((l) => {
      if (!l.some((e) => e.isIntersecting)) return;
      io.disconnect();
      void readFile(actions, file, { most: 20e6, live: () => live })
        .then((got) => (live ? readInside(kind, file.name, got.bytes) : null))
        .then((it) => {
          if (it?.t !== 'url') return;
          made = it.url;
          if (live) setUrl(it.url);
          else URL.revokeObjectURL(it.url);
        })
        .catch(() => undefined);
    });
    io.observe(box.current!);
    return () => {
      live = false;
      io.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
    // The file is its key.
  }, [actions, key, kind]);
  useEffect(() => {
    if (on) box.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [on]);
  return (
    <button ref={box} type="button" className={p('vw-sth', !url && 'ic', on && 'on')} aria-label={file.name} title={file.name} aria-current={on || undefined} onClick={onPick}>
      {url ? <img src={url} alt="" /> : <G i={ICON_OF[kind]} s={18} />}
    </button>
  );
}
