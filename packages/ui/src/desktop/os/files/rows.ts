import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileEntry, FolderGrant, LibraryEntry, TableSummary, TrashItem } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import type { LibraryKind } from '../../../lib/libraryFilter.js';
import { DESK_APPS } from '../../apps.js';
import { useFilesChanged } from '../../filesAt.js';
import type { Glyph } from '../../glyphs.js';
import type { AppId } from '../../windows.js';
import { folderOf, itemsWord, kindOfFile, listIcon, sizeWord, sorted, whenChanged, type Sort } from './look.js';
import { agentAt, agentPlace, AGENTS, APPS, homeOf, iconOf, inTree, isPath, labelOf, MADE, pathOf, RECENTS, SEEN, TOP, TRASH, type Place, type World } from './places.js';
import { levelOf } from './work.js';

/** One line of the list, whatever it stands for. */
export interface Row {
  id: string;
  name: string;
  i: Glyph;
  /** A plain folder: the design's own blue. */
  folder?: boolean;
  /** Its own drawing, big, in the details. */
  own?: Glyph;
  /** Drawn as this agent. */
  bot?: string;
  /** Opening it goes here. */
  go?: Place;
  entry?: FileEntry;
  kept?: LibraryEntry;
  table?: TableSummary;
  app?: AppId;
  trash?: TrashItem;
  /** Who changed it last: an agent, the person, or nobody to say. */
  by: { bot: string } | 'you' | null;
  at: string | null;
  when: string;
  size: string;
  /** The folder it is in, when that isn't the one on the screen. */
  where?: string;
  /** Agents that can open it without asking. */
  sees: string[];
}

export interface Shown {
  place: Place;
  rows: Row[];
  /** Part of the computer: looked at, not changed. */
  locked: boolean;
  /** There was more than fits, or than there was time for. */
  partial: boolean;
  problem: string | null;
}

export function entryRow(w: World, e: FileEntry, grants: readonly FolderGrant[], where = false): Row {
  const folder = e.kind === 'folder';
  const own = folder ? iconOf(w, e.path) : null;
  const home = homeOf(w);
  return {
    id: e.path,
    name: e.name,
    i: folder ? 'folder' : listIcon(kindOfFile(e.name)),
    ...(folder ? { folder: true } : {}),
    ...(own ? { own } : {}),
    ...(folder ? { go: e.path } : {}),
    entry: e,
    by: folder ? null : e.byBot ? { bot: e.byBot } : home && e.path.startsWith(home) ? 'you' : null,
    at: e.modifiedAt,
    when: folder ? '' : whenChanged(e.modifiedAt),
    size: folder ? (typeof e.items === 'number' ? itemsWord(e.items) : '') : sizeWord(e.size),
    ...(where ? { where: labelOf(w, folderOf(e.path)) } : {}),
    sees: folder ? [] : w.bots.filter((b) => b.access?.files !== 'none' && levelOf(grants, b.id, e.path) !== 'none').map((b) => b.id),
  };
}
export const keptRow = (e: LibraryEntry): Row => ({
  id: e.artifact.id,
  name: e.artifact.name,
  i: e.artifact.kind === 'app' ? 'apps' : listIcon(kindOfFile(e.artifact.name, e.artifact.mediaType)),
  kept: e,
  by: e.artifact.author === 'person' ? 'you' : { bot: e.botId },
  at: e.artifact.createdAt,
  when: whenChanged(e.artifact.createdAt),
  size: sizeWord(e.artifact.bytes),
  sees: [e.botId],
});
const tableRow = (t: TableSummary): Row => ({
  id: t.id,
  name: t.name,
  i: 'table',
  table: t,
  by: t.createdBy === 'person' ? 'you' : null,
  at: t.updatedAt,
  when: whenChanged(t.updatedAt),
  size: `${t.rowCount.toLocaleString()} ${t.rowCount === 1 ? 'row' : 'rows'}`,
  sees: t.access.map((a) => a.botId),
});
const placeRow = (w: World, go: Place, size = ''): Row => ({ id: go, name: labelOf(w, go), i: 'folder', folder: true, ...(iconOf(w, go) && go !== AGENTS ? { own: iconOf(w, go)! } : {}), ...(agentAt(go) ? { bot: agentAt(go)! } : {}), go, by: null, at: null, when: '', size, sees: [] });
const folderEntry = (path: string, name: string): FileEntry => ({ name, path, kind: 'folder', size: null, modifiedAt: null, hidden: false });

/** Everything agents may open without asking, and what they still ask about inside it. */
export function useGrants(): FolderGrant[] {
  const actions = useActions();
  const [grants, setGrants] = useState<FolderGrant[]>([]);
  useEffect(() => {
    let live = true;
    const load = (): void =>
      void actions.transport.request('folders.list', { blocks: true }).then(
        (l) => live && setGrants(l),
        () => undefined,
      );
    load();
    const off = actions.listen('folders.updated', load);
    return () => {
      live = false;
      off();
    };
  }, [actions]);
  return grants;
}

/** What is in a place now, read again whenever something here changes it. */
export function useRows(w: World | null, place: Place | null, o: { sort: Sort; q: string; hidden: boolean; kind: LibraryKind; trash: TrashItem[] | null; front: boolean }): { shown: Shown | null; again: () => void } {
  const actions = useActions();
  const state = useAppState();
  const grants = useGrants();
  const changed = useFilesChanged();
  const [shown, setShown] = useState<Shown | null>(null);
  const [more, setMore] = useState(0);
  const again = useCallback(() => setMore((n) => n + 1), []);
  const seq = useRef(0);
  const q = o.q.trim();

  useEffect(() => {
    if (!w || !place) return undefined;
    const mine = ++seq.current;
    const req = actions.transport.request.bind(actions.transport);
    const show = (rows: Row[], more: Partial<Shown> = {}): void => {
      if (mine === seq.current) setShown({ place, rows, locked: false, partial: false, problem: null, ...more });
    };
    const named = (rows: Row[]): Row[] => (q ? rows.filter((r) => r.name.toLowerCase().includes(q.toLowerCase())) : rows);
    const order = (rows: Row[]): Row[] => (o.sort === 'name' ? [...rows].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })) : [...rows].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')));
    const files = (l: readonly FileEntry[], where = false): Row[] => inHome(sorted(l.filter((e) => o.hidden || !e.hidden), o.sort)).map((e) => entryRow(w, e, grants, where));
    /* Home's own folders come in the design's order, unless they were asked for by name. */
    const inHome = (l: FileEntry[]): FileEntry[] => (place === homeOf(w) && o.sort !== 'name' && !q ? [...inTree(w, l.filter((e) => e.kind === 'folder')), ...l.filter((e) => e.kind === 'file')] : l);
    const load = async (): Promise<void> => {
      if (isPath(place)) {
        if (q) {
          const got = await req('files.find', { path: place, query: q });
          return show(files(got.entries, true), { partial: got.partial });
        }
        const got = await req('files.list', { path: place });
        return show(files(got.entries), { locked: got.locked === true, partial: got.truncated });
      }
      if (place === RECENTS) return show(named((await req('files.recent', {})).entries.map((e) => entryRow(w, e, grants, true))));
      if (place === SEEN) {
        const paths = [...new Set(grants.filter((g) => g.level !== 'none').map((g) => g.path))];
        const got = paths.length > 0 ? (await req('files.stat', { paths })).entries : [];
        return show(named(files(got.filter((e): e is FileEntry => e !== null).map((e) => ({ ...e, hidden: false })), true)));
      }
      if (place === TRASH)
        return show(
          named(
            (o.trash ?? []).map((t) => ({ id: t.id, name: t.name, i: t.kind === 'folder' ? 'folder' : listIcon(kindOfFile(t.name)), ...(t.kind === 'folder' ? { folder: true } : {}), trash: t, by: null, at: t.at, when: whenChanged(t.at), size: sizeWord(t.size), where: labelOf(w, folderOf(t.from)), sees: [] })),
          ),
        );
      if (place === APPS) return show(named(DESK_APPS.filter((a) => !/^viewer/.test(a.id)).map((a) => ({ id: a.id, name: a.name, i: 'apps', app: a.id, by: null, at: null, when: '', size: '', sees: [] }))), { locked: true });
      if (place === TOP) {
        const home = homeOf(w);
        const shared = pathOf(w, 'shared');
        const own = (await req('files.stat', { paths: [home, shared].filter((x): x is string => x !== null) })).entries;
        const count = (path: string | null): string => {
          const n = own.find((e) => e?.path === path)?.items;
          return typeof n === 'number' ? itemsWord(n) : '';
        };
        const computer = pathOf(w, 'computer');
        const folder = (path: string, name: string): Row => ({ ...placeRow(w, path, count(path)), entry: { ...folderEntry(path, name), items: own.find((e) => e?.path === path)?.items ?? null } });
        return show(
          named([
            ...(home ? [folder(home, 'Home')] : []),
            ...(shared ? [folder(shared, 'Shared')] : []),
            placeRow(w, AGENTS, itemsWord(w.bots.length)),
            placeRow(w, APPS, itemsWord(DESK_APPS.filter((a) => !/^viewer/.test(a.id)).length)),
            ...(o.hidden && computer ? [placeRow(w, computer)] : []),
          ]),
          { locked: true },
        );
      }
      if (place === AGENTS) {
        const made = await req('artifact.list', { kind: 'all', limit: 300 });
        return show(named(w.bots.map((b) => placeRow(w, agentPlace(b.id), itemsWord(made.filter((e) => e.botId === b.id).length)))), { locked: true });
      }
      const bot = agentAt(place);
      const kind = bot ? 'all' : o.kind;
      const [kept, tables] = await Promise.all([
        kind === 'tables' ? [] : req('artifact.list', { kind, limit: 300, ...(q ? { query: q } : {}), ...(bot ? { botId: bot } : {}) }),
        bot || (kind !== 'tables' && kind !== 'all') ? [] : req('table.list', {}),
      ]);
      return show(order([...kept.map(keptRow), ...named(tables.map(tableRow))]), { locked: true });
    };
    const start = setTimeout(
      () =>
        void load().catch((err: unknown) => {
          if (mine === seq.current) setShown({ place, rows: [], locked: false, partial: false, problem: err instanceof Error ? err.message : String(err) });
        }),
      q ? 180 : 0,
    );
    return () => clearTimeout(start);
    // Presence moves when a run ends, which is when there can be something new.
  }, [actions, w, place, q, o.sort, o.hidden, o.kind, o.trash, grants, changed, more, state.presence]);

  /* Other programs change folders too: look again when the window comes forward, and now and then while it is. */
  useEffect(() => {
    if (!o.front || !place) return undefined;
    again();
    if (!isPath(place) || q) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && again(), 5000);
    return () => clearInterval(t);
  }, [o.front, place, q, again]);
  useEffect(() => actions.listen('table.changed', again), [actions, again]);
  useEffect(() => actions.listen('artifact.created', again), [actions, again]);

  return { shown: shown?.place === place ? shown : null, again };
}

export const nameOfBot = (state: ReturnType<typeof useAppState>, id: string): string => botById(state, id)?.name ?? 'An agent';
