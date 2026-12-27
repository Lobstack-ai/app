import { useCallback, useEffect, useState } from 'react';
import type { AgentRecordsView } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { formatRelative } from '../../lib/format.js';
import { Group, SwitchRow } from './ui.js';

/*
 * Settings › Devices › Agent activity: whether what agents do on this computer
 * also shows in the person's own Console on lobstack.ai. Off until they turn it
 * on. Core agentRecords.ts has exactly what goes; server agentRecords.ts sends it.
 */

export const ACTIVITY_HINT =
  'Sends each agent’s name, what kind of thing it did, when, and whether you said yes. Never your messages, files, commands or addresses.';

/** The line under the card: what is happening now, or what turning it on means. */
export function activityNote(v: AgentRecordsView): string {
  if (!v.on) return 'Off. Nothing about what your agents do is sent.';
  if (!v.signedIn) return 'Log in to Lobstack to see it there. Nothing is sent until you do.';
  const kept = `${v.waiting} ${v.waiting === 1 ? 'action is' : 'actions are'} kept here and will be sent`;
  if (v.problem === 'offline') return `Can’t reach Lobstack right now. ${kept} when it’s back.`;
  if (v.problem === 'refused') return `Lobstack isn’t taking these right now. ${kept} when it does.`;
  const last = v.lastSentAt ? `Last sent ${formatRelative(v.lastSentAt)}.` : 'Nothing to send yet.';
  return `${last} Turning this off stops new ones. What was already sent stays in your Console.`;
}

export function AgentActivityGroup({ initial }: { initial?: AgentRecordsView } = {}): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const isAdmin = !state.access || state.access.you.role === 'admin';
  const [view, setView] = useState<AgentRecordsView | null>(initial ?? null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initial) return;
    void actions.ask('agentRecords.get', {}).then((v) => v && setView(v));
  }, [actions, initial]);

  const toggle = useCallback(
    (on: boolean): void => {
      setBusy(true);
      void actions
        .ask('agentRecords.set', { on })
        .then((v) => v && setView(v))
        .finally(() => setBusy(false));
    },
    [actions],
  );

  if (!view) return null;
  return (
    <Group id="activity" label="Agent activity" note={activityNote(view)}>
      <SwitchRow
        name="Show agent activity in your Console"
        hint={ACTIVITY_HINT}
        checked={view.on}
        busy={busy}
        disabled={busy || !isAdmin}
        onChange={toggle}
      />
    </Group>
  );
}
