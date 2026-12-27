import { useState } from 'react';
import type { AgentRecordsView } from '@harness/core';
import { useAppState } from '../../../state/app.js';
import { formatRelative } from '../../../lib/format.js';
import { Trow, useAsk, useDo } from './rows.js';

/*
 * Privacy and Security: whether what agents do on this computer also shows in
 * the person's own Console on lobstack.ai. Off until they turn it on. Core
 * agentRecords.ts has exactly what goes; server agentRecords.ts sends it.
 */

export const ACTIVITY_HINT = 'Sends each agent’s name, what kind of thing it did, when, and whether you said yes. Never your messages, files, commands or addresses';

/** What is happening now, or what turning it on means. */
export function activityNote(v: AgentRecordsView): string {
  if (!v.on) return 'Off, so nothing about what your agents do is sent';
  if (!v.signedIn) return 'Log in to Lobstack to see it there. Nothing is sent until you do';
  const kept = `${v.waiting} ${v.waiting === 1 ? 'action is' : 'actions are'} kept here and will be sent`;
  if (v.problem === 'offline') return `Can’t reach Lobstack right now. ${kept} when it’s back`;
  if (v.problem === 'refused') return `Lobstack isn’t taking these right now. ${kept} when it does`;
  return `${v.lastSentAt ? `Last sent ${formatRelative(v.lastSentAt)}` : 'Nothing to send yet'}. Turning this off stops new ones. What was already sent stays in your Console`;
}

export function AgentActivity(): JSX.Element | null {
  const state = useAppState();
  const { got, put } = useAsk('agentRecords.get', {});
  const run = useDo();
  const [busy, setBusy] = useState(false);
  if (!got) return null;
  const turn = (on: boolean): void => {
    setBusy(true);
    void run('agentRecords.set', { on })
      .then((v) => v && put(v))
      .finally(() => setBusy(false));
  };
  return <ActivityRow view={got} disabled={busy || Boolean(state.access && state.access.you.role !== 'admin')} onChange={turn} />;
}

export const ActivityRow = ({ view, disabled = false, onChange }: { view: AgentRecordsView; disabled?: boolean; onChange: (on: boolean) => void }): JSX.Element => (
  <Trow name="Show agent activity in your Console" note={`${ACTIVITY_HINT}. ${activityNote(view)}`} on={view.on} disabled={disabled} onChange={onChange} />
);
