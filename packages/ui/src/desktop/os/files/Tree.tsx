import { useEffect, useState } from 'react';
import type { FileEntry } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { useFilesChanged } from '../../filesAt.js';
import { G, p } from '../../p.js';
import { sizeWord } from './look.js';
import { agentAt, agentPlace, AGENTS, APPS, homeOf, iconOf, inTree, isPath, labelOf, pathOf, TOP, type Place, type World } from './places.js';

export interface TreeDoes {
  world: World;
  /** Where the window is. */
  at: Place | null;
  open: ReadonlySet<Place>;
  /** System is in the tree only when System Files is on. */
  system: boolean;
  toggle: (p: Place) => void;
  go: (p: Place) => void;
  menu: (p: Place, e: React.MouseEvent) => void;
  drop: (p: Place) => object;
  hold: (p: Place, name: string) => object;
}

/** One place in the side list, and the places in it once it is opened. */
export function Branch({ place, depth, does, bare = false }: { place: Place; depth: number; does: TreeDoes; /** Known to have no folders in it, before it is opened. */ bare?: boolean }): JSX.Element {
  const { world: w, at } = does;
  const actions = useActions();
  const changed = useFilesChanged();
  const open = does.open.has(place);
  const on = at === place;
  const path = isPath(place) ? place : null;
  const system = path !== null && path === pathOf(w, 'computer');
  const [folders, setFolders] = useState<FileEntry[] | null>(null);
  useEffect(() => {
    if (!open || !path) return undefined;
    let live = true;
    actions.transport.request('files.list', { path }).then(
      (l) => live && setFolders(l.entries.filter((e) => e.kind === 'folder' && !e.hidden).slice(0, 120)),
      () => live && setFolders([]),
    );
    return () => {
      live = false;
    };
  }, [actions, open, path, changed]);

  const home = homeOf(w);
  const shared = pathOf(w, 'shared');
  const computer = pathOf(w, 'computer');
  const kids: Place[] | null =
    place === TOP ? [home, shared, AGENTS, APPS, does.system ? computer : null].filter((x): x is string => x !== null)
    : place === AGENTS ? w.bots.map((b) => agentPlace(b.id))
    : path ? (folders ? inTree(w, folders).map((e) => e.path) : null)
    : [];
  const none = kids === null ? bare : kids.length === 0;
  const name = labelOf(w, place);
  const icon = iconOf(w, place);
  const bot = agentAt(place);
  const drive = w.drives.find((d) => d.path === place);
  return (
    <>
      <div className={p('ftr', on && 'on', system && 'dim')} style={{ paddingLeft: 4 + depth * 14 }}>
        <button type="button" className={p('ftw')} aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`} aria-expanded={none ? undefined : open} disabled={none} onClick={() => does.toggle(place)}>
          {none ? null : <G i={open ? 'chevd2' : 'chevr'} s={12} />}
        </button>
        <button type="button" className={p('ftn')} {...(path ? { title: path } : {})} aria-current={on ? 'page' : undefined} onClick={() => does.go(place)} onContextMenu={(e) => does.menu(place, e)} {...does.drop(place)} {...does.hold(place, name)}>
          {bot ? null : <G i={place === AGENTS ? 'folder' : (icon ?? 'folder')} s={16} {...(icon && place !== AGENTS ? { c: 'var(--t2)' } : {})} />}
          <span className={p('clip grow')}>{name}</span>
          {bot ? <BotSigil id={bot} name={name} size={16} /> : system ? <G i="lock" s={11} c="var(--t3)" /> : drive?.free != null ? <small className={p('muted')}>{sizeWord(drive.free)}</small> : null}
        </button>
      </div>
      {open && depth < 14 ? (kids ?? []).map((k) => <Branch key={k} place={k} depth={depth + 1} does={does} bare={folders?.find((e) => e.path === k)?.holds === false} />) : null}
    </>
  );
}
