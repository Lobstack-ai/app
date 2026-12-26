import { useEffect, useMemo, useState } from 'react';
import type { CodePlace } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { useCanvas } from '../../lib/canvasState.js';
import { CodeIde } from '../code/CodeIde.js';

/** The project that was open last, for the next time. */
const LAST = 'lobstack.code.project';
export const lastProject = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(LAST) ?? null;
  } catch {
    return null;
  }
};

/** Lobstack Code: your projects, edited where they are, with an agent beside you. */
export function CodeApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const [picked, setPicked] = useState<CodePlace | null>(null);
  const [known, setKnown] = useState(false);
  /* Opened from a conversation: that project, in that agent's copy when it has one, at that file. */
  const asked = canvas.items.find((i) => i.key === canvas.active && i.kind === 'code');
  useEffect(() => {
    if (asked?.kind !== 'code') return undefined;
    const { repoId, threadId, ref } = asked;
    if (!threadId || ref) return setPicked({ repoId });
    let live = true;
    // A conversation that never worked in this project has no copy of it.
    void actions.transport.request('code.open', { repoId, threadId }).then(
      () => live && setPicked({ repoId, threadId }),
      () => live && setPicked({ repoId }),
    );
    return () => {
      live = false;
    };
  }, [asked, actions]);
  useEffect(() => void actions.refreshRepos().then(() => setKnown(true), () => setKnown(true)), [actions]);

  const { repos } = state;
  const kept = useMemo(lastProject, []);
  /* One that was just made is opened before the list has heard of it. */
  const repoId = picked?.repoId ?? repos.find((r) => r.id === kept)?.id ?? (repos.find((r) => r.state === 'ready') ?? repos[0])?.id ?? null;
  const threadId = picked?.repoId === repoId ? picked?.threadId : undefined;
  const place = useMemo((): CodePlace | null => (repoId ? { repoId, ...(threadId ? { threadId } : {}) } : null), [repoId, threadId]);
  const open = (next: CodePlace): void => {
    setPicked(next);
    void actions.refreshRepos();
    try {
      globalThis.localStorage?.setItem(LAST, next.repoId);
    } catch {
      // The newest project opens next time.
    }
  };
  if (!known && !place) return <CodeIde key="" place={null} front={front} onPlace={open} />;
  return <CodeIde key={place ? `${place.repoId}~${place.threadId ?? ''}` : ''} place={place} front={front} onPlace={open} reveal={asked?.kind === 'code' && asked.repoId === repoId ? asked.reveal : null} />;
}
