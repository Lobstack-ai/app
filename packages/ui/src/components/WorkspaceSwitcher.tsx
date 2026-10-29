import { useEffect, useRef, useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { ArrowOut, ChevronDown, Page, Pencil, Plus } from './Icon.js';
import { SharedWithYou } from '../views/SharedSection.js';
import { focusFirstItem, onMenuKeyDown } from './Menu.js';
import { Tooltip } from './Tooltip.js';
import './rail.css';

/**
 * The workspace switcher.
 *
 * A workspace here is a whole separate database -- its own bots, channels,
 * connectors, skills, routines and history -- so switching is not a filter, it
 * is a different world. The control says so by being the first thing in the
 * rail and by naming the one you are in, rather than hiding behind a settings
 * page.
 *
 * Two things it has to be honest about, and both are on screen:
 *
 *  1. Every workspace keeps running. The daemon holds them all open and every
 *     one of their schedulers ticks, because a routine that only fires while
 *     you happen to be looking at its workspace is not a routine. So a
 *     workspace you are not in can be waiting on you, and this shows that
 *     count beside its name.
 *  2. Switching stops nothing. There is no teardown and no refusal -- a run in
 *     flight where you came from carries on. The line under the list says so,
 *     because "where did my bot go" is the question a silent switch creates.
 */
export function WorkspaceSwitcher({
  onNavigate,
  compact = false,
}: {
  onNavigate?: () => void;
  /**
   * The icon rail's version: the workspace's initial in a tile, with its name
   * in a tooltip, and the same list opening beside the rail rather than
   * inside a column 64px wide. (ReUI c-sidebar-2's collapsed brand button.)
   */
  compact?: boolean;
}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open]);

  // Open means focus is in the list, on the workspace you are in, so the
  // arrows work straight away -- the same as every other menu (see Menu.tsx).
  useEffect(() => {
    if (!open) return;
    const current = list.current?.querySelector<HTMLElement>('.wss__item.is-active:not([disabled])');
    if (current) current.focus();
    else focusFirstItem(list.current);
  }, [open]);

  const workspaces = state.workspaces;
  const active = workspaces.find((w) => w.id === state.activeWorkspaceId);
  // Before the first bootstrap there is nothing true to say.
  if (!active) return null;

  const elsewhere = workspaces.filter((w) => w.id !== active.id);
  const waitingElsewhere = elsewhere.reduce((n, w) => n + w.pendingApprovals, 0);

  const go = async (id: string): Promise<void> => {
    setBusy(id);
    const ok = await actions.switchWorkspace(id);
    setBusy(null);
    if (ok) {
      setOpen(false);
      onNavigate?.();
    }
  };

  const name = active.name.trim() || 'Untitled workspace';
  const initial = Array.from(name)[0]?.toUpperCase() ?? 'W';

  return (
    <div className={`wss${compact ? ' wss--compact' : ''}`} ref={box}>
      {compact ? (
        <Tooltip
          side="right"
          tip={
            waitingElsewhere > 0
              ? `${name} — ${waitingElsewhere} waiting in another workspace`
              : name
          }
        >
          <button
            type="button"
            ref={trigger}
            className={`wss__tile${open ? ' is-open' : ''}`}
            onClick={() => setOpen((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setOpen(true);
              }
            }}
            aria-expanded={open}
            aria-haspopup="menu"
            aria-label={`Workspace: ${name}`}
          >
            <span aria-hidden="true">{initial}</span>
            {waitingElsewhere > 0 ? <span className="rail-dot" aria-hidden="true" /> : null}
          </button>
        </Tooltip>
      ) : (
        <button
          type="button"
          ref={trigger}
          className={`wss__current${open ? ' is-open' : ''}`}
          onClick={() => setOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
            }
          }}
          aria-expanded={open}
          aria-haspopup="menu"
        >
          <span className="wss__names">
            <span className="wss__name">{name}</span>
            {active.shared ? (
              <span className="wss__shared" title={`Kept in step with ${active.shared.team} through lobstack.ai`}>
                Shared · {active.shared.team}
              </span>
            ) : null}
          </span>
          {!open && waitingElsewhere > 0 ? (
            <span
              className="badge badge--quiet"
              title={`${waitingElsewhere} waiting on you in another workspace`}
            >
              {waitingElsewhere}
            </span>
          ) : null}
          <span className="wss__chev" aria-hidden="true">
            <ChevronDown size={12} />
          </span>
        </button>
      )}

      {open ? (
        <div
          className="wss__list"
          role="menu"
          aria-label="Workspaces"
          ref={list}
          onKeyDown={(e) =>
            onMenuKeyDown(e, (reason) => {
              setOpen(false);
              if (reason === 'escape') trigger.current?.focus();
            })
          }
        >
          {workspaces.map((w) => (
            <div key={w.id} className="wss__row">
              <button
                type="button"
                role="menuitem"
                className={`wss__item${w.id === active.id ? ' is-active' : ''}`}
                disabled={busy !== null}
                onClick={() => void go(w.id)}
              >
                {/*
                  * A name, always -- even when the database says otherwise.
                  *
                  * An empty workspace name used to render as nothing at all,
                  * leaving a chevron floating above "Bots" with no label
                  * beside it and no way to tell what you were looking at.
                  * `workspace.update` now refuses a blank name, but a database
                  * that already holds one is still out there.
                  */}
                <span className="wss__item-name">{w.name.trim() || 'Untitled workspace'}</span>
                {w.shared ? (
                  <span className="wss__tag" title={`Shared with ${w.shared.team}`}>
                    Shared
                  </span>
                ) : null}
                {w.problem ? (
                  <span className="wss__note" title={w.problem}>
                    unavailable
                  </span>
                ) : w.pendingApprovals > 0 ? (
                  <span className="badge" title={`${w.pendingApprovals} waiting on you`}>
                    {w.pendingApprovals}
                  </span>
                ) : w.activeRuns > 0 ? (
                  <span className="wss__note" title={`${w.activeRuns} running`}>
                    working
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                role="menuitem"
                className="wss__edit"
                aria-label={`Rename or delete ${w.name}`}
                title="Rename or delete"
                onClick={() => {
                  setOpen(false);
                  actions.setDrawer({ kind: 'workspace', workspaceId: w.id });
                  onNavigate?.();
                }}
              >
                <Pencil size={12} />
              </button>
            </div>
          ))}

          <button
            type="button"
            role="menuitem"
            className="wss__add"
            onClick={() => {
              setOpen(false);
              actions.setView({ kind: 'new_workspace' });
              onNavigate?.();
            }}
          >
            <Plus size={12} />
            New workspace
          </button>

          {/* Through lobstack.ai, with a team: the dialog, or where a shared one is managed. */}
          <button
            type="button"
            role="menuitem"
            className="wss__add"
            onClick={() => {
              setOpen(false);
              if (active.shared) actions.setView({ kind: 'settings', tab: 'sharing' });
              else actions.openShareDialog(true);
              onNavigate?.();
            }}
          >
            <ArrowOut size={12} />
            {active.shared ? `Shared with ${active.shared.team}…` : 'Share this workspace…'}
          </button>

          {/* Bots to and from a file: Settings › Sharing does both, with a preview. */}
          <button
            type="button"
            role="menuitem"
            className="wss__add"
            onClick={() => {
              setOpen(false);
              actions.setView({ kind: 'settings', tab: 'sharing' });
              onNavigate?.();
            }}
          >
            <ArrowOut size={12} />
            Export agents to a file…
          </button>
          <button
            type="button"
            role="menuitem"
            className="wss__add"
            onClick={() => {
              setOpen(false);
              actions.setView({ kind: 'settings', tab: 'sharing' });
              onNavigate?.();
            }}
          >
            <Page size={12} />
            Import from a file…
          </button>

          <SharedWithYou
            compact
            onAdded={() => {
              setOpen(false);
              onNavigate?.();
            }}
          />

          {/* The consequence of running every workspace, said out loud. */}
          <p className="wss__foot">
            All of these are running. Schedules run and agents finish their work in
            whichever one you are not looking at.
          </p>
        </div>
      ) : null}
    </div>
  );
}
