import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CodeProject } from '@harness/core';
import { useActions } from '../../state/app.js';
import { G, p } from '../p.js';
import { Btn, Pick, Toggle } from '../parts.js';
import { setLook, useLook, type Look } from './look.js';
import { DOWN, GIT } from './parts.js';
import type { CodeSession } from './session.js';

/** The Welcome page, the window's own menus, and Customize. */

/* ---------------------------- menus that drop from their button ---------------------------- */

export type Item = { label: string; note?: string; icon?: ReactNode; run?: () => void } | null;
export interface MenuAt {
  /** Which button, so pressing it again closes. */
  id: string;
  rows: Item[];
  place: React.CSSProperties;
  up: boolean;
}
/** Where a menu goes: under its button, or over it from the bars at the bottom and the side. */
export function menuFrom(id: string, e: { currentTarget: Element }, root: Element, rows: Item[]): MenuAt {
  const r = e.currentTarget.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const up = e.currentTarget.closest(`.${p('vstat')}, .${p('iact')}`) !== null;
  const left = Math.max(6, r.left - box.left - 4);
  return {
    id,
    rows,
    up,
    place: up
      ? { left: Math.min(left, box.width - 250), bottom: box.bottom - r.top + 6, transformOrigin: 'bottom left' }
      : id === 'more' || id === 'run'
        ? { right: Math.max(6, box.right - r.right - 4), top: r.bottom - box.top + 4, transformOrigin: 'top right' }
        : { left, top: r.bottom - box.top + 4 },
  };
}
export function Menu({ menu, onClose }: { menu: MenuAt; onClose: () => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      if (was?.isConnected && document.activeElement === document.body) was.focus();
    };
  }, []);
  return (
    <>
      <div className={p('vm-scrim')} onMouseDown={onClose} />
      <div
        ref={box}
        className={p('vmenu', menu.up && 'up')}
        role="menu"
        style={menu.place}
        onKeyDown={(e) => {
          const all = [...box.current!.querySelectorAll<HTMLButtonElement>('button')];
          const k = all.indexOf(document.activeElement as HTMLButtonElement);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') all[(k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
          else if (e.key === 'Escape' || e.key === 'Tab') onClose();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {menu.rows.map((x, i) =>
          x === null ? (
            <hr key={i} />
          ) : x.run ? (
            <button
              key={i}
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                x.run!();
              }}
            >
              {x.icon}
              <span className={p('grow')}>{x.label}</span>
              <small className={p('muted')}>{x.note ?? ''}</small>
            </button>
          ) : (
            <div key={i} className={p('vm-info')}>
              <span className={p('grow')}>{x.label}</span>
              <small className={p('muted')}>{x.note ?? ''}</small>
            </div>
          ),
        )}
      </div>
    </>
  );
}

/* ---------------------------- Customize ---------------------------- */

export function Customize({ onClose, onKeys }: { onClose: () => void; onKeys: (k: string) => void }): JSX.Element {
  const look = useLook();
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const seg = <K extends keyof Look>(k: K, label: string, options: ReadonlyArray<readonly [Look[K], string]>): JSX.Element => (
    <div className={p('crow')}>
      <span className={p('grow')}>{label}</span>
      <div className={p('seg cz-seg')} role="group" aria-label={label}>
        {options.map(([v, name]) => (
          <button key={String(v)} type="button" className={p(look[k] === v && 'on')} aria-pressed={look[k] === v} onClick={() => setLook({ [k]: v })}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
  const flip = (k: 'dense' | 'mini' | 'crumbs', label: string): JSX.Element => (
    <div className={p('crow')}>
      <span className={p('grow')}>{label}</span>
      <Toggle on={look[k]} label={label} onChange={(on) => setLook({ [k]: on })} />
    </div>
  );
  return (
    <>
      <div className={p('st-scrim')} onMouseDown={onClose} />
      <div
        ref={box}
        tabIndex={-1}
        className={p('cz-sheet')}
        role="dialog"
        aria-label="Customize Lobstack Code"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className={p('row g8')}>
          <b className={p('grow')}>Customize Lobstack Code</b>
          <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
            <G i="x" s={14} />
          </Btn>
        </div>
        <small className={p('muted')}>Theme</small>
        <div className={p('cz-themes')}>
          {(
            [
              ['lobstack', 'Lobstack', p('cz-th th-lobstack')],
              ['midnight', 'Midnight', p('cz-th th-midnight')],
              ['paper', 'Paper', p('cz-th th-paper')],
              ['contrast', 'High Contrast', p('cz-th th-contrast')],
            ] as const
          ).map(([v, name, c]) => (
            <button key={v} type="button" className={`${c} ${p(look.theme === v && 'on')}`} aria-pressed={look.theme === v} onClick={() => setLook({ theme: v })}>
              <span className={p('cz-prev')}>
                <i />
                <i />
                <i />
              </span>
              <small>{name}</small>
            </button>
          ))}
        </div>
        <small className={p('muted')}>Editor</small>
        <div className={p('crow')}>
          <span className={p('grow')}>Font size</span>
          <input type="range" min={11} max={18} value={look.fs} aria-label="Font size" style={{ '--p': `${((look.fs - 11) / 7) * 100}%` } as React.CSSProperties} onChange={(e) => setLook({ fs: Number(e.target.value) })} />
          <span className={p('num muted')} style={{ width: 34, textAlign: 'right' }}>
            {look.fs} px
          </span>
        </div>
        <small className={p('muted')}>Layout</small>
        {seg('agentPos', 'Chat', [['left', 'Left'], ['right', 'Right'], ['hidden', 'Hidden']])}
        {seg('sidePos', 'Side bar', [['left', 'Left'], ['right', 'Right']])}
        <button type="button" className={p('btn ghost cz-more')} aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Fewer Options' : 'More Options'}
          <G d={more ? 'M6 15l6-6 6 6' : DOWN} s={14} />
        </button>
        {more ? (
          <>
            <div className={p('crow')}>
              <span className={p('grow')}>Shortcuts</span>
              <Pick label="Shortcuts" value="Lobstack" options={(['Lobstack', 'VS Code', 'Vim', 'Emacs'] as const).map((k) => [k, k] as const)} onPick={onKeys} />
            </div>
            {seg('tab', 'Tab size', [[2, '2'], [4, '4']])}
            {seg('act', 'Activity bar', [['side', 'Side'], ['hidden', 'Hidden']])}
            {flip('dense', 'Compact lines')}
            {flip('mini', 'Minimap')}
            {flip('crumbs', 'Breadcrumbs')}
          </>
        ) : null}
        <small className={p('muted')}>Saved for you on this computer</small>
      </div>
    </>
  );
}

/* ---------------------------- Welcome ---------------------------- */

export interface WelcomeDoes {
  onNew: () => void;
  onOpen: () => void;
  onBrowse: () => void;
  onClone: () => void;
  onChat: () => void;
  onProject: (repoId: string) => void;
  onDebug: () => void;
}
export function Welcome({ session: s, cmd, does }: { session: CodeSession; cmd: (k: string) => string; does: WelcomeDoes }): JSX.Element {
  const look = useLook();
  const actions = useActions();
  const [recent, setRecent] = useState<CodeProject[]>([]);
  useEffect(() => void actions.transport.request('code.projects', {}).then((r) => setRecent(r.projects.filter((x) => !x.problem)), () => undefined), [actions, s]);
  const start: Array<[string, string, () => void]> = [
    ['New Astac File…', 'M12 5v14M5 12h14', does.onNew],
    ['Open Folder…', 'M4 4h6l2 2h8v13H4z', does.onOpen],
    ['Open a Folder From Your Computer…', 'M12 16V4M7 9l5-5 5 5M5 20h14', does.onBrowse],
    ['Clone Git Repository…', GIT.branch, does.onClone],
    ['Open Chat', 'M4 5h16v11H8l-4 4z', does.onChat],
  ];
  const walks: Array<[string, string, string, () => void]> = [
    ['Write your first agent', 'Ten lines of Astac, checked as you type', 'M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4z', does.onNew],
    ['Work with Claude Code, Codex or Copilot', 'Pick the agent and the model in Chat', 'M4 5h16v11H8l-4 4z', does.onChat],
    ['Step through an agent', 'Line by line, with every value, up to where it needs your yes', 'M8 5v14l11-7z', does.onDebug],
  ];
  return (
    <div className={p('vwel')}>
      <div className={p('vwel-in')}>
        <div className={p('vwel-h')}>
          <span className={p('vwel-mark')} />
          <span>
            <b>Lobstack Code</b>
            <small className={p('muted')}>Write agents in Astac, and any other code, with an{'\u00a0'}agent{'\u00a0'}beside{'\u00a0'}you</small>
          </span>
        </div>
        <div className={p('vwel-cols')}>
          <div>
            <div className={p('vwel-t')}>Start</div>
            {start.map(([label, d, run]) => (
              <button key={label} type="button" className={p('vwel-a')} onClick={run}>
                <G d={d} s={15} />
                <span>{label}</span>
              </button>
            ))}
            <div className={p('vwel-t')} style={{ marginTop: 22 }}>
              Recent
            </div>
            {recent.length ? (
              [...recent].sort((x, y) => Number(y.repoId === s.place?.repoId) - Number(x.repoId === s.place?.repoId)).slice(0, 5).map((x) => (
                <button key={x.repoId} type="button" className={p('vwel-r')} onClick={() => does.onProject(x.repoId)}>
                  <span>{x.name}</span>
                  <small className={p('muted')}>{x.path}</small>
                </button>
              ))
            ) : (
              <small className={p('muted')} style={{ display: 'block', lineHeight: '19px' }}>
                Projects you open show up here
              </small>
            )}
          </div>
          <div>
            <div className={p('vwel-t')}>Walkthroughs</div>
            {walks.map(([t, note, d, run]) => (
              <button key={t} type="button" className={p('vwel-w')} onClick={run}>
                <span className={p('vwel-wi')}>
                  <G d={d} s={16} />
                </span>
                <span className={p('two')}>
                  <b>{t}</b>
                  <small className={p('muted')}>{note}</small>
                </span>
              </button>
            ))}
            <div className={p('vwel-keys')}>
              {[
                ['Show All Commands', cmd('Shift P')],
                ['Go to File', cmd('P')],
                ['Open Chat', cmd('Alt I')],
                ['Toggle Terminal', 'Ctrl `'],
              ].map(([label, keys]) => (
                <div key={label}>
                  <span>{label}</span>
                  {keys!.split(' ').map((k) => (
                    <span key={k} className={p('key')}>
                      {k}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <label className={p('vwel-chk')}>
          <input type="checkbox" checked={look.welcome} onChange={(e) => setLook({ welcome: e.target.checked })} /> Show welcome page on startup
        </label>
      </div>
    </div>
  );
}
