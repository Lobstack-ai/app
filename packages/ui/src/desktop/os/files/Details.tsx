import { away } from './Transfer.js';
import { Fragment, useEffect, useState } from 'react';
import type { FileVersion, FolderGrant } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { goSettings } from '../../shell/goSettings.js';
import { lettersOf } from '../../shell/Launch.js';
import { filesChanged, useFilesChanged } from '../../filesAt.js';
import { G, p } from '../../p.js';
import { Btn, Link } from '../../parts.js';
import { shownOf } from '../../openFile.js';
import { sizeWord, tilde, typeWord, whenChanged } from './look.js';
import { AGENTS, chainOf, driveOf, homeOf, isPath, labelOf, stays, TOP, TRASH, type World } from './places.js';
import { Preview } from './Preview.js';
import { nameOfBot, type Row } from './rows.js';
import { copyPath, levelOf, LEVEL_WORDS, NEXT, problem, setAccess } from './work.js';

/** When the last backup was made, in the design's words, or that there is none. */
export function useBackedUp(): string {
  const actions = useActions();
  const [said, setSaid] = useState('Not backed up');
  useEffect(() => {
    let live = true;
    actions.transport.request('backup.state', {}).then(
      (s) => {
        const last = s.list[0];
        if (live && last) setSaid(`${new Date(last.at).toDateString() === new Date().toDateString() ? 'Today' : new Date(last.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${new Date(last.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, to ${s.places.find((x) => x.id === last.place)?.name ?? 'your backup'}`);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions]);
  return said;
}

/** Who did it: an agent's face, or the person's two letters. */
export function Who({ bot, size = 22 }: { bot: string | null; size?: number }): JSX.Element {
  const state = useAppState();
  if (bot) return <BotSigil id={bot} name={nameOfBot(state, bot)} size={size} />;
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const me = account?.name || account?.email || state.workspace?.name || 'You';
  return (
    <span className={p('me-av')} style={{ width: size, height: size, fontSize: size < 24 ? 9 : 11 }} aria-hidden="true">
      {lettersOf(me)}
    </span>
  );
}

/** A path that breaks at its slashes, not in the middle of a name. */
export const PathWords = ({ path }: { path: string }): JSX.Element => (
  <>
    {path.split(/(?<=[\\/])/).map((s, i) => (
      <Fragment key={i}>
        {i > 0 ? <wbr /> : null}
        {s}
      </Fragment>
    ))}
  </>
);

export function Versions({ path, seen }: { path: string; /** Its date, so a save is read again. */ seen: string | null }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const changed = useFilesChanged();
  const [list, setList] = useState<FileVersion[] | null>(null);
  useEffect(() => {
    let live = true;
    actions.transport.request('files.versions', { path }).then(
      (r) => live && setList(r.versions),
      () => live && setList(null),
    );
    return () => {
      live = false;
    };
  }, [actions, path, seen, changed]);
  if (!list) return null;
  const back = async (v: FileVersion): Promise<void> => {
    try {
      await actions.transport.request('files.restoreVersion', { path, id: v.id });
      filesChanged();
      actions.store.toast('info', 'Restored. The newer version is kept too');
    } catch (err) {
      problem(actions, err);
    }
  };
  return (
    <div>
      <div className={p('sm muted row g4')} style={{ marginBottom: 2 }}>
        <G i="hist" s={12} />
        Versions
      </div>
      {list.slice(0, 12).map((v, i) => (
        <div key={v.id} className={p('fh')}>
          <Who bot={v.botId} />
          <span className={p('two grow')}>
            <span>{v.what}</span>
            <small>
              {v.botId ? nameOfBot(state, v.botId) : 'You'} · {whenChanged(v.at)}
            </small>
          </span>
          {i === 0 ? <small className={p('muted')}>Now</small> : v.kept ? <Link onClick={() => void back(v)}>Restore</Link> : null}
        </div>
      ))}
    </div>
  );
}

/** The agents, and what each may do with this without asking. Pressing one changes it. */
export function Access({ path, folder, grants }: { path: string; folder: boolean; grants: readonly FolderGrant[] }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const bots = state.bots.filter((b) => !b.archived);
  if (bots.length === 0) return null;
  return (
    <div>
      <div className={p('sm muted')} style={{ marginBottom: 4 }}>
        {folder ? 'Agents who can use this folder · click to change' : 'Agents who can see it · click to change'}
      </div>
      {bots.map((b) => {
        const off = b.access?.files === 'none';
        const said = off ? 'none' : levelOf(grants, b.id, path);
        const level = b.access?.files === 'read' && said === 'save' ? 'read' : said;
        /* Some of what is in it, when it isn't all or nothing. */
        const some = folder && !off && level === 'none' && grants.some((g) => g.botId === b.id && g.level !== 'none' && g.path.startsWith(path));
        return (
          <button
            key={b.id}
            type="button"
            className={p('facc')}
            title={off ? `${b.name} can’t use files on this computer at all. That is on its page` : level === 'none' ? `${b.name} has to ask you each time` : undefined}
            onClick={() => (off ? actions.setView({ kind: 'agent', botId: b.id }) : void setAccess(actions, b, path, b.access?.files === 'read' && level === 'read' ? 'none' : NEXT[level], folder))}
          >
            <BotSigil id={b.id} name={b.name} size={22} />
            <span className={p('grow')} style={{ textAlign: 'left' }}>
              {b.name}
            </span>
            <span className={p('sm')} style={{ color: level === 'none' && !some ? 'var(--t3)' : 'var(--t2)' }}>
              {some ? 'Some Files' : LEVEL_WORDS[level]}
            </span>
          </button>
        );
      })}
      {folder ? (
        <small className={p('muted')} style={{ display: 'block', marginTop: 6 }}>
          Applies to everything inside, and to new files saved here
        </small>
      ) : null}
    </div>
  );
}

export interface DetailsDo {
  open: () => void;
  moveTo: () => void;
  trash: () => void;
  putBack: () => void;
  saveCopy: () => void;
}

export function Details({ row, place, world: w, grants, locked, over, does }: { row: Row; place: string; world: World; grants: readonly FolderGrant[]; locked: boolean; /** The window is narrow: over the list. */ over: boolean; does: DetailsDo }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const backedUp = useBackedUp();
  const e = row.entry;
  const t = row.trash;
  const k = row.kept;
  const folder = row.go !== undefined || t?.kind === 'folder';
  const fixed = !e || locked || stays(w, e.path);
  const at = t ? TRASH : e ? (chainOf(w, e.path).at(-2) ?? place) : place;
  const steps = (row.go === AGENTS || !isPath(at) ? chainOf(w, at) : chainOf(w, at)).map((x) => labelOf(w, x)).join(' › ');
  const path = e?.path ?? (row.go && isPath(row.go) ? row.go : null);
  const drive = path ? driveOf(w, path) : null;
  const facts: [string, JSX.Element | string][] = [
    ['Where', steps],
    ...(t ? [['Was in', <PathWords key="w" path={tilde(t.from.slice(0, Math.max(1, t.from.length - t.name.length - 1)), homeOf(w))} />] as [string, JSX.Element]] : []),
    ...(path
      ? [
          [
            'Path',
            <button key="p" type="button" className={p('fpath')} title="Copy" onClick={() => void copyPath(actions, path)}>
              <PathWords path={tilde(path, homeOf(w))} />
            </button>,
          ] as [string, JSX.Element],
        ]
      : []),
    ...(k
      ? [
          [
            'Conversation',
            <Link key="c" onClick={() => void actions.openThread(k.threadId)}>
              {k.threadTitle || 'Untitled conversation'}
            </Link>,
          ] as [string, JSX.Element],
        ]
      : []),
    ['Kept', drive ? `On ${drive.name}` : 'On this computer'],
    [
      'Backed up',
      row.app || (locked && isPath(place)) ? (
        'Not needed. Updates can put it back'
      ) : backedUp === 'Not backed up' ? (
        <Link key="b" onClick={() => goSettings(actions, 'backup')}>
          Not backed up
        </Link>
      ) : (
        backedUp
      ),
    ],
  ];
  const type = folder ? 'Folder' : row.app ? 'App' : row.table ? 'Table' : k?.artifact.kind === 'app' ? 'Small app' : typeWord(row.name);
  return (
    <aside className={p('fprev', over && 'over')} aria-label={row.name}>
      {!folder && (e || k || row.trash) && k?.artifact.kind !== 'app' ? (
        <Preview file={row.trash ? { path: row.trash.from, name: row.name, size: row.trash.size, modifiedAt: row.trash.at, trash: row.trash.id } : e ? { path: e.path, name: e.name, size: e.size, modifiedAt: e.modifiedAt } : (shownOf(k!.artifact) as never)} />
      ) : (
        <div className={p('fthumb')}>{row.bot ? <BotSigil id={row.bot} name={row.name} size={64} /> : <G i={row.own ?? row.i} s={64} w={1.2} {...(row.folder && !row.own ? {} : { c: 'var(--t2)' })} />}</div>
      )}
      <div>
        <b style={{ fontSize: 15 }}>{row.name}</b>
        <div className={p('muted sm')} style={{ marginTop: 2 }}>
          {[type, t ? sizeWord(t.size) : row.size].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className={p('row g8')}>
        <Btn kind="white" onClick={t ? does.putBack : does.open}>
          {t ? 'Put Back' : 'Open'}
        </Btn>
        {t ? null : fixed ? (
          k || e?.kind === 'file' ? <Btn onClick={does.saveCopy}>{away() ? 'Download' : 'Save a Copy…'}</Btn> : null
        ) : (
          <>
            <Btn onClick={does.moveTo}>Move To…</Btn>
            <Btn kind="icon" aria-label={away() ? 'Download' : 'Save a Copy'} title={away() ? 'Download' : 'Save a Copy'} onClick={does.saveCopy}>
              <G i="dl" s={15} />
            </Btn>
            <Btn kind="icon" aria-label="Move to Trash" title="Move to Trash" onClick={does.trash}>
              <G i="trash" s={15} />
            </Btn>
          </>
        )}
      </div>
      <div className={p('fmeta')}>
        {facts.map(([a, b]) => (
          <div key={a} className={p('frow')}>
            <span className={p('muted')}>{a}</span>
            <span>{b}</span>
          </div>
        ))}
      </div>
      {locked && e && isPath(place) ? (
        <div className={p('fro')}>
          <G i="lock" s={14} />
          <span>Part of the computer itself</span>
        </div>
      ) : null}
      {e && (!locked || row.go !== undefined && place === TOP) ? <Access path={e.path} folder={folder} grants={grants} /> : null}
      {e && !folder && !locked ? <Versions path={e.path} seen={e.modifiedAt} /> : null}
      {k && k.versions.length > 0 ? (
        <div>
          <div className={p('sm muted row g4')} style={{ marginBottom: 2 }}>
            <G i="hist" s={12} />
            Versions
          </div>
          {[k.artifact, ...k.versions].slice(0, 12).map((v, i, all) => (
            <div key={v.id} className={p('fh')}>
              <Who bot={v.author === 'person' ? null : k.botId} />
              <span className={p('two grow')}>
                <span>Version {v.version ?? all.length - i}</span>
                <small>
                  {v.author === 'person' ? 'You' : nameOfBot(state, k.botId)} · {whenChanged(v.createdAt)}
                </small>
              </span>
              {i === 0 ? (
                <small className={p('muted')}>Now</small>
              ) : (
                <Link
                  onClick={() =>
                    void actions.transport.request('artifact.restore', { artifactId: v.id }).then(
                      () => {
                        filesChanged();
                        actions.store.toast('info', 'Restored. The newer version is kept too');
                      },
                      (err: unknown) => problem(actions, err),
                    )
                  }
                >
                  Restore
                </Link>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </aside>
  );
}
