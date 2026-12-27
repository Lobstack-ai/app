import { useEffect, useRef } from 'react';
import type { AgentDownload, LoginRequest } from '@harness/core';
import { useActions } from '../../state/app.js';
import { agentAsks } from '../tell.js';

/**
 * What an agent at a web page needs the person for, when they may be looking
 * at something else: a file to download, a login to save. Its question goes
 * where every agent's question goes, and opens the place it is answered.
 */
export function AgentWants({ onBrowser }: { onBrowser: () => void }): null {
  const actions = useActions();
  const open = useRef(onBrowser);
  open.current = onBrowser;
  const files = useRef<readonly AgentDownload[]>([]);
  const logins = useRef<readonly LoginRequest[]>([]);
  useEffect(() => {
    const who = (id: string): string => actions.store.getSnapshot().bots.find((b) => b.id === id)?.name ?? 'An agent';
    const offs = [
      actions.listen('browser.downloads', ({ downloads }) => {
        files.current = downloads;
        for (const d of downloads)
          agentAsks({ key: d.id, botId: d.botId, who: who(d.botId), text: `Download ${d.name}${d.from ? ` from ${d.from}` : ''}`, open: () => open.current(), over: () => !files.current.some((x) => x.id === d.id) });
      }),
      actions.listen('login.requests', ({ requests }) => {
        logins.current = requests;
        for (const r of requests)
          agentAsks({
            key: r.id,
            botId: r.botId,
            who: who(r.botId),
            text: `Log in to ${r.site}`,
            open: () => void actions.openThread(r.threadId),
            over: () => actions.store.getSnapshot().thread?.id === r.threadId || !logins.current.some((x) => x.id === r.id),
          });
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [actions]);
  return null;
}
