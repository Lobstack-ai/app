import { useEffect, useLayoutEffect, useRef } from 'react';
import { MAIN_SPACE } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { goHere, here, loadSpaces, paintHere, saveSpace, spacesLoaded, spacesNow, useSpaces } from './spaces.js';
import { useWall } from './wallpaper.js';
import { withSpaces, type Desk } from './windows.js';

/** Keeps the desk and the service's workspaces saying the same thing: which there are, and each one's wallpaper. */
export function useDeskSpaces(desk: Desk, setDesk: (change: (d: Desk) => Desk) => void): void {
  const actions = useActions();
  const { activeWorkspaceId } = useAppState();
  const { spaces } = useSpaces();
  const wall = useWall();
  const settled = useRef(false);

  useLayoutEffect(() => goHere(desk.active), [desk.active]);

  useEffect(() => {
    settled.current = false;
    let live = true;
    void loadSpaces(actions.transport).then(async () => {
      if (!live || !spacesLoaded()) return;
      const old = desk.spaces.filter((s) => /^s\d+$/.test(s.id));
      /* Workspaces from before the service kept them: made there once, with their windows. */
      for (const s of old) {
        const id = await saveSpace(actions.transport, { name: s.name, botIds: null }).catch(() => MAIN_SPACE);
        if (!live) return;
        setDesk((d) => ({ ...d, active: d.active === s.id ? id : d.active, wins: d.wins.map((w) => (w.space === s.id ? { ...w, space: id } : w)) }));
      }
      /* The wallpaper picked before workspaces had their own. */
      const main = spacesNow().spaces[0]!;
      if (main.wall === 'fold' && wall !== 'fold' && spacesNow().spaces.length === 1 + old.length) await saveSpace(actions.transport, { id: MAIN_SPACE, wall }).catch(() => undefined);
      if (!live) return;
      setDesk((d) => withSpaces(d, spacesNow().spaces));
      settled.current = true;
      paintHere();
    });
    const off = actions.transport.on('spaces.updated', () => void loadSpaces(actions.transport));
    /* What a job has cost moves as its runs end. */
    const ended = actions.transport.on('approval.requested', () => void loadSpaces(actions.transport));
    return () => {
      live = false;
      off();
      ended();
    };
    // Another company's workspaces are its own: asked for again when it is opened.
  }, [actions, activeWorkspaceId]);

  useEffect(() => {
    if (settled.current) setDesk((d) => withSpaces(d, spaces));
  }, [spaces, setDesk]);

  /* Its wallpaper goes up with it, and one picked in Settings is this workspace's. */
  const at = spaces.find((s) => s.id === desk.active) ?? spaces[0]!;
  const painted = useRef({ id: at.id, wall: at.wall });
  useEffect(() => {
    if (!settled.current) return;
    if (painted.current.id !== at.id || painted.current.wall !== at.wall) paintHere();
    else if (wall !== at.wall) void saveSpace(actions.transport, { id: here().id, wall }).catch(() => undefined);
    painted.current = { id: at.id, wall: at.wall };
  }, [at.id, at.wall, wall, actions]);
}
