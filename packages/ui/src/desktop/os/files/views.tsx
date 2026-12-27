import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FileLetter } from '@harness/core';
import { attachmentPageHref } from '../../../lib/attachmentUrl.js';
import { fixturesRequested } from '../../../client/fixtures.js';
import { renderMarkdown } from '../../../lib/markdown.js';
import type { CalEvent } from '../../../lib/preview/ics.js';
import { frameSandbox, frameSrcdoc } from '../../../lib/preview/htmlFrame.js';
import type { Notebook } from '../../../lib/preview/notebook.js';
import { colName } from '../../../lib/preview/officeNames.js';
import type { Deck as DeckOf, Sheet, ZipEntry } from '../../../lib/preview/ooxml.js';
import type { PdfDoc } from '../../../lib/preview/pdf.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { PdfPage, SlideArt } from './art.js';
import { itemsWord, kindOfFile, sizeWord } from './look.js';

/** What the Viewer draws for each kind of file, in the design's own markup (viewer.js, bring.js). */

export function Picture({ url, name, zoom, turn, onZoom, onSize }: { url: string; name: string; zoom: number; turn: number; onZoom: (by: number) => void; onSize: (w: number, h: number) => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (zoom <= 1) setAt({ x: 0, y: 0 });
  }, [zoom]);
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      onZoom(e.deltaY < 0 ? 1.1 : 0.9);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  /** Bigger than its window, it is moved by dragging. */
  const drag = (e: React.PointerEvent): void => {
    if (zoom <= 1 || e.button !== 0) return;
    const from = { x: e.clientX - at.x, y: e.clientY - at.y };
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent): void => setAt({ x: ev.clientX - from.x, y: ev.clientY - from.y });
    const stop = (): void => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };
  return (
    <div className={p('vw-stage vw-img')} ref={box} onPointerDown={drag}>
      <img src={url} alt={name} draggable={false} onLoad={(e) => onSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} style={{ transform: `translate(${at.x}px, ${at.y}px) scale(${zoom}) rotate(${turn}deg)` }} />
    </div>
  );
}

const clock = (s: number): string => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

export function Media({ url, kind, name, note, onSize, onBad }: { url: string; kind: 'video' | 'audio'; name: string; note: string | null; onSize: (words: string) => void; onBad: () => void }): JSX.Element {
  const el = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(NaN);
  const [mute, setMute] = useState(false);
  const [rate, setRate] = useState<'0.5' | '1' | '1.5' | '2'>('1');
  const play = (): void => {
    const m = el.current!;
    if (m.paused) void m.play().catch(() => undefined);
    else m.pause();
  };
  const events = {
    onPlay: () => setOn(true),
    onPause: () => setOn(false),
    onEnded: () => setOn(false),
    onTimeUpdate: () => setAt(el.current?.currentTime ?? 0),
    onError: onBad,
    onLoadedMetadata: () => {
      const m = el.current!;
      /* A recording made live has no length written in it until it has been to the end once. */
      if (m.duration === Infinity) {
        m.currentTime = 1e7;
        return;
      }
      setLength(m.duration);
      onSize(kind === 'video' && m.videoWidth ? `${m.videoWidth} × ${m.videoHeight} · ${clock(m.duration)}` : clock(m.duration));
    },
    onDurationChange: () => {
      const m = el.current!;
      if (!Number.isFinite(m.duration)) return;
      setLength(m.duration);
      onSize(kind === 'video' && m.videoWidth ? `${m.videoWidth} × ${m.videoHeight} · ${clock(m.duration)}` : clock(m.duration));
      if (m.paused && m.currentTime > 0 && !on) m.currentTime = 0;
    },
  };
  const part = Number.isFinite(length) && length > 0 ? Math.round((at / length) * 1000) : 0;
  const seek = (
    <input
      type="range"
      min="0"
      max="1000"
      value={part}
      style={{ ['--p' as string]: `${part / 10}%` }}
      aria-label="Position"
      aria-valuetext={clock(at)}
      onChange={(e) => {
        if (el.current && Number.isFinite(length)) el.current.currentTime = (Number(e.target.value) / 1000) * length;
      }}
    />
  );
  const time = (
    <span className={p('mono num vw-tm')}>
      {clock(at)} / {clock(length)}
    </span>
  );
  const quiet = (
    <Btn
      kind={mute ? 'ghost icon on' : 'ghost icon'}
      aria-label={mute ? 'Sound On' : 'Mute'}
      aria-pressed={mute}
      onClick={() => {
        el.current!.muted = !mute;
        setMute(!mute);
      }}
    >
      <G i="vol" s={16} />
    </Btn>
  );
  const word = on ? 'Pause' : 'Play';
  if (kind === 'audio')
    return (
      <div className={p('vw-stage vw-aud', on && 'playing')}>
        <div className={p('vw-art')}>
          <G i="music" s={56} w={1.3} />
        </div>
        <b className={p('vw-at')}>{name.replace(/\.[^.]+$/, '')}</b>
        <small className={p('muted')}>{note}</small>
        <div className={p('vw-eq')} aria-hidden="true">
          {Array.from({ length: 28 }, (_, i) => (
            <i key={i} style={{ ['--h' as string]: `${20 + ((i * 37) % 60)}%`, ['--d' as string]: `${(i % 7) * 0.09}s` }} />
          ))}
        </div>
        <audio ref={el} src={url} preload="metadata" {...events} />
        <div className={p('vw-ctl in')}>
          <Btn kind="white icon round" aria-label={word} onClick={play}>
            <G i={on ? 'pause' : 'play'} s={16} />
          </Btn>
          {time}
          {seek}
          {quiet}
        </div>
      </div>
    );
  return (
    <div className={p('vw-stage vw-vid', on && 'playing')} data-dark="">
      <video ref={el} src={url} preload="metadata" playsInline onClick={play} {...events} />
      <button type="button" className={p('vw-big')} aria-label={word} tabIndex={-1} onClick={play}>
        <G i={on ? 'pause' : 'play'} s={30} />
      </button>
      <div className={p('vw-ctl')}>
        <Btn kind="ghost icon" aria-label={word} onClick={play}>
          <G i={on ? 'pause' : 'play'} s={16} />
        </Btn>
        {time}
        {seek}
        <Pick
          label="Speed"
          value={rate}
          options={[
            ['1', '1×'],
            ['1.5', '1.5×'],
            ['2', '2×'],
            ['0.5', '0.5×'],
          ]}
          onPick={(r) => {
            setRate(r);
            el.current!.playbackRate = Number(r);
          }}
        />
        {quiet}
        <Btn kind="ghost icon" aria-label="Full Screen" onClick={() => void el.current?.requestFullscreen?.().catch(() => undefined)}>
          <G i="full" s={16} />
        </Btn>
      </div>
    </div>
  );
}

/** Pages down the middle, their small pictures beside them: a PDF and a deck are read the same way. */
function Pages({ n, zoom, page, onPage, small, big, wide }: { n: number; zoom: number; page: number; onPage: (i: number) => void; small: (i: number) => ReactNode; big: (i: number) => ReactNode; /** Slides: short and wide. */ wide: boolean }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const thumbs = useRef<HTMLDivElement>(null);
  const held = useRef(0);
  const scroll = (): void => {
    const el = box.current;
    if (!el || Date.now() < held.current) return;
    const mid = el.getBoundingClientRect().top + el.clientHeight * 0.4;
    const all = [...el.querySelectorAll('[data-page]')];
    const i = all.findIndex((x) => x.getBoundingClientRect().bottom > mid);
    const at = i < 0 ? all.length - 1 : i;
    if (at !== page && at >= 0) onPage(at);
  };
  useEffect(() => {
    thumbs.current?.children[page]?.scrollIntoView({ block: 'nearest' });
  }, [page]);
  return (
    <div className={p('vw-pdf')}>
      <div className={p('vw-thumbs')} ref={thumbs}>
        {Array.from({ length: n }, (_, i) => (
          <button
            key={i}
            type="button"
            className={p('vw-th', i === page && 'on')}
            aria-label={`${wide ? 'Slide' : 'Page'} ${i + 1}`}
            aria-current={i === page ? 'page' : undefined}
            onClick={() => {
              held.current = Date.now() + 700;
              onPage(i);
              box.current?.querySelector(`[data-page="${i}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            <span className="fv-thp" data-wide={wide || undefined}>
              {small(i)}
            </span>
            <small className={p('muted num')}>{i + 1}</small>
          </button>
        ))}
      </div>
      <div className={p('vw-pages')} ref={box} onScroll={scroll} tabIndex={0} aria-label="Pages">
        <div className="fv-pages" style={{ ['--z' as string]: zoom }}>
          {Array.from({ length: n }, (_, i) => (
            <div key={i} className={p('vw-pg')} data-page={i}>
              {big(i)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export const Slides = ({ deck, zoom, page, onPage }: { deck: DeckOf; zoom: number; page: number; onPage: (i: number) => void }): JSX.Element =>
  deck.slides.length === 0 ? <Odd title="There are no slides in this file" note="It opened, and it is empty" /> : <Pages wide n={deck.slides.length} zoom={zoom} page={page} onPage={onPage} small={(i) => <SlideArt deck={deck} at={i} />} big={(i) => <SlideArt deck={deck} at={i} />} />;

const MOST_PAGES = 400;
export function PdfPages({ bytes, name, zoom, page, onPage, onPages }: { bytes: Uint8Array; name: string; zoom: number; page: number; onPage: (i: number) => void; onPages: (n: number) => void }): JSX.Element {
  const [got, setGot] = useState<{ doc: PdfDoc; ratio: number[] } | null>(null);
  const [state, setState] = useState<'opening' | 'locked' | 'wrong' | 'bad'>('opening');
  const [pass, setPass] = useState<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let doc: PdfDoc | null = null;
    void (async () => {
      try {
        const { openPdf } = await import('../../../lib/preview/pdf.js');
        doc = await openPdf(bytes, pass);
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });
        const ratio = [first.height / first.width];
        for (let i = 2; i <= Math.min(doc.numPages, 40); i += 1) {
          const v = (await doc.getPage(i)).getViewport({ scale: 1 });
          ratio.push(v.height / v.width);
        }
        if (!live) return void doc.loadingTask.destroy();
        setGot({ doc, ratio });
        onPages(doc.numPages);
      } catch (err) {
        if (!live) return;
        const e = err as { name?: string; code?: number };
        setState(e.name === 'PasswordException' ? (e.code === 2 ? 'wrong' : 'locked') : 'bad');
      }
    })();
    return () => {
      live = false;
      if (doc) void doc.loadingTask.destroy();
    };
    // The file and its password are what it opens by.
  }, [bytes, pass]);

  if (got) {
    const r = (i: number): number => got.ratio[i] ?? got.ratio[0]!;
    /* Drawn a little bigger than it is shown, so making it bigger stays sharp without drawing it at every step. */
    const width = zoom > 2 ? 2000 : zoom > 1.2 ? 1300 : 720;
    return <Pages wide={r(0) < 0.8} n={Math.min(got.doc.numPages, MOST_PAGES)} zoom={zoom} page={page} onPage={onPage} small={(i) => <PdfPage doc={got.doc} n={i + 1} ratio={r(i)} width={96} />} big={(i) => <PdfPage doc={got.doc} n={i + 1} ratio={r(i)} width={width} className="fv-sheet" />} />;
  }
  if (state === 'opening') return <div className={p('vw-stage')} />;
  if (state === 'bad') return <Odd title="This PDF couldn’t be opened" note="The file is damaged, or it isn’t really a PDF" />;
  return (
    <div className={p('vw-doc')}>
      <form
        className={p('fempty pd-lk')}
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget).get('pass');
          if (typeof v === 'string' && v) setPass(v);
        }}
      >
        <G i="lock" s={28} w={1.3} c="var(--t3)" />
        <b>This PDF is locked</b>
        <span className={p('muted')}>{state === 'wrong' ? 'That password didn’t open it. Try again' : 'Type its password to open it. It isn’t kept'}</span>
        <span className={p('row')}>
          <input name="pass" type="password" autoFocus autoComplete="off" aria-label={`Password for ${name}`} />
          <button type="submit" className={p('btn white')}>
            Open
          </button>
        </span>
      </form>
    </div>
  );
}

const ROWS_MORE = 200;
export function SheetGrid({ sheets }: { sheets: Sheet[] }): JSX.Element {
  const [n, setN] = useState(0);
  const [cell, setCell] = useState<[row: number, col: number]>([0, 0]);
  const [used, setUsed] = useState(false);
  const [shown, setShown] = useState(ROWS_MORE);
  const s = sheets[Math.min(n, sheets.length - 1)];
  if (!s) return <Odd title="There are no sheets in this file" note="It opened, and it is empty" />;
  const cols = Math.max(s.width, 1);
  const empty = s.rows.length < 30 ? Math.max(8, 26 - s.rows.length) : 0;
  const at = s.rows[cell[0]]?.[cell[1]]?.text ?? '';
  const move = (e: React.KeyboardEvent): void => {
    const by = ({ ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] } as Record<string, [number, number]>)[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    const to: [number, number] = [Math.max(0, Math.min(s.rows.length - 1, cell[0] + by[0])), Math.max(0, Math.min(cols - 1, cell[1] + by[1]))];
    setCell(to);
    setUsed(true);
    e.currentTarget.querySelector(`[data-cell="${to[0]},${to[1]}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  return (
    <div className={p('vw-sheet')}>
      <div className={p('vw-fx')}>
        <span className={p('mono muted')}>
          {colName(cell[1])}
          {cell[0] + 1}
        </span>
        <span className={p('clip')}>{at}</span>
      </div>
      <div
        className={p('vw-grid')}
        tabIndex={0}
        role="group"
        aria-label={s.name}
        onKeyDown={move}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (shown < s.rows.length && el.scrollTop + el.clientHeight > el.scrollHeight - 800) setShown((x) => x + ROWS_MORE);
        }}
        onClick={(e) => {
          const c = (e.target as Element).closest<HTMLElement>('[data-cell]')?.dataset['cell'];
          if (!c) return;
          setCell(c.split(',').map(Number) as [number, number]);
          setUsed(true);
        }}
      >
        <table>
          <thead>
            <tr>
              <th />
              {Array.from({ length: cols }, (_, c) => (
                <th key={c}>{colName(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.rows.slice(0, shown).map((r, i) => (
              <tr key={i}>
                <td className={p('rn')}>{i + 1}</td>
                {Array.from({ length: cols }, (_, c) => (
                  <td key={c} data-cell={`${i},${c}`} data-at={(used && cell[0] === i && cell[1] === c) || undefined} className={i === 0 ? p('hd') : r[c]?.num ? p('num r') : undefined}>
                    {r[c]?.text ?? ''}
                  </td>
                ))}
              </tr>
            ))}
            {Array.from({ length: empty }, (_, i) => (
              <tr key={`e${i}`}>
                <td className={p('rn')}>{s.rows.length + i + 1}</td>
                {Array.from({ length: cols }, (_, c) => (
                  <td key={c} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={p('vw-tabs')}>
        {sheets.map((x, i) => (
          <button key={i} type="button" className={p(i === n && 'on')} aria-pressed={i === n} onClick={() => (setN(i), setCell([0, 0]), setShown(ROWS_MORE))}>
            {x.name}
          </button>
        ))}
        {s.truncated ? (
          <small className={p('muted')} style={{ marginLeft: 'auto' }}>
            The first {s.rows.length.toLocaleString()} rows
          </small>
        ) : null}
      </div>
    </div>
  );
}

/** Where a line of a patch or of JSON gets its color, as the design has it. Any other code is plain. */
export function lineParts(line: string, lang: 'json' | 'patch' | null): { cls: string; parts: [cls: string, text: string][] } {
  if (lang === 'patch') return { cls: /^\+(?!\+\+)/.test(line) ? 'add' : /^-(?!--)/.test(line) ? 'del' : line.startsWith('@') ? 'hunk' : '', parts: [['', line]] };
  if (lang !== 'json') return { cls: '', parts: [['', line]] };
  const parts: [string, string][] = [];
  let last = 0;
  for (const m of line.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|(-?\b\d[\d.eE+-]*\b|\b(?:true|false|null)\b)/g)) {
    if (m.index > last) parts.push(['', line.slice(last, m.index)]);
    if (m[1]) {
      parts.push([m[2] ? 'jk' : 'js', m[1]]);
      if (m[2]) parts.push(['', m[2]]);
    } else parts.push(['jn', m[0]]);
    last = m.index + m[0].length;
  }
  if (last < line.length) parts.push(['', line.slice(last)]);
  return { cls: '', parts };
}
const LINES_MORE = 1500;
export function CodeLines({ text, name }: { text: string; name: string }): JSX.Element {
  const lang = /\.(json|jsonc|webmanifest)$/i.test(name) ? 'json' : /\.(patch|diff)$/i.test(name) ? 'patch' : null;
  const lines = useMemo(() => {
    let t = text.replace(/^\uFEFF/, '');
    /* One long line of JSON is no way to read it. */
    if (lang === 'json' && t.length < 2e6 && !t.trim().includes('\n')) {
      try {
        t = JSON.stringify(JSON.parse(t), null, 2);
      } catch {
        // As it is.
      }
    }
    return t.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  }, [text, lang]);
  const [shown, setShown] = useState(LINES_MORE);
  return (
    <div
      className={p('vw-code')}
      tabIndex={0}
      aria-label={name}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (shown < lines.length && el.scrollTop + el.clientHeight > el.scrollHeight - 1200) setShown((n) => n + LINES_MORE);
      }}
    >
      <pre>
        {lines.slice(0, shown).map((l, i) => {
          const { cls, parts } = lineParts(l, lang);
          return (
            <div key={i} className={p('vl', cls)}>
              <span className={p('vn num')}>{i + 1}</span>
              <span>{parts.map(([c, t], j) => (c ? <span key={j} className={p(c)}>{t}</span> : t))}</span>
            </div>
          );
        })}
      </pre>
    </div>
  );
}

/** A document on a page. `html` is what the app's own readers made: nothing in it runs or loads. */
export const Paper = ({ html }: { html: string }): JSX.Element => (
  <div className={p('vw-doc')} tabIndex={0} aria-label="Document">
    <article className={`${p('vw-paper lv-doc')} fv-paper`} dangerouslySetInnerHTML={{ __html: html }} />
  </div>
);

export function Letter({ letter: m }: { letter: FileLetter }): JSX.Element {
  return (
    <div className={p('vw-doc')} tabIndex={0} aria-label={m.subject}>
      <article className={p('vw-paper lv-doc')}>
        <h1>{m.subject || 'No subject'}</h1>
        <p className={p('muted')}>
          From {m.from || 'nobody named'}
          <br />
          To {m.to || 'nobody named'}
          {m.at ? (
            <>
              <br />
              {new Date(m.at).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}
            </>
          ) : null}
        </p>
        <div className="fv-letter">{m.text}</div>
        {m.files.length > 0 ? (
          <div className={p('st-list')}>
            {m.files.map((f, i) => (
              <div key={i} className={p('st-li')}>
                <G i={kindOfFile(f.name) === 'img' ? 'image' : 'doc'} s={18} c="var(--t2)" />
                <span className={p('grow')}>{f.name}</span>
                <small className={p('muted num')}>{sizeWord(f.size)}</small>
              </div>
            ))}
          </div>
        ) : null}
      </article>
    </div>
  );
}

export function Zip({ name, size, entries, locked, onExtract }: { name: string; size: string; entries: ZipEntry[]; locked: boolean; onExtract: (() => Promise<string | null>) | null }): JSX.Element {
  const [out, setOut] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const files = entries.filter((e) => !e.dir);
  return (
    <div className={p('vw-zip')}>
      <div className={p('vw-zh')}>
        <G i="zip" s={36} w={1.3} c="var(--t2)" />
        <span className={p('two grow')}>
          <b>{name}</b>
          <small className={p('muted')}>
            {files.length.toLocaleString()} {files.length === 1 ? 'file' : 'files'} · {size} packed
          </small>
        </span>
        {out ? (
          <span className={p('st-have muted')}>
            <G i="check" s={14} />
            <span>Extracted to {out.split(/[\\/]/).slice(-2).join('/')}</span>
          </span>
        ) : onExtract && !locked ? (
          <Btn
            kind="white"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onExtract().then((path) => {
                setBusy(false);
                setOut(path);
              });
            }}
          >
            {busy ? 'Extracting' : 'Extract Here'}
          </Btn>
        ) : null}
      </div>
      <div className={p('st-list')}>
        {files.slice(0, 500).map((e) => (
          <div key={e.name} className={p('st-li')}>
            <G i={kindOfFile(e.name) === 'img' ? 'image' : 'doc'} s={18} c="var(--t2)" />
            <span className={p('grow')}>{e.name}</span>
            <small className={p('muted num')}>{sizeWord(e.size)}</small>
          </div>
        ))}
      </div>
      <small className={p('muted')}>
        {files.length > 500 ? `And ${itemsWord(files.length - 500)} more. ` : ''}
        {locked ? 'This archive is locked with a password. The program it came from can open it' : 'Opening an archive doesn’t run anything inside it. Its files go into a new folder beside it, and nowhere else'}
      </small>
    </div>
  );
}

/** A web page kept as a file, in a frame that can't reach the app or the internet. Only something an agent made here may run. */
export function Page({ html, name, sha, app }: { html: string; name: string; sha: string | null; app: boolean }): JSX.Element {
  const runs = app && sha !== null;
  return <iframe className="fv-page" title={name} sandbox={frameSandbox(runs)} referrerPolicy="no-referrer" {...(runs && !fixturesRequested() ? { src: attachmentPageHref(sha!) } : { srcDoc: frameSrcdoc(html, runs) })} />;
}

export function Book({ book }: { book: Notebook }): JSX.Element {
  return (
    <div className={p('vw-doc')} tabIndex={0} aria-label="Notebook">
      <article className={`${p('vw-paper lv-doc')} fv-paper`}>
        {book.cells.map((c, i) =>
          c.type === 'markdown' ? (
            <div key={i} dangerouslySetInnerHTML={{ __html: renderMarkdown(c.source) }} />
          ) : (
            <div key={i} className="fv-cell">
              <pre>{c.source}</pre>
              {c.outputs.map((o, j) => (o.kind === 'image' ? <img key={j} src={o.src} alt="" /> : <pre key={j} data-out="" data-bad={o.kind === 'error' || undefined}>{o.kind === 'error' ? o.traceback || `${o.name}: ${o.value}` : o.text}</pre>))}
            </div>
          ),
        )}
      </article>
    </div>
  );
}

export function Events({ events }: { events: CalEvent[] }): JSX.Element {
  if (events.length === 0) return <Odd title="There are no events in this file" note="It opened, and it is empty" />;
  return (
    <div className={p('vw-doc')} tabIndex={0} aria-label="Events">
      <article className={p('vw-paper lv-doc')}>
        {events.map((e, i) => (
          <section key={i}>
            <h2>{e.summary || 'No title'}</h2>
            <p>
              {e.start}
              {e.end && e.end !== e.start ? ` to ${e.end}` : ''}
              {e.recurring ? ', and again after that' : ''}
              {e.location ? (
                <>
                  <br />
                  {e.location}
                </>
              ) : null}
            </p>
            {e.description ? <p>{e.description}</p> : null}
          </section>
        ))}
      </article>
    </div>
  );
}

/** Something that can't be shown: what it is, and what can still be done with it. */
export const Odd = ({ title, note, children }: { title: string; note: string; children?: ReactNode }): JSX.Element => (
  <div className={p('vw-doc')}>
    <div className={p('fempty')}>
      <G i="doc" s={28} w={1.3} c="var(--t3)" />
      <b>{title}</b>
      <span className={p('muted')}>{note}</span>
      {children ? <span className="fv-acts">{children}</span> : null}
    </div>
  </div>
);
