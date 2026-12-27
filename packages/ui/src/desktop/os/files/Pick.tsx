import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FileEntry, FilePlace } from '@harness/core';
import { useActions } from '../../../state/app.js';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn, stage } from '../../parts.js';
import { folderOf, inside, kindOfFile, listIcon, nameOf, sizeWord, sorted } from './look.js';

/**
 * One sheet for picking a folder or files of this computer, from anywhere:
 *
 *   const to = await askFolder({ title: 'Move notes.txt', ok: 'Move Here', from });
 *   const files = await askFiles({ title: 'Give Ledger Files', ok: 'Add' });
 *
 * Null when it was closed.
 */
interface Ask {
  title: string;
  ok?: string;
  folder: boolean;
  one?: boolean;
  /** Where it opens, and for a move, where things are now: there is no going there. */
  from?: string | undefined;
  /** A folder that can't go inside itself. */
  not?: string | undefined;
  done: (got: FileEntry[] | string | null) => void;
}
let put: ((a: Ask | null) => void) | null = null;
const ask = (a: Omit<Ask, 'done'>): Promise<FileEntry[] | string | null> =>
  new Promise((done) => {
    if (!put) return done(null);
    put({ ...a, done });
  });
export const askFolder = (o: { title: string; ok?: string; from?: string; not?: string }): Promise<string | null> => ask({ ...o, folder: true }) as Promise<string | null>;
export const askFiles = (o: { title: string; ok?: string; one?: boolean; from?: string }): Promise<FileEntry[] | null> => ask({ ...o, folder: false }) as Promise<FileEntry[] | null>;

export function FilePick(): JSX.Element | null {
  const [now, setNow] = useState<Ask | null>(null);
  useEffect(() => {
    put = setNow;
    return () => void (put = null);
  }, []);
  if (!now) return null;
  const end = (got: FileEntry[] | string | null): void => {
    setNow(null);
    now.done(got);
  };
  return createPortal(<Picker ask={now} onDone={end} />, stage());
}

export const PLACE_ICON: Record<FilePlace['id'], Glyph> = { home: 'home', desktop: 'desk', documents: 'doc', downloads: 'dl', pictures: 'image', music: 'music', videos: 'film', shared: 'users', computer: 'desk' };
const SIDE: ReadonlyArray<FilePlace['id']> = ['home', 'desktop', 'documents', 'downloads', 'pictures', 'shared'];

function Picker({ ask: h, onDone }: { ask: Ask; onDone: (got: FileEntry[] | string | null) => void }): JSX.Element {
  const actions = useActions();
  const [places, setPlaces] = useState<FilePlace[]>([]);
  const [dir, setDir] = useState<string | 'recents'>(h.folder ? (h.from ?? '') : 'recents');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<{ entries: FileEntry[]; trail: { name: string; path: string }[]; locked: boolean } | null>(null);
  const [sel, setSel] = useState<FileEntry[]>([]);
  const find = useRef<HTMLInputElement>(null);
  const home = places.find((x) => x.id === 'home')?.path ?? null;
  const at = dir || home || '';
  const text = q.trim();

  useEffect(() => {
    find.current?.focus({ preventScroll: true });
    void actions.transport.request('files.places', {}).then((r) => setPlaces(r.places), () => undefined);
  }, [actions]);
  useEffect(() => {
    let live = true;
    const show = (entries: FileEntry[], trail: { name: string; path: string }[] = [], locked = false): void => {
      if (live) setRows({ entries: entries.filter((e) => !e.hidden && (!h.folder || e.kind === 'folder')), trail, locked });
    };
    const wait = setTimeout(
      () => {
        const got = text
          ? home
            ? actions.transport.request('files.find', { path: home, query: text }).then((r) => show(r.entries))
            : Promise.resolve()
          : at === 'recents'
            ? actions.transport.request('files.recent', {}).then((r) => show(r.entries.slice(0, 9)))
            : at
              ? actions.transport.request('files.list', { path: at }).then((r) => show(sorted(r.entries, 'name'), r.trail, r.locked === true))
              : Promise.resolve();
        got.catch(() => show([]));
      },
      text ? 180 : 0,
    );
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [actions, at, text, home, h.folder]);

  const no = (path: string): boolean => h.not !== undefined && inside(path, h.not);
  const go = (path: string): void => {
    setDir(path);
    setQ('');
  };
  const placeAt = places.find((x) => x.path === at);
  const trail = rows?.trail ?? [];
  const crumbs = home && inside(at, home) ? trail.filter((t) => inside(t.path, home)).map((t) => (t.path === home ? { ...t, name: 'Home' } : t)) : trail;
  const recents = at === 'recents';
  const bad = h.folder && (no(at) || rows?.locked === true);
  const pickable = h.folder ? !bad && !!at && at !== h.from : sel.length > 0;
  const yes = (): void => onDone(h.folder ? at : sel);
  return (
    <div
      id="rpk"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onDone(null);
        } else if (e.key === 'Enter' && (e.target as Element).tagName === 'INPUT' && pickable) {
          e.preventDefault();
          yes();
        }
      }}
    >
      <div className={p('st-scrim')} onClick={() => onDone(null)} />
      <div className={p('st-sheet rp')} role="dialog" aria-modal="true" aria-label={h.title}>
        <div className={p('rp-h')}>
          <b className={p('grow')}>{h.title}</b>
          <label className={p('search')}>
            <G i="search" s={14} />
            <input ref={find} id="rp-q" value={q} placeholder={h.folder ? 'Find a folder' : 'Find a file'} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
          </label>
          <Btn kind="ghost icon" aria-label="Close" onClick={() => onDone(null)}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('rp-b')}>
          <div className={p('rp-s')}>
            {h.folder ? null : (
              <button type="button" className={p('nav', recents && !text && 'on')} onClick={() => go('recents')}>
                <G i="clock" s={16} />
                <span className={p('grow')}>Recents</span>
              </button>
            )}
            {SIDE.map((id) => places.find((x) => x.id === id)).map((x) =>
              x ? (
                <button key={x.id} type="button" className={p('nav', at === x.path && !text && 'on')} onClick={() => go(x.path)}>
                  <G i={PLACE_ICON[x.id]} s={16} />
                  <span className={p('grow')}>{x.name}</span>
                </button>
              ) : null,
            )}
          </div>
          <div className={p('rp-l')}>
            {!text && at !== 'recents' ? (
              <div className={p('rp-c')}>
                {crumbs.map((t, i) => (
                  <span key={t.path} style={{ display: 'contents' }}>
                    {i > 0 ? <G i="chev_r" s={11} c="var(--t3)" /> : null}
                    <button type="button" onClick={() => go(t.path)}>
                      {t.name}
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            {(rows?.entries ?? []).map((e) => {
              const folder = e.kind === 'folder';
              const on = !folder && sel.some((s) => s.path === e.path);
              return (
                <button
                  key={e.path}
                  type="button"
                  className={p('rp-r', on && 'on', folder && no(e.path) && 'dim')}
                  aria-pressed={folder ? undefined : on}
                  onClick={() => (folder ? go(e.path) : setSel(on ? sel.filter((s) => s.path !== e.path) : h.one ? [e] : [...sel, e]))}
                  onDoubleClick={() => !folder && onDone([e])}
                >
                  {folder ? null : (
                    <i className={p('cx-ck', on && 'on')} style={{ ['--c' as string]: on ? 'var(--folder)' : 'var(--t3)' }}>
                      {on ? <G i="check" s={10} w={3} c="var(--win)" /> : null}
                    </i>
                  )}
                  <G i={folder ? 'folder' : listIcon(kindOfFile(e.name))} s={18} {...(folder ? {} : { c: 'var(--t2)' })} />
                  <span className={p('grow clip')}>{e.name}</span>
                  {text || at === 'recents' ? <small className={p('muted')}>{folder ? `in ${nameOf(folderOf(e.path))}` : nameOf(folderOf(e.path))}</small> : folder ? null : <small className={p('muted')}>{sizeWord(e.size)}</small>}
                  {folder ? <G i="chev_r" s={14} c="var(--t3)" /> : null}
                </button>
              );
            })}
            {rows && rows.entries.length === 0 ? <p className={p('muted rp-e')}>{text ? `Nothing called “${text}”` : h.folder ? 'No folders inside this one' : 'No files in here'}</p> : null}
          </div>
        </div>
        <div className={p('rp-f')}>
          <small className={p('muted grow clip')}>{h.folder ? (bad ? 'You can’t put it here' : at ? `Into ${placeAt?.name ?? nameOf(at)}` : '') : sel.length > 0 ? `${sel.length} chosen` : ''}</small>
          <Btn onClick={() => onDone(null)}>Cancel</Btn>
          <Btn kind="white" disabled={!pickable} onClick={yes}>
            {h.ok ?? 'Choose'}
          </Btn>
        </div>
      </div>
    </div>
  );
}
