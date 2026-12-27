import { useEffect, useSyncExternalStore } from 'react';
import { NOT_MOVING, type LocalOffer, type MoveFrom, type MoveState } from '@harness/core';
import { useActions, type Actions } from '../state/app.js';

/** Bringing things from another computer, and the model for this one: one copy for setup, Settings and the desktop. */

let move: MoveState = NOT_MOVING;
let offer: LocalOffer | null = null;
let sheet = false;
const heard = new Set<() => void>();
const say = (): void => heard.forEach((h) => h());
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
const put = (s: MoveState): void => {
  move = s;
  say();
};
const putOffer = (o: LocalOffer): void => {
  offer = o;
  say();
};
const listening = new WeakSet<object>();
function listen(actions: Actions): void {
  if (listening.has(actions.transport)) return;
  listening.add(actions.transport);
  actions.transport.on('move.changed', put);
  actions.transport.on('local.offered', putOffer);
  void actions.transport.request('move.state', {}).then(put, () => undefined);
}

export function useMove(): MoveState {
  const actions = useActions();
  useEffect(() => listen(actions), [actions]);
  return useSyncExternalStore(hear, () => move, () => move);
}
/** Null until it has answered, and in a window that isn't at this computer. */
export function useLocalOffer(): LocalOffer | null {
  const actions = useActions();
  useEffect(() => {
    listen(actions);
    void actions.transport.request('local.offer', {}).then(putOffer, () => undefined);
  }, [actions]);
  return useSyncExternalStore(hear, () => offer, () => offer);
}
const words = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export async function moveDo(actions: Actions, what: 'move.agree' | 'move.stop' | MoveFrom): Promise<void> {
  try {
    put(what === 'move.agree' || what === 'move.stop' ? await actions.transport.request(what, {}) : await actions.transport.request('move.start', { from: what }));
  } catch (err) {
    actions.store.toast('warn', words(err));
  }
}
export async function localDo(actions: Actions, what: 'local.get' | 'local.drop'): Promise<void> {
  try {
    putOffer(await actions.transport.request(what, {}));
  } catch (err) {
    actions.store.toast('warn', words(err));
  }
}
export const isMoving = (s: MoveState): boolean => s.step === 'choosing' || s.step === 'moving';

/** The sheet, from Settings, Setup or a message. */
export const bringThings = (on: boolean): void => {
  sheet = on;
  say();
};
export const useBringing = (): boolean => useSyncExternalStore(hear, () => sheet, () => sheet);

export const FROM: Record<MoveFrom, readonly [name: string, note: string, said: string]> = {
  win: ['A Windows PC', 'Windows 10 or newer', 'the Windows PC'],
  mac: ['A Mac', 'macOS 13 or newer', 'the Mac'],
  los: ['Another LobstackOS Computer', 'Its files, and its agents from a backup', 'the other LobstackOS computer'],
};
export const fromSaid = (from: MoveFrom | null): string => (from ? FROM[from][2] : 'the other computer');
/** "2 minutes left", from how fast it has gone. Null while that would be a guess. */
export function timeLeft(s: Pick<MoveState, 'bytes' | 'totalBytes'>, sinceMs: number, sinceBytes: number): string | null {
  const speed = (s.bytes - sinceBytes) / sinceMs;
  if (sinceMs < 3_000 || speed <= 0) return null;
  const min = (s.totalBytes - s.bytes) / speed / 60_000;
  return min < 1 ? 'Less than a minute left' : `About ${Math.round(min)} ${Math.round(min) === 1 ? 'minute' : 'minutes'} left`;
}
