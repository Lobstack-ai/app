import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MAX_SPACE_NAME, overSpaceBudget, paymentOnCard, SPACE_BUDGETS, type Approval, type Id, type SpaceChange, type SpaceHush, type SpaceView } from '@harness/core';
import { useActions, useAppearance, useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { openUrl } from '../../lib/openUrl.js';
import { deskApp } from '../apps.js';
import { AppIcon, G, p } from '../p.js';
import { Btn, Link, Pick, Pop, stage, Toggle, type MenuRow } from '../parts.js';
import { dollars, isMain, putSpaces, quietWall, saveSpace, spaceOf, spacesNow, useHere, useSpaces } from '../spaces.js';
import { useOwnWall, WALLS, type Wall } from '../wallpaper.js';
import { wallPicture, WallThumb } from '../Wall.js';
import { frameOf, type Area, type Desk } from '../windows.js';
import { cloudSays, useCloud } from './cloud.js';
import type { PlaceAsk } from './DeletePlace.js';

/** Workspaces: the menu in the bar, one's small picture, and the sheet that makes or changes one. */

/* ---------------- small pieces ---------------- */

const windows = (n: number): string => (n === 0 ? 'No windows' : n === 1 ? '1 window' : `${n} windows`);
export const windowsIn = (desk: Desk, s: { id: string }): string => windows(desk.wins.filter((w) => w.space === s.id).length);
const approvals = (n: number): string => `${n} ${n === 1 ? 'approval' : 'approvals'}`;

/** How many yeses each workspace is waiting for. */
export function useWaiting(): (s: { id: string }) => number {
  const { pendingApprovals } = useAppState();
  useSpaces();
  return (s) => pendingApprovals.filter((a) => spaceOf(a.threadId, a.botId).id === s.id).length;
}
export function Amber({ n }: { n: number }): JSX.Element | null {
  return n > 0 ? (
    <span className={p('ws-w num')}>
      <i />
      {approvals(n)}
    </span>
  ) : null;
}

/** A small picture of a workspace: its wallpaper, and where each window is. */
export function Mini({ desk, space, area, width }: { desk: Desk; space: SpaceView; area: Area; width: number }): JSX.Element {
  const light = useAppearance().effective === 'light';
  const own = useOwnWall();
  const k = width / area.w;
  const mine = space.wall === 'own' && own;
  return (
    <span className={`${p('ws-m wthumb')} ${mine ? p('wt-graphite') : p(`wt-${space.wall}`)}`} style={{ width, height: Math.round((area.h + 32) * k), ...(mine ? { background: `center / cover url("${own}")` } : {}) }}>
      {mine ? null : wallPicture(space.wall, light)}
      {desk.wins
        .filter((w) => w.space === space.id && !w.min)
        .sort((a, b) => a.z - b.z)
        .map((w) => {
          const f = frameOf(w, area);
          const s = Math.round(Math.max(10, Math.min(24, Math.min(f.w * k, f.h * k) * 0.36)));
          return (
            <i key={w.app} style={{ left: f.x * k, top: (f.y + 32) * k, width: f.w * k, height: f.h * k }}>
              <AppIcon src={deskApp(w.app).icon} size={s} />
            </i>
          );
        })}
    </span>
  );
}

const left: CSSProperties = { textAlign: 'left' };
const Name = ({ children }: { children: ReactNode }): JSX.Element => (
  <b style={{ fontWeight: 500 }} className={p('clip')}>
    {children}
  </b>
);

/* ---------------- the menu in the bar ---------------- */

export function WorkspacesMenu({ desk, area, onGo, onEdit, onShut, onDelete, onNew, onOverview, onDeploy, onJoin, onClose }: { desk: Desk; area: Area; onGo: (id: Id) => void; onEdit: (id: Id) => void; onShut: (id: Id) => void; onDelete: (ask: PlaceAsk) => void; onNew: () => void; onOverview: () => void; onDeploy: () => void; onJoin: () => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { spaces } = useSpaces();
  const now = useHere();
  const waits = useWaiting();
  const { view: cloud } = useCloud();
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const box = useRef<HTMLDivElement>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [more, setMore] = useState<{ x: number; y: number; rows: MenuRow[] } | null>(null);
  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest('[data-panel], #tbmenu')) onClose();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  const then = (run: () => void) => (): void => {
    onClose();
    run();
  };
  const bots = state.bots.filter((b) => !b.archived);
  const go = async (id: string, name: string): Promise<void> => {
    setOpening(name);
    const there = await actions.switchWorkspace(id);
    onClose();
    if (there) actions.store.toast('info', `You’re in ${name}. Its agents, files and receipts`);
  };
  if (opening) return createPortal(<Opening name={opening} />, stage());
  /* The dots at the end of a row, or a right-click on it. */
  const line = (key: string, name: string, rows: MenuRow[], row: ReactNode): JSX.Element => {
    const open = (at: { x: number; y: number }): void => {
      const s = stage().getBoundingClientRect();
      setMore({ x: at.x - s.left, y: at.y - s.top, rows });
    };
    return (
      <div
        key={key}
        className="env-line"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          open({ x: e.clientX, y: e.clientY });
        }}
      >
        {row}
        <button
          type="button"
          className="env-more"
          aria-label={`More for ${name}`}
          title="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            open({ x: r.right - 200, y: r.bottom + 4 });
          }}
        >
          <G d="M5 12h.01M12 12h.01M19 12h.01" s={16} w={3} />
        </button>
      </div>
    );
  };
  return (
    <div id="envmenu" ref={box} role="dialog" aria-label="Workspaces">
      <div className={p('sm muted ws-mh')}>Workspaces</div>
      {spaces.map((s, i) => {
        const on = s.id === now.id;
        const in_ = s.botIds ? bots.filter((b) => s.botIds!.includes(b.id)).slice(0, 4) : [];
        const rows: MenuRow[] = [
          { label: 'Edit…', run: then(() => onEdit(s.id)) },
          ...(isMain(s) ? [] : [{ label: 'Close', run: then(() => onShut(s.id)) }, null, { label: `Delete ${s.name}…`, run: then(() => onDelete({ space: s.id })) }]),
        ];
        return line(
          s.id,
          s.name,
          rows,
          <button type="button" className={p('envrow', on && 'on')} aria-current={on} onClick={then(() => onGo(s.id))}>
            <Mini desk={desk} space={s} area={area} width={52} />
            <span className={p('two grow')} style={left}>
              <Name>{s.name}</Name>
              <small>{windowsIn(desk, s)}</small>
            </span>
            {in_.length > 0 ? (
              <span className={p('ws-av')}>
                {in_.map((b) => (
                  <BotSigil key={b.id} id={b.id} name={b.name} size={18} />
                ))}
              </span>
            ) : null}
            <Amber n={waits(s)} />
            <span className={p('mk')}>{on ? <G i="check" s={16} /> : `Ctrl Alt ${i + 1}`}</span>
          </button>,
        );
      })}
      <button type="button" className={p('envrow')} onClick={then(onNew)}>
        <G i="plus" s={18} />
        <span className={p('grow')} style={left}>
          New Workspace
        </span>
      </button>
      <button type="button" className={p('envrow')} onClick={then(onOverview)}>
        <G i="apps" s={18} />
        <span className={p('grow')} style={left}>
          Overview
        </span>
        <span className={p('mk')}>F3</span>
      </button>
      <div className={p('sep')} />
      <div className={p('sm muted ws-mh')} style={{ padding: '6px 10px 8px' }}>
        Computers
      </div>
      {state.workspaces.map((w) => {
        const on = w.id === state.activeWorkspaceId;
        const n = on ? bots.length : w.bots;
        const wait = on ? pending : w.pendingApprovals;
        const name = w.name.trim() || (state.inCloud ? 'Cloud computer' : 'This computer');
        const only = state.workspaces.length <= 1;
        const rows: MenuRow[] = [{ label: `Delete ${name}…`, ...(only ? { note: 'It’s the only one', disabled: true } : w.problem ? { note: 'It can’t be opened', disabled: true } : {}), run: then(() => onDelete({ computer: w.id })) }];
        return line(
          w.id,
          name,
          rows,
          <button type="button" className={p('envrow', on && 'on')} aria-current={on} disabled={Boolean(w.problem)} title={w.problem} onClick={() => (on ? onClose() : void go(w.id, name))}>
            <span className={p('sico')}>
              <G i={state.inCloud ? 'cloud' : w.shared ? 'users' : 'desk'} s={18} />
            </span>
            <span className={p('two grow')} style={left}>
              <Name>{name}</Name>
              <small>
                {w.problem ? 'Can’t be opened' : `${w.shared ? `Shared with ${w.shared.team}` : state.inCloud ? 'Lobstack Cloud' : 'On this computer'} · ${n === 1 ? '1 agent' : `${n} agents`}`}
              </small>
            </span>
            {wait > 0 ? (
              <small style={{ color: 'var(--amber)' }}>
                <span className={p('pip')} style={{ background: 'currentColor', marginRight: 6 }} />
                {approvals(wait)}
              </small>
            ) : null}
            {on ? <G i="check" s={16} /> : <span style={{ width: 16 }} />}
          </button>,
        );
      })}
      {cloud?.computer && cloud.computer.address !== globalThis.location?.host ? (
        <button
          type="button"
          className={p('envrow')}
          onClick={then(() => void openUrl(cloud.openUrl).catch(() => actions.store.toast('error', 'Your browser didn’t open. Go to lobstack.ai/cloud yourself')))}
        >
          <span className={p('sico')}>
            <G i="cloud" s={18} />
          </span>
          <span className={p('two grow')} style={left}>
            <Name>{cloud.computer.name}</Name>
            <small>Lobstack Cloud · {cloudSays(cloud.computer)}</small>
          </span>
          <G d="M8 16 17 7M9 7h8v8" s={16} />
        </button>
      ) : null}
      <div className={p('sep')} />
      <button type="button" className={p('envrow')} onClick={then(onDeploy)}>
        <G i="plus" s={18} />
        <span>Deploy a New Environment</span>
      </button>
      <button type="button" className={p('envrow')} onClick={then(onJoin)}>
        <G i="link" s={18} />
        <span>Join One with a Code</span>
      </button>
      <div className={p('sm muted')} style={{ padding: '8px 10px 4px', lineHeight: '17px' }}>
        Each one has its own agents, files and receipts. Approvals from all of them reach your phone
      </div>
      {more ? <Pop at={more} rows={more.rows} onClose={() => setMore(null)} /> : null}
    </div>
  );
}

export function Opening({ name }: { name: string }): JSX.Element {
  return (
    <div id="connect" role="status">
      <G i="desk" s={34} />
      <div style={{ marginTop: 16, fontSize: 15 }}>Opening {name}</div>
      <div className={p('muted sm')} style={{ marginTop: 4 }}>
        On this computer
      </div>
    </div>
  );
}

/* ---------------- new and edit: one sheet ---------------- */

const HUSH: Record<SpaceHush, readonly [string, string]> = {
  all: ['Anyone', 'Every agent’s question opens in the top bar'],
  here: ['Agents Here', 'Only this workspace’s agents open in the top bar. The rest wait in Approvals'],
  money: ['Money Only', 'Only payments and trades open. The rest wait in Approvals'],
  none: ['Nobody', 'Everything waits in Approvals. The number still counts up'],
};
export type SheetAsk = { edit: Id } | { fresh: Partial<Pick<SpaceView, 'name' | 'folder'>> };
type Draft = Required<SpaceChange> & { makeFolder: boolean };

const draftOf = (ask: SheetAsk): Draft => {
  const { spaces } = spacesNow();
  if ('edit' in ask) {
    const { name, wall, folder, botIds, budgetUsd, keep, hush } = spaces.find((s) => s.id === ask.edit)!;
    return { name, wall, folder, botIds, budgetUsd, keep, hush, makeFolder: false };
  }
  return { name: ask.fresh.name ?? '', wall: quietWall(spaces), folder: ask.fresh.folder ?? null, botIds: [], budgetUsd: 0, keep: false, hush: 'all', makeFolder: !ask.fresh.folder };
};

export function SpaceSheet({ ask, desk, area, onClose, onGo, onShut, onReopen, onDelete }: { ask: SheetAsk; desk: Desk; area: Area; onClose: () => void; onGo: (id: Id) => void; onShut: (id: Id) => void; onReopen: (id: Id) => void; onDelete: (ask: PlaceAsk) => void }): JSX.Element {
  const actions = useActions();
  const { bots: all } = useAppState();
  const { spaces, closed } = useSpaces();
  const id = 'edit' in ask ? ask.edit : null;
  const [x, setX] = useState<Draft>(() => draftOf(ask));
  const [busy, setBusy] = useState(false);
  const [folders, setFolders] = useState<ReadonlyArray<readonly [path: string, name: string]>>([]);
  const field = useRef<HTMLInputElement>(null);
  const main = id !== null && isMain({ id });
  const bots = all.filter((b) => !b.archived);
  const its = id ? spaces.find((s) => s.id === id) : undefined;
  const has = x.makeFolder || x.folder !== null;

  useEffect(() => {
    if (!id) field.current?.select();
    void actions.transport.request('files.places', {}).then(async ({ places }) => {
      const tops = places.filter((q) => !['home', 'computer', 'desktop'].includes(q.id));
      const inside = await Promise.all(tops.filter((q) => q.id === 'documents').map((q) => actions.transport.request('files.list', { path: q.path }).then((l) => l.entries.filter((e) => e.kind === 'folder' && !e.hidden).map((e) => [e.path, e.name] as const), () => [])));
      setFolders([...tops.map((q) => [q.path, q.name] as const), ...inside.flat()].slice(0, 40));
    }, () => undefined);
  }, [actions, id]);

  const fail = (err: unknown): void => actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  /* Changing one that is there takes at once, as a setting does. */
  const change = (to: Partial<Draft>): void => {
    const was = x;
    setX({ ...x, ...to });
    if (!id) return;
    void saveSpace(actions.transport, { id, ...to }).catch((err: unknown) => {
      setX(was);
      fail(err);
    });
  };
  const done = (): void => {
    onClose();
    const name = x.name.trim() || 'Untitled';
    if (id && name !== its?.name) void saveSpace(actions.transport, { id, name }).catch(fail);
  };
  const make = async (): Promise<void> => {
    if (!x.name.trim() || busy) return;
    setBusy(true);
    try {
      const { makeFolder, folder, ...rest } = x;
      const made = await saveSpace(actions.transport, { ...rest, name: x.name.trim(), ...(makeFolder ? { makeFolder } : { folder }) });
      onClose();
      onGo(made);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };
  const label = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  const choices = [
    ...(id ? [] : [['new', 'Make a New One'] as const]),
    ['', 'None'] as const,
    ...(x.folder && !folders.some(([f]) => f === x.folder) ? [[x.folder, label(x.folder)] as const] : []),
    ...folders,
  ];
  return createPortal(
    <div
      id="ws-sheet"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          (id ? done : onClose)();
        } else if (e.key === 'Enter' && e.target === field.current) {
          e.preventDefault();
          if (id) done();
          else void make();
        }
      }}
    >
      <div className={p('st-scrim')} onClick={id ? done : onClose} />
      <div className={p('st-sheet wl-sh ws-sh')} role="dialog" aria-modal="true" aria-label={id ? 'Edit workspace' : 'New workspace'}>
        <div className={p('row')}>
          <b className={p('grow wl-st')}>{id ? 'Edit Workspace' : 'New Workspace'}</b>
          <Btn kind="ghost icon" aria-label="Close" onClick={id ? done : onClose}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('ws-2')}>
          <label className={p('fld')}>
            Name
            <input id="ws-n" ref={field} autoFocus={!id} value={x.name} placeholder="A client, a project, a trip" maxLength={MAX_SPACE_NAME} autoComplete="off" onChange={(e) => setX({ ...x, name: e.target.value })} />
          </label>
          {main ? null : (
            <div className={p('fld')}>
              Folder
              <Pick label="Folder" value={x.makeFolder ? 'new' : (x.folder ?? '')} options={choices} onPick={(v) => change(v === 'new' ? { makeFolder: true, folder: null } : { makeFolder: false, folder: v || null, ...(v ? {} : { keep: false }) })} />
            </div>
          )}
        </div>
        {main ? (
          <p className={p('muted')}>This one holds everything that isn’t in another workspace, so every agent is here</p>
        ) : (
          <div className={p('fld')}>
            <span>Agents</span>
            <div className={p('ws-ags')}>
              {bots.map((b) => {
                const on = !x.botIds || x.botIds.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={p('ws-ag', on && 'on')}
                    aria-pressed={on}
                    onClick={() => {
                      const now = x.botIds ?? bots.map((q) => q.id);
                      change({ botIds: on ? now.filter((q) => q !== b.id) : [...now, b.id] });
                    }}
                  >
                    <BotSigil id={b.id} name={b.name} size={22} />
                    <span>{b.name}</span>
                    {on ? <G i="check" s={14} /> : null}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className={p('fld')}>
          <span>Wallpaper</span>
          <div className={p('ws-ws')}>
            {WALLS.map(([v, name]) => (
              <button key={v} type="button" className={p(x.wall === v && 'on')} aria-pressed={x.wall === v} aria-label={name} onClick={() => change({ wall: v })}>
                <WallThumb wall={v as Wall} />
              </button>
            ))}
          </div>
        </div>
        <div className={p('ws-opts')}>
          {main ? null : (
            <>
              <div className={p('ws-tg')}>
                <span className={p('two grow')}>
                  <span>Budget for this job</span>
                  <small className={p('muted')}>{x.budgetUsd ? `${its ? `${dollars(its.spentUsd)} used so far. ` : ''}Agents ask you before going over` : 'Only each agent’s own budget counts'}</small>
                </span>
                <Pick
                  label="Budget for this job"
                  value={String(x.budgetUsd)}
                  options={[...new Set([...SPACE_BUDGETS, x.budgetUsd])].sort((a, b) => a - b).map((v) => [String(v), v ? dollars(v, 0) : 'None'] as const)}
                  onPick={(v) => change({ budgetUsd: Number(v) })}
                />
              </div>
              <div className={p('ws-tg')}>
                <span className={p('two grow')}>
                  <span>Keep agents in this folder</span>
                  <small className={p('muted')}>{has ? 'While they work here, they can’t open your other files' : 'Pick a folder first'}</small>
                </span>
                <Toggle on={x.keep} label="Keep agents in this folder" onChange={(keep) => (has ? change({ keep }) : actions.store.toast('info', 'Pick a folder first'))} />
              </div>
            </>
          )}
          <div className={p('ws-tg')}>
            <span className={p('two grow')}>
              <span>Who may interrupt you here</span>
              <small className={p('muted')}>{HUSH[x.hush][1]}</small>
            </span>
            <Pick label="Who may interrupt you here" value={x.hush} options={(Object.keys(HUSH) as SpaceHush[]).filter((h) => !main || h !== 'here').map((h) => [h, HUSH[h][0]] as const)} onPick={(hush) => change({ hush })} />
          </div>
        </div>
        {main ? null : <small className={p('muted')}>A workspace never gives an agent more than its own page allows</small>}
        <div className={p('row g8 wl-ft')}>
          {id && !main ? (
            <Btn
              kind="ghost"
              onClick={() => {
                onClose();
                onShut(id);
              }}
            >
              Close Workspace
            </Btn>
          ) : null}
          {id && !main ? (
            <Btn
              kind="ghost"
              onClick={() => {
                onClose();
                onDelete({ space: id });
              }}
            >
              Delete…
            </Btn>
          ) : null}
          <span className={p('grow')} />
          {id ? (
            <Btn kind="white" onClick={done}>
              Done
            </Btn>
          ) : (
            <>
              <Btn kind="ghost" onClick={onClose}>
                Cancel
              </Btn>
              <Btn kind="white" disabled={!x.name.trim() || busy} onClick={() => void make()}>
                Create
              </Btn>
            </>
          )}
        </div>
        {!id && closed.length > 0 ? (
          <div className={p('ws-cl')}>
            <small className={p('muted')}>Closed</small>
            {closed.map((c) => (
              <div key={c.id} className={p('row g8')}>
                <Mini desk={desk} space={c} area={area} width={44} />
                <span className={p('grow clip')}>{c.name}</span>
                <Btn
                  kind="ghost"
                  onClick={() => {
                    onClose();
                    onDelete({ space: c.id });
                  }}
                >
                  Delete…
                </Btn>
                <Btn
                  onClick={() => {
                    onClose();
                    onReopen(c.id);
                  }}
                >
                  Reopen
                </Btn>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>,
    stage(),
  );
}

/** Close one, with a way back. Its windows stay in the desk, so opening it again finds them. */
export async function shutSpace(actions: ReturnType<typeof useActions>, id: Id): Promise<void> {
  const it = spacesNow().spaces.find((s) => s.id === id);
  if (!it) return;
  try {
    putSpaces(await actions.transport.request('space.close', { id }));
    actions.store.toast('info', `${it.name} closed. Its files, agents and receipts stay`, { label: 'Undo', run: () => void openSpaceAgain(actions, id) });
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}
export async function openSpaceAgain(actions: ReturnType<typeof useActions>, id: Id): Promise<boolean> {
  try {
    putSpaces(await actions.transport.request('space.reopen', { id }));
    return true;
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** What a card says about where its work is: the workspace, unless the person is in it, and what is left for it. */
export function SpaceTag({ threadId, botId }: { threadId: Id | null; botId: Id }): JSX.Element | null {
  useSpaces();
  const now = useHere();
  const s = spaceOf(threadId, botId);
  return s.id === now.id ? null : <span className={p('ws-tag clip')}>{s.name}</span>;
}
/** What a yes would do to the workspace's budget. */
export function SpaceOver({ approval: a }: { approval: Approval }): JSX.Element | null {
  useSpaces();
  const s = spaceOf(a.threadId, a.botId);
  const pays = paymentOnCard(a);
  const words = pays ? overSpaceBudget(s, pays.amountUsd) : null;
  return words ? (
    <div className={p('apr-n')} role="status">
      <span>{words}</span>
      <Link onClick={() => void globalThis.dispatchEvent(new CustomEvent('lobstack:space', { detail: { edit: s.id } }))}>Change Budget</Link>
    </div>
  ) : null;
}
export function SpaceLeft({ threadId, botId }: { threadId: Id | null; botId: Id }): JSX.Element | null {
  useSpaces();
  const s = spaceOf(threadId, botId);
  return s.budgetUsd > 0 ? (
    <div className={p('frow')}>
      <span className={p('muted')}>Left for {s.name}</span>
      <span className={p('num')}>
        {dollars(Math.max(0, s.budgetUsd - s.spentUsd))} of {dollars(s.budgetUsd, 0)}
      </span>
    </div>
  ) : null;
}
