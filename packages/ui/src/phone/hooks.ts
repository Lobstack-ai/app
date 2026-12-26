import { useEffect, useRef, useState } from 'react';
import type { DevicesList, HomeOverview } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';

/**
 * Data the phone screens read on arrival, through the same actions the
 * desktop calls. In P8 the same calls are answered from the synced cache.
 */

/** `home.overview`, read again shortly after anything live moves (as the desktop's Home does). */
export function useOverview(): HomeOverview | null {
  const state = useAppState();
  const actions = useActions();
  const [data, setData] = useState<HomeOverview | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!state.ready) return undefined;
    const mine = ++seq.current;
    const t = setTimeout(() => {
      void actions.homeOverview().then((d) => {
        if (d && mine === seq.current) setData(d);
      });
    }, 0);
    return () => clearTimeout(t);
  }, [actions, state.ready, state.presence, state.pendingApprovals, state.workspace?.id]);
  return data;
}

/** The account's devices, or null while they load. */
export function useDevices(): DevicesList | null {
  const actions = useActions();
  const state = useAppState();
  const [list, setList] = useState<DevicesList | null>(null);
  useEffect(() => {
    if (!state.ready) return undefined;
    let live = true;
    void actions.listDevices().then((d) => {
      if (live) setList(d);
    });
    return () => {
      live = false;
    };
  }, [actions, state.ready]);
  return list;
}
