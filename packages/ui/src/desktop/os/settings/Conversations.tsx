import { useState } from 'react';
import { HISTORY_RETENTION_CHOICES } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { saveBytesAs } from '../../../lib/attachmentUrl.js';
import { Btn, Pick } from '../../parts.js';
import { KeepPastRuns } from '../agents/PastRuns.js';
import { Scard, Srow } from './rows.js';

/** System › Conversations: how long they are kept, and taking them with you. */

const KEEP = HISTORY_RETENTION_CHOICES.map((d) => [d === null ? 'forever' : String(d), d === null ? 'Forever' : d === 365 ? 'For a Year' : `For ${d} Days`] as const);

export function Conversations(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const days = state.workspace?.historyRetentionDays ?? null;
  const save = async (format: 'markdown' | 'json'): Promise<void> => {
    setBusy(true);
    try {
      const got = await actions.ask('history.export', { format });
      if (got) await saveBytesAs(got.name, new TextEncoder().encode(got.content), got.mediaType);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Scard>
      <Srow note="Their words clear after this long without a message. What they cost and the files they made stay" end={<Pick label="Keep conversations" value={days === null ? 'forever' : String(days)} options={KEEP} onPick={(v) => void actions.updateWorkspace({ historyRetentionDays: v === 'forever' ? null : Number(v) })} />}>
        Keep conversations
      </Srow>
      <KeepPastRuns />
      <Srow
        note="To read, or for another tool"
        end={
          <>
            <Btn disabled={busy} onClick={() => void save('markdown')}>
              Save to Read
            </Btn>
            <Btn kind="ghost" disabled={busy} onClick={() => void save('json')}>
              Save as JSON
            </Btn>
          </>
        }
      >
        Export all conversations
      </Srow>
    </Scard>
  );
}
