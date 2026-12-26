import type { Actions } from '../state/app.js';

/** Every agent on this computer, held or let go on (server/src/pause.ts). */
export async function readPause(actions: Actions): Promise<void> {
  try {
    actions.store.set({ agentsPaused: (await actions.transport.request('agents.paused', {})).on });
  } catch {
    /* An older service has no such switch: nothing is paused. */
  }
}
export async function pauseEveryone(actions: Actions, on: boolean): Promise<void> {
  try {
    actions.store.set({ agentsPaused: (await actions.transport.request('agents.pause', { on })).on });
    actions.store.toast('info', on ? 'All agents paused' : 'Agents resumed');
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}
/** True, and says so, when a job can't start because of it. */
export function heldBack(actions: Actions): boolean {
  if (!actions.store.getSnapshot().agentsPaused) return false;
  actions.store.toast('warn', 'All agents are paused. Turn them back on in Control Center', { label: 'Resume', run: () => void pauseEveryone(actions, false) });
  return true;
}
