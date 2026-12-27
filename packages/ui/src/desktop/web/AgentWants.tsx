import { useEffect, useRef } from 'react';
import type { AgentDownload } from '@harness/core';
import { useActions } from '../../state/app.js';
import { agentAsks } from '../tell.js';

/** An agent's page wants to download a file, and the Browser may not be open: its question goes where agents' questions go. */
export function AgentWants({ onBrowser }: { onBrowser: () => void }): null {
  const actions = useActions();
  const open = useRef(onBrowser);
  open.current = onBrowser;
  const waiting = useRef<readonly AgentDownload[]>([]);
  useEffect(
    () =>
      actions.listen('browser.downloads', ({ downloads }) => {
        waiting.current = downloads;
        for (const d of downloads)
          agentAsks({
            key: d.id,
            botId: d.botId,
            who: actions.store.getSnapshot().bots.find((b) => b.id === d.botId)?.name ?? 'An agent',
            text: `Download ${d.name}${d.from ? ` from ${d.from}` : ''}`,
            open: () => open.current(),
            over: () => !waiting.current.some((x) => x.id === d.id),
          });
      }),
    [actions],
  );
  return null;
}
